export interface AppConfig {
  network: string;
  rpcUrl: string;
  networkPassphrase: string;
  contractId: string;
  tokenId: string;
  explorerTxBase: string;
  explorerContractBase: string;
}

const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
const DEFAULT_PASSPHRASE = 'Test SDF Network ; September 2015';

export const config: AppConfig = {
  network: (import.meta.env.VITE_STELLAR_NETWORK || 'testnet').toLowerCase(),
  rpcUrl: import.meta.env.VITE_STELLAR_RPC_URL || DEFAULT_RPC_URL,
  networkPassphrase: import.meta.env.VITE_STELLAR_NETWORK_PASSPHRASE || DEFAULT_PASSPHRASE,
  contractId: (import.meta.env.VITE_AJO_CONTRACT_ID || '').trim(),
  tokenId: (import.meta.env.VITE_AJO_TOKEN_ID || '').trim(),
  explorerTxBase: 'https://stellar.expert/explorer/testnet/tx/',
  explorerContractBase: 'https://stellar.expert/explorer/testnet/contract/',
};

export function getConfigError(): string | null {
  if (!config.contractId) {
    return 'Missing VITE_AJO_CONTRACT_ID in web/.env. Run "npm run deploy:testnet" from the repo root or copy .env.example to web/.env.';
  }
  if (!config.tokenId) {
    return 'Missing VITE_AJO_TOKEN_ID in web/.env. Run "npm run deploy:testnet" from the repo root or copy .env.example to web/.env.';
  }
  return null;
}

export function txExplorerUrl(hash: string): string {
  return `${config.explorerTxBase}${hash}`;
}

export function contractExplorerUrl(id: string): string {
  return `${config.explorerContractBase}${id}`;
}
