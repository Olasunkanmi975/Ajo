import {
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
  signTransaction as freighterSignTransaction,
} from '@stellar/freighter-api';
import { config } from './config';

export interface WalletState {
  installed: boolean;
  connected: boolean;
  address: string | null;
  network: string | null;
  networkPassphrase: string | null;
  wrongNetwork: boolean;
  checking: boolean;
  error: string | null;
}

export const INITIAL_WALLET_STATE: WalletState = {
  installed: false,
  connected: false,
  address: null,
  network: null,
  networkPassphrase: null,
  wrongNetwork: false,
  checking: true,
  error: null,
};

function isExpectedTestnet(network: string | null, passphrase: string | null): boolean {
  if (passphrase && passphrase === config.networkPassphrase) {
    return true;
  }
  if (network && network.toUpperCase() === 'TESTNET') {
    return true;
  }
  return false;
}

export async function inspectWallet(): Promise<WalletState> {
  try {
    const conn = await isConnected();
    if (conn.error || !conn.isConnected) {
      return {
        ...INITIAL_WALLET_STATE,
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
        installed: true,
        connected: false,
        address: null,
        network,
        networkPassphrase,
        wrongNetwork,
        checking: false,
        error: null,
      };
    }

    const addr = await getAddress();
    const address = !addr.error && addr.address ? addr.address : null;

    return {
      installed: true,
      connected: Boolean(address),
      address,
      network,
      networkPassphrase,
      wrongNetwork,
      checking: false,
      error: null,
    };
  } catch {
    return {
      ...INITIAL_WALLET_STATE,
      installed: false,
      checking: false,
    };
  }
}

export async function connectFreighter(): Promise<WalletState> {
  const conn = await isConnected();
  if (conn.error || !conn.isConnected) {
    return {
      ...INITIAL_WALLET_STATE,
      installed: false,
      checking: false,
      error: 'Freighter extension was not detected. Install Freighter to connect.',
    };
  }

  const access = await requestAccess();
  if (access.error || !access.address) {
    return {
      ...(await inspectWallet()),
      error: access.error?.message || 'Wallet connection was declined in Freighter.',
    };
  }

  const net = await getNetwork();
  const network = net.error ? null : net.network;
  const networkPassphrase = net.error ? null : net.networkPassphrase;
  const wrongNetwork = !isExpectedTestnet(network, networkPassphrase);

  return {
    installed: true,
    connected: true,
    address: access.address,
    network,
    networkPassphrase,
    wrongNetwork,
    checking: false,
    error: null,
  };
}

export async function signWithFreighter(
  xdr: string,
  opts?: { networkPassphrase?: string; address?: string }
): Promise<{
  signedTxXdr: string;
  signerAddress?: string;
  error?: { message: string; code: number };
}> {
  const res = await freighterSignTransaction(xdr, {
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
