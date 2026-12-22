import {
  Account,
  Address,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { Server } from '@stellar/stellar-sdk/rpc';
import {
  Client as AjoClient,
  Status,
  type Circle,
  type MemberState,
  type RoundInfo,
} from '../contract/src/index';
import { config } from './config';
import { mapContractErrorMessage } from './errors';
import { signWithFreighter, type WalletAdapter, type WriteTxResult } from './wallet';

export { Status, type Circle, type MemberState, type RoundInfo, type WriteTxResult };

export interface CircleSummary {
  id: bigint;
  circle: Circle;
}

export interface MemberDetail {
  address: string;
  index: number;
  state: MemberState;
  hasPaidCurrentRound: boolean;
}

export interface CircleDetailData {
  id: bigint;
  circle: Circle;
  roundInfo: RoundInfo | null;
  members: MemberDetail[];
  ledgerTimestamp: number;
}

export interface ActivityEvent {
  id: string;
  type: string;
  summary: string;
  ledger: number;
  txHash?: string;
}

const READ_SOURCE = new Account(
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  '0'
);

let cachedRpcServer: Server | null = null;

function getRpcServer(): Server {
  if (!cachedRpcServer) {
    cachedRpcServer = new Server(config.rpcUrl);
  }
  return cachedRpcServer;
}

function createReadClient(): AjoClient {
  return new AjoClient({
    contractId: config.contractId,
    networkPassphrase: config.networkPassphrase,
    rpcUrl: config.rpcUrl,
  });
}

function createClientForWallet(wallet: WalletAdapter): AjoClient {
  // Passkey smart accounts simulate with the null read-only source so Soroban
  // emits AddressV2 auth entries for the C... account; `/api/sponsor` supplies
  // the real fee-paying source account.
  if (wallet.kind === 'passkey') {
    return createReadClient();
  }

  return new AjoClient({
    contractId: config.contractId,
    networkPassphrase: config.networkPassphrase,
    rpcUrl: config.rpcUrl,
    publicKey: wallet.address,
    signTransaction: (xdrStr, opts) =>
      signWithFreighter(xdrStr, {
        networkPassphrase: opts?.networkPassphrase ?? config.networkPassphrase,
        address: opts?.address ?? wallet.address,
      }),
  });
}

/**
 * Read the native XLM SAC token balance for any Stellar address (`G...` or `C...`)
 * via read-only Soroban simulation.
 */
export async function fetchTokenBalance(address: string): Promise<bigint> {
  const server = getRpcServer();
  const tx = new TransactionBuilder(READ_SOURCE, {
    fee: BASE_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(config.tokenId).toScAddress(),
            functionName: 'balance',
            args: [Address.fromString(address).toScVal()],
          })
        ),
        auth: [],
      })
    )
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if ('error' in sim && sim.error) {
    throw new Error(sim.error);
  }
  const retval = 'result' in sim ? sim.result?.retval : undefined;
  if (!retval) return 0n;
  return BigInt(scValToNative(retval));
}

export async function fetchCircleCount(): Promise<bigint> {
  const client = createReadClient();
  const tx = await client.circle_count();
  return tx.result;
}

export async function fetchCircle(circleId: bigint): Promise<Circle> {
  const client = createReadClient();
  const tx = await client.get_circle({ circle_id: circleId });
  if (tx.result.isErr()) {
    throw new Error(mapContractErrorMessage(tx.result.unwrapErr()));
  }
  return tx.result.unwrap();
}

export async function fetchAllCircles(): Promise<CircleSummary[]> {
  const count = await fetchCircleCount();
  if (count === 0n) return [];

  const ids: bigint[] = [];
  for (let i = count; i >= 1n; i -= 1n) {
    ids.push(i);
  }

  const results = await Promise.all(
    ids.map(async (id) => {
      try {
        const circle = await fetchCircle(id);
        return { id, circle };
      } catch {
        return null;
      }
    })
  );

  return results.filter((item): item is CircleSummary => item !== null);
}

export async function fetchOpenCircles(): Promise<CircleSummary[]> {
  const all = await fetchAllCircles();
  return all.filter(
    ({ circle }) => circle.status === Status.Open && circle.members.length < circle.max_members
  );
}

export async function fetchMyCircles(address: string): Promise<CircleSummary[]> {
  const all = await fetchAllCircles();
  return all.filter(({ circle }) => circle.members.includes(address));
}

export async function fetchCircleDetail(circleId: bigint): Promise<CircleDetailData> {
  const client = createReadClient();
  const server = getRpcServer();

  const [circleTx, latestLedger] = await Promise.all([
    client.get_circle({ circle_id: circleId }),
    server.getLatestLedger().catch(() => null),
  ]);

  if (circleTx.result.isErr()) {
    throw new Error(mapContractErrorMessage(circleTx.result.unwrapErr()));
  }
  const circle = circleTx.result.unwrap();

  let roundInfo: RoundInfo | null = null;
  if (circle.status === Status.Active) {
    const roundTx = await client.get_round_info({ circle_id: circleId });
    if (roundTx.result.isOk()) {
      roundInfo = roundTx.result.unwrap();
    }
  }

  const members: MemberDetail[] = await Promise.all(
    circle.members.map(async (addr, index) => {
      const [memberTx, paidTx] = await Promise.all([
        client.get_member({ circle_id: circleId, member: addr }),
        circle.status === Status.Active
          ? client.has_paid({
              circle_id: circleId,
              round: circle.current_round,
              member: addr,
            })
          : Promise.resolve(null),
      ]);

      if (memberTx.result.isErr()) {
        throw new Error(mapContractErrorMessage(memberTx.result.unwrapErr()));
      }

      return {
        address: addr,
        index,
        state: memberTx.result.unwrap(),
        hasPaidCurrentRound: paidTx ? paidTx.result : false,
      };
    })
  );

  let ledgerTimestamp = Math.floor(Date.now() / 1000);
  if (latestLedger) {
    try {
      const ledgers = await server.getLedgers({
        startLedger: latestLedger.sequence,
        pagination: { limit: 1 },
      });
      const closeTime = ledgers.ledgers?.[0]?.ledgerCloseTime;
      if (closeTime) {
        ledgerTimestamp = Number(closeTime);
      }
    } catch {
      // Fallback to local wall clock if ledger metadata query is unavailable.
    }
  }

  return {
    id: circleId,
    circle,
    roundInfo,
    members,
    ledgerTimestamp,
  };
}

/**
 * Best-effort recent activity feed from Soroban RPC events.
 * Public RPC nodes retain events for a short window, so any failure or empty list
 * safely degrades to [] without affecting the main screen.
 */
export async function fetchRecentCircleEvents(circleId: bigint): Promise<ActivityEvent[]> {
  try {
    const server = getRpcServer();
    const latest = await server.getLatestLedger();
    const startLedger = Math.max(1, latest.sequence - 2000);

    const res = await server.getEvents({
      startLedger,
      filters: [
        {
          type: 'contract',
          contractIds: [config.contractId],
        },
      ],
      limit: 50,
    });

    const items: ActivityEvent[] = [];
    for (const ev of res.events || []) {
      const topics = (ev.topic || []).map((t) => {
        try {
          return scValToNative(t);
        } catch {
          return null;
        }
      });

      const eventName = typeof topics[0] === 'string' ? topics[0] : 'event';
      const evCircleId = topics[1];
      if (evCircleId === undefined || evCircleId === null) continue;
      if (BigInt(evCircleId) !== circleId) continue;

      let summary = eventName.replace(/_/g, ' ');
      try {
        const val = ev.value instanceof xdr.ScVal ? scValToNative(ev.value) : null;
        if (eventName === 'circle_created') {
          summary = 'Circle created';
        } else if (eventName === 'member_joined') {
          const activated = val && typeof val === 'object' && 'activated' in val && val.activated;
          summary = activated ? 'Final member joined — circle activated' : 'Member joined';
        } else if (eventName === 'member_left') {
          summary = 'Member left and received stake refund';
        } else if (eventName === 'contributed') {
          summary = `Round ${Number(topics[2] ?? 0) + 1} contribution paid`;
        } else if (eventName === 'round_settled') {
          const covered =
            val && typeof val === 'object' && 'covered_from_stake' in val
              ? Number(val.covered_from_stake)
              : 0;
          summary =
            covered > 0
              ? `Round ${Number(topics[2] ?? 0) + 1} settled (${covered} covered from stake)`
              : `Round ${Number(topics[2] ?? 0) + 1} settled`;
        } else if (eventName === 'payout_claimed') {
          summary = 'Recipient claimed round payout';
        } else if (eventName === 'stake_withdrawn') {
          summary = 'Member withdrew remaining stake';
        }
      } catch {
        // Keep generic label if payload decode fails.
      }

      items.push({
        id: ev.id,
        type: eventName,
        summary,
        ledger: ev.ledger,
        txHash: ev.txHash,
      });
    }

    return items.reverse().slice(0, 12);
  } catch {
    return [];
  }
}

export async function createCircleTx(
  wallet: WalletAdapter,
  params: {
    maxMembers: number;
    contributionStroops: bigint;
    stakeStroops: bigint;
    periodSecs: bigint;
    graceSecs: bigint;
  }
): Promise<WriteTxResult<bigint>> {
  const client = createClientForWallet(wallet);
  return wallet.submitInvocation(
    client.create_circle(
      {
        creator: wallet.address,
        token: config.tokenId,
        max_members: params.maxMembers,
        contribution: params.contributionStroops,
        stake: params.stakeStroops,
        period_secs: params.periodSecs,
        grace_secs: params.graceSecs,
      },
      { timeoutInSeconds: 60 }
    )
  );
}

export async function joinCircleTx(
  wallet: WalletAdapter,
  circleId: bigint
): Promise<WriteTxResult<void>> {
  const client = createClientForWallet(wallet);
  return wallet.submitInvocation(
    client.join({ circle_id: circleId, member: wallet.address }, { timeoutInSeconds: 60 })
  );
}

export async function leaveCircleTx(
  wallet: WalletAdapter,
  circleId: bigint
): Promise<WriteTxResult<void>> {
  const client = createClientForWallet(wallet);
  return wallet.submitInvocation(
    client.leave({ circle_id: circleId, member: wallet.address }, { timeoutInSeconds: 60 })
  );
}

export async function contributeTx(
  wallet: WalletAdapter,
  circleId: bigint
): Promise<WriteTxResult<void>> {
  const client = createClientForWallet(wallet);
  return wallet.submitInvocation(
    client.contribute({ circle_id: circleId, member: wallet.address }, { timeoutInSeconds: 60 })
  );
}

export async function settleRoundTx(
  wallet: WalletAdapter,
  circleId: bigint
): Promise<WriteTxResult<void>> {
  const client = createClientForWallet(wallet);
  return wallet.submitInvocation(
    client.settle_round({ circle_id: circleId }, { timeoutInSeconds: 60 })
  );
}

export async function claimPayoutTx(
  wallet: WalletAdapter,
  circleId: bigint
): Promise<WriteTxResult<bigint>> {
  const client = createClientForWallet(wallet);
  return wallet.submitInvocation(
    client.claim_payout({ circle_id: circleId, member: wallet.address }, { timeoutInSeconds: 60 })
  );
}

export async function withdrawStakeTx(
  wallet: WalletAdapter,
  circleId: bigint
): Promise<WriteTxResult<bigint>> {
  const client = createClientForWallet(wallet);
  return wallet.submitInvocation(
    client.withdraw_stake({ circle_id: circleId, member: wallet.address }, { timeoutInSeconds: 60 })
  );
}
