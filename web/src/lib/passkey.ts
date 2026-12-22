/**
 * Passkey Smart Account client module.
 *
 * Dynamically imported by `wallet.ts` so `smart-account-kit` stays in its own
 * lazy chunk (`vendor-passkey`) and adds zero weight to initial read-only loads.
 */
import { xdr } from '@stellar/stellar-sdk';
import type { AssembledTransaction, Result } from '@stellar/stellar-sdk/contract';
import { IndexedDBStorage, SmartAccountKit } from 'smart-account-kit';
import { config } from './config';
import { formatRetryWait, mapContractErrorMessage } from './errors';

export const DEFAULT_SMART_ACCOUNT_WASM_HASH =
  'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
export const DEFAULT_WEBAUTHN_VERIFIER_ADDRESS =
  'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F';

interface SponsorApiResponse {
  success?: boolean;
  hash?: string;
  ledger?: number;
  returnValueXdr?: string | null;
  error?: string;
  errorCode?: string;
  retryAfterSec?: number;
}

interface FundApiResponse {
  success?: boolean;
  hash?: string;
  ledger?: number;
  amountXlm?: number;
  amountStroops?: string;
  error?: string;
  errorCode?: string;
  retryAfterSec?: number;
}

let cachedStorage: IndexedDBStorage | null = null;
let cachedDeployKit: SmartAccountKit | null = null;
let cachedSponsorKit: SmartAccountKit | null = null;

function getPasskeyOrigin(): string {
  return typeof window !== 'undefined' ? window.location.origin : '';
}

function getKits(): {
  storage: IndexedDBStorage;
  deployKit: SmartAccountKit;
  sponsorKit: SmartAccountKit;
} {
  if (!cachedStorage || !cachedDeployKit || !cachedSponsorKit) {
    const accountWasmHash = (
      import.meta.env.VITE_SMART_ACCOUNT_WASM_HASH || DEFAULT_SMART_ACCOUNT_WASM_HASH
    ).trim();
    const webauthnVerifierAddress = (
      import.meta.env.VITE_WEBAUTHN_VERIFIER_ADDRESS || DEFAULT_WEBAUTHN_VERIFIER_ADDRESS
    ).trim();
    const origin = getPasskeyOrigin();

    cachedStorage = new IndexedDBStorage();
    const sharedConfig = {
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.networkPassphrase,
      accountWasmHash,
      webauthnVerifierAddress,
      rpName: 'Ajo Savings Circles',
      storage: cachedStorage,
      indexerUrl: false as const,
      timeoutInSeconds: 60,
    };

    cachedDeployKit = new SmartAccountKit({
      ...sharedConfig,
      relayerUrl: `${origin}/api/deploy-account`,
    });
    cachedSponsorKit = new SmartAccountKit({
      ...sharedConfig,
      relayerUrl: `${origin}/api/sponsor`,
    });
  }

  return {
    storage: cachedStorage,
    deployKit: cachedDeployKit,
    sponsorKit: cachedSponsorKit,
  };
}

function formatApiFailure(
  status: number,
  body: { error?: string; errorCode?: string; retryAfterSec?: number },
  retryAfterHeader: string | null,
  fallback: string
): string {
  if (body.errorCode === 'SPONSOR_OUT_OF_FUNDS' || status === 503) {
    return (
      body.error ||
      'The testnet fee sponsor is temporarily out of XLM. Try again later or switch to Freighter.'
    );
  }
  if (body.errorCode === 'ALREADY_FUNDED') {
    return body.error || 'This passkey smart account has already received test XLM.';
  }
  if (status === 429 || body.errorCode === 'RATE_LIMITED') {
    const secs =
      typeof body.retryAfterSec === 'number'
        ? body.retryAfterSec
        : retryAfterHeader
          ? Number(retryAfterHeader)
          : NaN;
    if (Number.isFinite(secs) && secs > 0) {
      const wait = formatRetryWait(secs);
      if (body.error) {
        return body.error.replace(/try again in \d+\s*s\.?/i, `Try again in ${wait}.`);
      }
      return `Rate limit reached. Try again in ${wait}.`;
    }
    return body.error || 'Too many requests right now. Please wait a moment and try again.';
  }
  return body.error || fallback;
}

export async function restorePasskeySession(): Promise<{
  address: string;
  credentialId: string;
} | null> {
  const { sponsorKit } = getKits();
  try {
    const res = await sponsorKit.connectWallet();
    if (!res) return null;
    return {
      address: res.contractId,
      credentialId: res.credentialId,
    };
  } catch {
    return null;
  }
}

export async function connectOrCreatePasskey(): Promise<{
  address: string;
  credentialId: string;
  deployTxHash?: string;
  isNew: boolean;
}> {
  const { storage, deployKit, sponsorKit } = getKits();

  // 1. Try silent session restore first.
  const silent = await restorePasskeySession();
  if (silent) {
    return { ...silent, isNew: false };
  }

  // 2. If a deployed passkey credential already exists in IndexedDB on this device, reconnect it.
  try {
    const stored = await storage.getAll();
    const deployed = stored.find((cred) => cred.deploymentStatus === 'deployed');
    if (deployed) {
      const reconnected = await sponsorKit.connectWallet({
        contractId: deployed.contractId,
        credentialId: deployed.credentialId,
      });
      if (reconnected) {
        return {
          address: reconnected.contractId,
          credentialId: reconnected.credentialId,
          isNew: false,
        };
      }
    }
  } catch (err) {
    // If user explicitly cancelled the passkey prompt, propagate that instead of creating a new one.
    const msg = mapContractErrorMessage(err, { walletKind: 'passkey' });
    if (/cancelled/i.test(msg)) {
      throw new Error(msg);
    }
    // Otherwise fall through to creating a fresh passkey smart account.
  }

  // 3. Create a new passkey and deploy its smart account via `/api/deploy-account`.
  let created;
  try {
    created = await deployKit.createWallet('Ajo Savings Circles', 'ajo-saver', {
      autoSubmit: true,
    });
  } catch (err) {
    throw new Error(mapContractErrorMessage(err, { walletKind: 'passkey' }));
  }

  if (!created.submitResult?.success) {
    const errMsg =
      created.submitResult && !created.submitResult.success
        ? created.submitResult.error.message
        : 'Smart account deployment failed. Please try again.';
    throw new Error(mapContractErrorMessage(new Error(errMsg), { walletKind: 'passkey' }));
  }

  const connected = await sponsorKit.connectWallet({
    contractId: created.contractId,
    credentialId: created.credentialId,
  });

  return {
    address: connected?.contractId ?? created.contractId,
    credentialId: created.credentialId,
    deployTxHash: created.submitResult.hash,
    isNew: true,
  };
}

export async function disconnectPasskey(): Promise<void> {
  const { sponsorKit } = getKits();
  try {
    await sponsorKit.disconnect();
  } catch {
    // Ignore storage clear failures on sign-out.
  }
}

export async function submitPasskeyInvocation<T>(
  assembled: AssembledTransaction<Result<T>>
): Promise<{ hash: string; value: T }> {
  const { sponsorKit } = getKits();

  if (!sponsorKit.isConnected) {
    const restored = await restorePasskeySession();
    if (!restored) {
      throw new Error('Your passkey session is not connected. Sign in with passkey again.');
    }
  }

  const builtTx = assembled.built;
  if (!builtTx || builtTx.operations.length !== 1) {
    throw new Error('Unexpected transaction shape for sponsored submission.');
  }

  const initialOp = builtTx.operations[0];
  if (initialOp.type !== 'invokeHostFunction') {
    throw new Error('Only contract invocations can be sponsored.');
  }

  const authEntries = assembled.simulationData?.result?.auth ?? [];

  let funcXdr: string;
  let authXdrs: string[];

  if (authEntries.length > 0) {
    let signedTx;
    try {
      signedTx = await sponsorKit.sign(assembled);
    } catch (err) {
      throw new Error(mapContractErrorMessage(err, { walletKind: 'passkey' }));
    }

    const signedOp = signedTx.built?.operations[0];
    if (!signedOp || signedOp.type !== 'invokeHostFunction') {
      throw new Error('Passkey signing did not produce a valid invocation.');
    }
    funcXdr = signedOp.func.toXdr('base64');
    authXdrs = (signedOp.auth ?? []).map((entry) => entry.toXdr('base64'));
  } else {
    // Permissionless invocations like `settle_round` require zero auth entries.
    funcXdr = initialOp.func.toXdr('base64');
    authXdrs = [];
  }

  let response: Response;
  try {
    response = await fetch(`${getPasskeyOrigin()}/api/sponsor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ func: funcXdr, auth: authXdrs }),
    });
  } catch {
    throw new Error(
      'Network error reaching the fee sponsor service. Check your connection and try again.'
    );
  }

  const payload = (await response.json().catch(() => ({}))) as SponsorApiResponse;

  if (!response.ok || !payload.success || !payload.hash) {
    const msg = formatApiFailure(
      response.status,
      payload,
      response.headers.get('retry-after'),
      'Sponsored transaction failed. Please try again.'
    );
    throw new Error(mapContractErrorMessage(new Error(msg), { walletKind: 'passkey' }));
  }

  // Prefer decoding the real on-chain return value when returned by `/api/sponsor`.
  let value: T;
  if (payload.returnValueXdr) {
    try {
      const decoded = assembled.options.parseResultXdr(
        xdr.ScVal.fromXdr(payload.returnValueXdr, 'base64')
      );
      if (decoded.isErr()) {
        throw new Error(
          mapContractErrorMessage(decoded.unwrapErr(), { walletKind: 'passkey' })
        );
      }
      value = decoded.unwrap();
    } catch (err) {
      if (err instanceof Error) throw err;
      value = assembled.result.unwrap();
    }
  } else {
    value = assembled.result.unwrap();
  }

  return {
    hash: payload.hash,
    value,
  };
}

export async function requestTestnetXlm(
  address: string
): Promise<{ hash: string; amountXlm: number }> {
  let response: Response;
  try {
    response = await fetch(`${getPasskeyOrigin()}/api/fund-account`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address }),
    });
  } catch {
    throw new Error(
      'Network error reaching the testnet faucet. Check your connection and try again.'
    );
  }

  const payload = (await response.json().catch(() => ({}))) as FundApiResponse;
  if (!response.ok || !payload.success || !payload.hash) {
    const msg = formatApiFailure(
      response.status,
      payload,
      response.headers.get('retry-after'),
      'Could not fund this passkey account right now. Please try again later.'
    );
    throw new Error(msg);
  }

  return {
    hash: payload.hash,
    amountXlm: payload.amountXlm ?? 100,
  };
}
