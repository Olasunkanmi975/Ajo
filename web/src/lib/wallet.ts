import {
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
  signTransaction as freighterSignTransaction,
} from '@stellar/freighter-api';
import type { AssembledTransaction, Result } from '@stellar/stellar-sdk/contract';
import { config } from './config';
import { mapContractErrorMessage } from './errors';

export type WalletKind = 'freighter' | 'passkey';

export interface WriteTxResult<T> {
  hash: string;
  value: T;
}

/**
 * Unified signing & submission interface shared by both Freighter (`G...`)
 * and Passkey smart-account (`C...`) wallets.
 */
export interface WalletAdapter {
  kind: WalletKind;
  address: string;
  submitInvocation: <T>(
    assembledPromise: Promise<AssembledTransaction<Result<T>>>
  ) => Promise<WriteTxResult<T>>;
}

export interface WalletState {
  kind: WalletKind | null;
  installed: boolean;
  webAuthnSupported: boolean;
  connected: boolean;
  address: string | null;
  network: string | null;
  networkPassphrase: string | null;
  wrongNetwork: boolean;
  checking: boolean;
  balanceStroops: bigint | null;
  error: string | null;
}

const WALLET_MODE_STORAGE_KEY = 'ajo_wallet_mode';

export function isWebAuthnSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.isSecureContext && typeof window.PublicKeyCredential !== 'undefined');
}

export const INITIAL_WALLET_STATE: WalletState = {
  kind: null,
  installed: false,
  webAuthnSupported: isWebAuthnSupported(),
  connected: false,
  address: null,
  network: null,
  networkPassphrase: null,
  wrongNetwork: false,
  checking: true,
  balanceStroops: null,
  error: null,
};

export function getSavedWalletKind(): WalletKind | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(WALLET_MODE_STORAGE_KEY);
    if (raw === 'passkey' || raw === 'freighter') return raw;
  } catch {
    // Ignore storage access errors in private browsing.
  }
  return null;
}

export function setSavedWalletKind(kind: WalletKind | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (kind === null) {
      window.localStorage.removeItem(WALLET_MODE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(WALLET_MODE_STORAGE_KEY, kind);
    }
  } catch {
    // Ignore storage access errors.
  }
}

function isExpectedTestnet(network: string | null, passphrase: string | null): boolean {
  if (passphrase && passphrase === config.networkPassphrase) {
    return true;
  }
  if (network && network.toUpperCase() === 'TESTNET') {
    return true;
  }
  return false;
}

export async function inspectFreighterWallet(): Promise<WalletState> {
  const webAuthnSupported = isWebAuthnSupported();
  try {
    const conn = await isConnected();
    if (conn.error || !conn.isConnected) {
      return {
        ...INITIAL_WALLET_STATE,
        webAuthnSupported,
        installed: false,
        checking: false,
      };
    }

    const net = await getNetwork();
    const network = net.error ? null : net.network;
    const networkPassphrase = net.error ? null : net.networkPassphrase;
    const wrongNetwork = !isExpectedTestnet(network, networkPassphrase);

    const allowed = await isAllowed();
    if (allowed.error || !allowed.isAllowed) {
      return {
        kind: null,
        installed: true,
        webAuthnSupported,
        connected: false,
        address: null,
        network,
        networkPassphrase,
        wrongNetwork,
        checking: false,
        balanceStroops: null,
        error: null,
      };
    }

    const addr = await getAddress();
    const address = !addr.error && addr.address ? addr.address : null;

    return {
      kind: address ? 'freighter' : null,
      installed: true,
      webAuthnSupported,
      connected: Boolean(address),
      address,
      network,
      networkPassphrase,
      wrongNetwork,
      checking: false,
      balanceStroops: null,
      error: null,
    };
  } catch {
    return {
      ...INITIAL_WALLET_STATE,
      webAuthnSupported,
      installed: false,
      checking: false,
    };
  }
}

export async function connectFreighterWallet(): Promise<WalletState> {
  const webAuthnSupported = isWebAuthnSupported();
  const conn = await isConnected();
  if (conn.error || !conn.isConnected) {
    return {
      ...INITIAL_WALLET_STATE,
      webAuthnSupported,
      installed: false,
      checking: false,
      error: 'Freighter extension was not detected. Install Freighter or continue with a passkey.',
    };
  }

  const access = await requestAccess();
  if (access.error || !access.address) {
    return {
      ...(await inspectFreighterWallet()),
      error: access.error?.message || 'Wallet connection was declined in Freighter.',
    };
  }

  const net = await getNetwork();
  const network = net.error ? null : net.network;
  const networkPassphrase = net.error ? null : net.networkPassphrase;
  const wrongNetwork = !isExpectedTestnet(network, networkPassphrase);

  setSavedWalletKind('freighter');

  return {
    kind: 'freighter',
    installed: true,
    webAuthnSupported,
    connected: true,
    address: access.address,
    network,
    networkPassphrase,
    wrongNetwork,
    checking: false,
    balanceStroops: null,
    error: null,
  };
}

export async function signWithFreighter(
  xdrStr: string,
  opts?: { networkPassphrase?: string; address?: string }
): Promise<{
  signedTxXdr: string;
  signerAddress?: string;
  error?: { message: string; code: number };
}> {
  const res = await freighterSignTransaction(xdrStr, {
    networkPassphrase: opts?.networkPassphrase || config.networkPassphrase,
    address: opts?.address,
  });

  if (res.error) {
    return {
      signedTxXdr: '',
      signerAddress: res.signerAddress,
      error: {
        message: res.error.message || 'Freighter declined to sign the transaction.',
        code: res.error.code ?? -1,
      },
    };
  }

  return {
    signedTxXdr: res.signedTxXdr,
    signerAddress: res.signerAddress,
  };
}

export async function restorePasskeyWallet(freighterInstalled: boolean): Promise<WalletState | null> {
  if (!isWebAuthnSupported()) return null;
  const mod = await import('./passkey');
  const session = await mod.restorePasskeySession();
  if (!session) return null;

  return {
    kind: 'passkey',
    installed: freighterInstalled,
    webAuthnSupported: true,
    connected: true,
    address: session.address,
    network: 'TESTNET',
    networkPassphrase: config.networkPassphrase,
    wrongNetwork: false,
    checking: false,
    balanceStroops: null,
    error: null,
  };
}

export async function connectPasskeyWallet(freighterInstalled: boolean): Promise<{
  state: WalletState;
  deployTxHash?: string;
  isNew: boolean;
}> {
  if (!isWebAuthnSupported()) {
    return {
      state: {
        ...INITIAL_WALLET_STATE,
        installed: freighterInstalled,
        webAuthnSupported: false,
        checking: false,
        error:
          'Passkeys are not supported in this browser or context. Use a modern browser over HTTPS or connect Freighter instead.',
      },
      isNew: false,
    };
  }

  try {
    const mod = await import('./passkey');
    const res = await mod.connectOrCreatePasskey();
    setSavedWalletKind('passkey');
    return {
      state: {
        kind: 'passkey',
        installed: freighterInstalled,
        webAuthnSupported: true,
        connected: true,
        address: res.address,
        network: 'TESTNET',
        networkPassphrase: config.networkPassphrase,
        wrongNetwork: false,
        checking: false,
        balanceStroops: null,
        error: null,
      },
      deployTxHash: res.deployTxHash,
      isNew: res.isNew,
    };
  } catch (err) {
    return {
      state: {
        ...INITIAL_WALLET_STATE,
        installed: freighterInstalled,
        webAuthnSupported: true,
        checking: false,
        error: mapContractErrorMessage(err, { walletKind: 'passkey' }),
      },
      isNew: false,
    };
  }
}

export async function signOutPasskeyWallet(): Promise<void> {
  setSavedWalletKind(null);
  if (!isWebAuthnSupported()) return;
  try {
    const mod = await import('./passkey');
    await mod.disconnectPasskey();
  } catch {
    // Best-effort clear.
  }
}

export async function requestPasskeyTestXlm(
  address: string
): Promise<{ hash: string; amountXlm: number }> {
  const mod = await import('./passkey');
  return mod.requestTestnetXlm(address);
}

/**
 * Build a unified `WalletAdapter` whose `submitInvocation` handles both Freighter
 * (`signAndSend`) and Passkey smart-account (`sign` + `/api/sponsor`) transparently.
 */
export function createWalletAdapter(kind: WalletKind, address: string): WalletAdapter {
  return {
    kind,
    address,
    async submitInvocation<T>(
      assembledPromise: Promise<AssembledTransaction<Result<T>>>
    ): Promise<WriteTxResult<T>> {
      let assembled: AssembledTransaction<Result<T>>;
      try {
        assembled = await assembledPromise;
      } catch (err) {
        throw new Error(mapContractErrorMessage(err, { walletKind: kind }));
      }

      if (assembled.result.isErr()) {
        throw new Error(
          mapContractErrorMessage(assembled.result.unwrapErr(), { walletKind: kind })
        );
      }

      if (kind === 'passkey') {
        const mod = await import('./passkey');
        return mod.submitPasskeyInvocation(assembled);
      }

      try {
        const sent = await assembled.signAndSend();
        const txHash =
          sent.sendTransactionResponse?.hash ||
          (sent.getTransactionResponse && 'txHash' in sent.getTransactionResponse
            ? sent.getTransactionResponse.txHash
            : '') ||
          '';

        if (sent.result.isErr()) {
          throw new Error(
            mapContractErrorMessage(sent.result.unwrapErr(), { walletKind: 'freighter' })
          );
        }

        return {
          hash: txHash,
          value: sent.result.unwrap(),
        };
      } catch (err) {
        throw new Error(mapContractErrorMessage(err, { walletKind: 'freighter' }));
      }
    },
  };
}
