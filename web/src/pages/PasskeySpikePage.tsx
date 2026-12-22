import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Address,
  Account,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { Server } from '@stellar/stellar-sdk/rpc';
import { IndexedDBStorage, SmartAccountKit } from 'smart-account-kit';
import { Client as AjoClient } from '../contract/src/index';
import { config, txExplorerUrl } from '../lib/config';
import { mapContractErrorMessage } from '../lib/errors';
import { formatXlm, shortenAddress } from '../lib/format';

const DEFAULT_SMART_ACCOUNT_WASM_HASH =
  'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
const DEFAULT_WEBAUTHN_VERIFIER_ADDRESS =
  'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F';

const READ_SOURCE = new Account(
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  '0'
);

interface SpikeLogEntry {
  id: string;
  label: string;
  hash?: string;
  detail?: string;
  isError?: boolean;
}

async function fetchSacBalance(contractAddress: string): Promise<bigint> {
  const server = new Server(config.rpcUrl);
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
            args: [Address.fromString(contractAddress).toScVal()],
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

export function PasskeySpikePage() {
  const [label, setLabel] = useState('ajo-user');
  const [circleIdInput, setCircleIdInput] = useState('2');
  const [contractId, setContractId] = useState<string | null>(null);
  const [credentialId, setCredentialId] = useState<string | null>(null);
  const [balanceStroops, setBalanceStroops] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [logs, setLogs] = useState<SpikeLogEntry[]>([]);

  const accountWasmHash = (
    import.meta.env.VITE_SMART_ACCOUNT_WASM_HASH || DEFAULT_SMART_ACCOUNT_WASM_HASH
  ).trim();
  const webauthnVerifierAddress = (
    import.meta.env.VITE_WEBAUTHN_VERIFIER_ADDRESS || DEFAULT_WEBAUTHN_VERIFIER_ADDRESS
  ).trim();

  const storage = useMemo(() => new IndexedDBStorage(), []);

  const { deployKit, sponsorKit } = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const sharedConfig = {
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.networkPassphrase,
      accountWasmHash,
      webauthnVerifierAddress,
      rpName: 'Ajo Passkey Spike',
      storage,
      indexerUrl: false as const,
      timeoutInSeconds: 60,
    };

    return {
      deployKit: new SmartAccountKit({
        ...sharedConfig,
        relayerUrl: `${origin}/api/deploy-account`,
      }),
      sponsorKit: new SmartAccountKit({
        ...sharedConfig,
        relayerUrl: `${origin}/api/sponsor`,
      }),
    };
  }, [accountWasmHash, webauthnVerifierAddress, storage]);

  const appendLog = useCallback((entry: Omit<SpikeLogEntry, 'id'>) => {
    setLogs((prev) => [{ id: `${Date.now()}-${Math.random()}`, ...entry }, ...prev]);
  }, []);

  const refreshBalance = useCallback(async (addr: string) => {
    try {
      const bal = await fetchSacBalance(addr);
      setBalanceStroops(bal);
    } catch {
      setBalanceStroops(null);
    }
  }, []);

  // Silent session restore on load.
  useEffect(() => {
    let active = true;
    sponsorKit
      .connectWallet()
      .then((res) => {
        if (!active || !res) return;
        setContractId(res.contractId);
        setCredentialId(res.credentialId);
        void refreshBalance(res.contractId);
      })
      .catch(() => {
        // No saved session yet; stay disconnected.
      });
    return () => {
      active = false;
    };
  }, [sponsorKit, refreshBalance]);

  async function handleCreatePasskey() {
    setBusy('Creating passkey and deploying smart account via sponsor…');
    try {
      const created = await deployKit.createWallet('Ajo Passkey Spike', label.trim() || 'ajo-user', {
        autoSubmit: true,
      });

      if (!created.submitResult?.success) {
        const msg =
          created.submitResult && !created.submitResult.success
            ? created.submitResult.error.message
            : 'Deployment did not succeed';
        throw new Error(msg);
      }

      // Connect the sponsorKit using the same IndexedDB storage.
      const connected = await sponsorKit.connectWallet({
        contractId: created.contractId,
        credentialId: created.credentialId,
      });

      const activeId = connected?.contractId ?? created.contractId;
      setContractId(activeId);
      setCredentialId(created.credentialId);
      await refreshBalance(activeId);

      appendLog({
        label: 'Deployed passkey smart account (0 XLM fee paid by user)',
        hash: created.submitResult.hash,
        detail: `Smart account: ${activeId}`,
      });
    } catch (err) {
      appendLog({
        label: 'Passkey account creation failed',
        detail: err instanceof Error ? err.message : String(err),
        isError: true,
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleReconnect() {
    setBusy('Connecting existing passkey…');
    try {
      const res = await sponsorKit.connectWallet({ prompt: true });
      if (!res) {
        appendLog({
          label: 'No existing passkey session found',
          detail: 'Create a new passkey smart account first.',
          isError: true,
        });
        return;
      }
      setContractId(res.contractId);
      setCredentialId(res.credentialId);
      await refreshBalance(res.contractId);
      appendLog({
        label: 'Connected passkey smart account',
        detail: res.contractId,
      });
    } catch (err) {
      appendLog({
        label: 'Reconnect failed',
        detail: err instanceof Error ? err.message : String(err),
        isError: true,
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnect() {
    await sponsorKit.disconnect();
    setContractId(null);
    setCredentialId(null);
    setBalanceStroops(null);
  }

  async function handleSponsoredAction(
    action: 'join' | 'contribute' | 'claim_payout' | 'withdraw_stake'
  ) {
    if (!contractId) return;
    if (!/^\d+$/.test(circleIdInput.trim()) || BigInt(circleIdInput.trim()) <= 0n) {
      appendLog({
        label: `Invalid circle ID "${circleIdInput}"`,
        isError: true,
      });
      return;
    }

    const circleId = BigInt(circleIdInput.trim());
    setBusy(`Signing ${action} with passkey and submitting via /api/sponsor…`);

    try {
      const client = new AjoClient({
        contractId: config.contractId,
        networkPassphrase: config.networkPassphrase,
        rpcUrl: config.rpcUrl,
      });

      const assembled = await client[action](
        { circle_id: circleId, member: contractId },
        { timeoutInSeconds: 60 }
      );

      if (assembled.result.isErr()) {
        throw new Error(mapContractErrorMessage(assembled.result.unwrapErr()));
      }

      const txResult = await sponsorKit.signAndSubmit(assembled);
      if (!txResult.success) {
        throw new Error(txResult.error.message || 'Sponsored transaction failed');
      }

      await refreshBalance(contractId);
      appendLog({
        label: `Sponsored ${action} on circle #${circleId.toString()} succeeded`,
        hash: txResult.hash,
        detail: 'Network fee paid by /api/sponsor',
      });
    } catch (err) {
      appendLog({
        label: `Sponsored ${action} failed`,
        detail: mapContractErrorMessage(err),
        isError: true,
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleCopyAddress() {
    if (!contractId) return;
    try {
      await navigator.clipboard.writeText(contractId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="stack-lg">
      <section className="card stack-md">
        <div className="row-between">
          <div>
            <span className="badge badge-open">Spike · Branch spike/passkey</span>
            <h1 style={{ marginTop: '0.5rem' }}>Passkey Smart Account + Sponsored Fees</h1>
          </div>
        </div>
        <p className="muted">
          Time-boxed proof of concept using <code>smart-account-kit@0.11.1</code> (OpenZeppelin
          Stellar Smart Account v0.8.0) and server-side fee sponsorship. A user signs up with a
          passkey, receives a Testnet smart account (<code>C…</code>), and calls{' '}
          <code>join</code> / <code>contribute</code> without paying XLM transaction fees.
        </p>
      </section>

      <section className="card stack-md">
        <h2>1. Passkey Smart Account</h2>
        {!contractId ? (
          <div className="stack-sm">
            <label htmlFor="passkey-label">
              Account label
              <input
                id="passkey-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. ada-ajo"
                disabled={Boolean(busy)}
              />
            </label>
            <div className="action-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleCreatePasskey}
                disabled={Boolean(busy)}
              >
                {busy ? 'Working…' : 'Create passkey smart account'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleReconnect}
                disabled={Boolean(busy)}
              >
                Reconnect saved passkey
              </button>
            </div>
          </div>
        ) : (
          <div className="stack-sm">
            <div className="info-grid">
              <div>
                <div className="label">Smart account (C-address)</div>
                <div className="mono" style={{ wordBreak: 'break-all' }}>
                  {contractId}
                </div>
              </div>
              <div>
                <div className="label">XLM token balance (SAC)</div>
                <div>
                  {balanceStroops !== null ? `${formatXlm(balanceStroops)} XLM` : '—'}{' '}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void refreshBalance(contractId)}
                    disabled={Boolean(busy)}
                  >
                    Refresh
                  </button>
                </div>
              </div>
              {credentialId && (
                <div>
                  <div className="label">Passkey credential</div>
                  <div className="mono">{shortenAddress(credentialId)}</div>
                </div>
              )}
            </div>

            <div className="action-row">
              <button type="button" className="btn btn-secondary" onClick={handleCopyAddress}>
                {copied ? 'Copied address' : 'Copy C-address'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={handleDisconnect}
                disabled={Boolean(busy)}
              >
                Disconnect
              </button>
            </div>

            <div className="notice-box">
              <strong>Funding for stake &amp; contributions:</strong> This smart account holds 0
              XLM for fees because <code>/api/sponsor</code> pays every network fee. To join and
              contribute on a circle, transfer only the exact stake + contribution test XLM to{' '}
              <code>{shortenAddress(contractId)}</code> via the native XLM SAC (for example from a
              throwaway CLI identity).
            </div>
          </div>
        )}
      </section>

      <section className="card stack-md">
        <h2>2. Sponsored Ajo Calls</h2>
        <p className="muted">
          <code>/api/sponsor</code> refuses every call except <code>join</code>,{' '}
          <code>contribute</code>, <code>claim_payout</code>, and <code>withdraw_stake</code> on
          the deployed Ajo contract (<code>{shortenAddress(config.contractId)}</code>).
        </p>

        <label htmlFor="spike-circle-id">
          Circle ID
          <input
            id="spike-circle-id"
            type="text"
            inputMode="numeric"
            value={circleIdInput}
            onChange={(e) => setCircleIdInput(e.target.value)}
            disabled={Boolean(busy)}
          />
        </label>

        <div className="action-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!contractId || Boolean(busy)}
            onClick={() => void handleSponsoredAction('join')}
          >
            Sponsored Join
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!contractId || Boolean(busy)}
            onClick={() => void handleSponsoredAction('contribute')}
          >
            Sponsored Contribute
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!contractId || Boolean(busy)}
            onClick={() => void handleSponsoredAction('claim_payout')}
          >
            Sponsored Claim Payout
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!contractId || Boolean(busy)}
            onClick={() => void handleSponsoredAction('withdraw_stake')}
          >
            Sponsored Withdraw Stake
          </button>
        </div>

        {busy && (
          <div className="state-box" role="status">
            <div className="spinner" aria-hidden="true" />
            <p>{busy}</p>
          </div>
        )}
      </section>

      {logs.length > 0 && (
        <section className="card stack-sm">
          <h2>Activity Log</h2>
          <ul className="activity-list">
            {logs.map((item) => (
              <li key={item.id} className={item.isError ? 'text-error' : undefined}>
                <div>
                  <strong>{item.label}</strong>
                  {item.detail && <div className="muted">{item.detail}</div>}
                </div>
                {item.hash && (
                  <a href={txExplorerUrl(item.hash)} target="_blank" rel="noreferrer">
                    View tx ↗
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
