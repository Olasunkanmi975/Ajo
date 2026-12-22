import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Header } from './components/Header';
import { ToastContainer } from './components/ToastContainer';
import { ToastProvider } from './context/ToastContext';
import { WalletProvider } from './context/WalletContext';
import { getConfigError } from './lib/config';

const HomePage = lazy(() =>
  import('./pages/HomePage').then((m) => ({ default: m.HomePage }))
);
const CreateCirclePage = lazy(() =>
  import('./pages/CreateCirclePage').then((m) => ({ default: m.CreateCirclePage }))
);
const CircleDetailPage = lazy(() =>
  import('./pages/CircleDetailPage').then((m) => ({ default: m.CircleDetailPage }))
);
const MyCirclesPage = lazy(() =>
  import('./pages/MyCirclesPage').then((m) => ({ default: m.MyCirclesPage }))
);
const PasskeySpikePage = lazy(() =>
  import('./pages/PasskeySpikePage').then((m) => ({ default: m.PasskeySpikePage }))
);

function PageFallback() {
  return (
    <div className="state-box" role="status">
      <div className="spinner" aria-hidden="true" />
      <p>Loading page…</p>
    </div>
  );
}

export function App() {
  const configError = getConfigError();

  return (
    <BrowserRouter>
      <WalletProvider>
        <ToastProvider>
          <div className="app-shell">
            <Header />
            <main className="container main-content">
              {configError ? (
                <div className="state-box state-error" role="alert">
                  <h2>Configuration required</h2>
                  <p>{configError}</p>
                </div>
              ) : (
                <Suspense fallback={<PageFallback />}>
                  <Routes>
                    <Route path="/" element={<HomePage />} />
                    <Route path="/create" element={<CreateCirclePage />} />
                    <Route path="/my-circles" element={<MyCirclesPage />} />
                    <Route path="/circles/:id" element={<CircleDetailPage />} />
                    <Route path="/spike/passkey" element={<PasskeySpikePage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              )}
            </main>
            <footer className="site-footer container">
              <span>Ajo · Non-custodial rotating savings circles on Stellar Soroban</span>
              <span>Testnet demo, no real money</span>
            </footer>
            <ToastContainer />
          </div>
        </ToastProvider>
      </WalletProvider>
    </BrowserRouter>
  );
}

export default App;
