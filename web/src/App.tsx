import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Header } from './components/Header';
import { ToastContainer } from './components/ToastContainer';
import { ToastProvider } from './context/ToastContext';
import { WalletProvider } from './context/WalletContext';
import { getConfigError } from './lib/config';
import { CircleDetailPage } from './pages/CircleDetailPage';
import { CreateCirclePage } from './pages/CreateCirclePage';
import { HomePage } from './pages/HomePage';
import { MyCirclesPage } from './pages/MyCirclesPage';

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
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/create" element={<CreateCirclePage />} />
                  <Route path="/my-circles" element={<MyCirclesPage />} />
                  <Route path="/circles/:id" element={<CircleDetailPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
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
