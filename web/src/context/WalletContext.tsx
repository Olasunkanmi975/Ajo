import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { WatchWalletChanges } from '@stellar/freighter-api';
import {
  INITIAL_WALLET_STATE,
  connectFreighter,
  inspectWallet,
  type WalletState,
} from '../lib/wallet';

interface WalletContextValue {
  wallet: WalletState;
  connecting: boolean;
  connect: () => Promise<void>;
  refreshWallet: () => Promise<void>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<WalletState>(INITIAL_WALLET_STATE);
  const [connecting, setConnecting] = useState(false);

  const refreshWallet = useCallback(async () => {
    const next = await inspectWallet();
    setWallet(next);
  }, []);

  const connect = useCallback(async () => {
    setConnecting(true);
    try {
      const next = await connectFreighter();
      setWallet(next);
    } finally {
      setConnecting(false);
    }
  }, []);

  useEffect(() => {
    void refreshWallet();

    const watcher = new WatchWalletChanges(3000);
    watcher.watch(() => {
      void refreshWallet();
    });

    return () => {
      watcher.stop();
    };
  }, [refreshWallet]);

  return (
    <WalletContext.Provider value={{ wallet, connecting, connect, refreshWallet }}>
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
