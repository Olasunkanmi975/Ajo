import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { WatchWalletChanges } from '@stellar/freighter-api';
import { fetchTokenBalance } from '../lib/stellar';
import {
  INITIAL_WALLET_STATE,
  connectFreighterWallet,
  connectPasskeyWallet,
  createWalletAdapter,
  getSavedWalletKind,
  inspectFreighterWallet,
  requestPasskeyTestXlm,
  restorePasskeyWallet,
  setSavedWalletKind,
  signOutPasskeyWallet,
  type WalletAdapter,
  type WalletKind,
  type WalletState,
} from '../lib/wallet';

interface WalletContextValue {
  wallet: WalletState;
  adapter: WalletAdapter | null;
  connecting: WalletKind | null;
  funding: boolean;
  connect: () => Promise<void>;
  connectPasskey: () => Promise<{ deployTxHash?: string; isNew: boolean } | null>;
  signOut: () => Promise<void>;
  getTestXlm: () => Promise<{ hash: string; amountXlm: number }>;
  refreshWallet: () => Promise<void>;
  refreshBalance: (overrideAddress?: string) => Promise<bigint | null>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<WalletState>(INITIAL_WALLET_STATE);
  const [connecting, setConnecting] = useState<WalletKind | null>(null);
  const [funding, setFunding] = useState(false);

  const walletKindRef = useRef<WalletKind | null>(null);
  const walletAddressRef = useRef<string | null>(null);
  const freighterInstalledRef = useRef<boolean>(false);

  useEffect(() => {
    walletKindRef.current = wallet.kind;
    walletAddressRef.current = wallet.address;
    freighterInstalledRef.current = wallet.installed;
  }, [wallet.kind, wallet.address, wallet.installed]);

  const refreshBalance = useCallback(async (overrideAddress?: string): Promise<bigint | null> => {
    const addr = overrideAddress ?? walletAddressRef.current;
    if (!addr) return null;
    try {
      const bal = await fetchTokenBalance(addr);
      setWallet((prev) => (prev.address === addr ? { ...prev, balanceStroops: bal } : prev));
      return bal;
    } catch {
      return null;
    }
  }, []);

  const refreshWallet = useCallback(async () => {
    const freighterState = await inspectFreighterWallet();
    freighterInstalledRef.current = freighterState.installed;

    // Prefer restoring a persisted passkey session across reloads.
    const savedKind = getSavedWalletKind();
    if (savedKind === 'passkey' || walletKindRef.current === 'passkey') {
      const passkeyState = await restorePasskeyWallet(freighterState.installed);
      if (passkeyState) {
        setWallet(passkeyState);
        if (passkeyState.address) {
          void refreshBalance(passkeyState.address);
        }
        return;
      }
      setSavedWalletKind(null);
    }

    setWallet(freighterState);
    if (freighterState.connected && freighterState.address) {
      void refreshBalance(freighterState.address);
    }
  }, [refreshBalance]);

  const connect = useCallback(async () => {
    setConnecting('freighter');
    try {
      const next = await connectFreighterWallet();
      setWallet(next);
      if (next.connected && next.address) {
        void refreshBalance(next.address);
      }
    } finally {
      setConnecting(null);
    }
  }, [refreshBalance]);

  const connectPasskey = useCallback(async () => {
    setConnecting('passkey');
    try {
      const res = await connectPasskeyWallet(freighterInstalledRef.current);
      setWallet(res.state);
      if (res.state.connected && res.state.address) {
        void refreshBalance(res.state.address);
        return { deployTxHash: res.deployTxHash, isNew: res.isNew };
      }
      return null;
    } finally {
      setConnecting(null);
    }
  }, [refreshBalance]);

  const signOut = useCallback(async () => {
    const currentKind = walletKindRef.current;
    setSavedWalletKind(null);
    if (currentKind === 'passkey') {
      await signOutPasskeyWallet();
    }
    setWallet((prev) => ({
      ...INITIAL_WALLET_STATE,
      installed: prev.installed,
      webAuthnSupported: prev.webAuthnSupported,
      checking: false,
    }));
  }, []);

  const getTestXlm = useCallback(async () => {
    const addr = walletAddressRef.current;
    if (!addr || walletKindRef.current !== 'passkey') {
      throw new Error('Sign in with a passkey account first to request test XLM.');
    }
    setFunding(true);
    try {
      const res = await requestPasskeyTestXlm(addr);
      await refreshBalance(addr);
      return res;
    } finally {
      setFunding(false);
    }
  }, [refreshBalance]);

  useEffect(() => {
    void refreshWallet();

    const watcher = new WatchWalletChanges(3000);
    watcher.watch(() => {
      // Do not overwrite an active passkey session when Freighter state changes in the background.
      if (walletKindRef.current === 'passkey') return;
      void refreshWallet();
    });

    return () => {
      watcher.stop();
    };
  }, [refreshWallet]);

  const adapter = useMemo(() => {
    if (!wallet.connected || !wallet.address || !wallet.kind) return null;
    return createWalletAdapter(wallet.kind, wallet.address);
  }, [wallet.connected, wallet.address, wallet.kind]);

  return (
    <WalletContext.Provider
      value={{
        wallet,
        adapter,
        connecting,
        funding,
        connect,
        connectPasskey,
        signOut,
        getTestXlm,
        refreshWallet,
        refreshBalance,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) {
    throw new Error('useWallet must be used inside WalletProvider');
  }
  return ctx;
}
