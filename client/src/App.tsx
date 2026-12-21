import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { I18nProvider } from './i18n';
import { ToastProvider } from './components/Toast';
import { AuthProvider, useAuth } from './auth';
import { AppLayout } from './layouts/AppLayout';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Gallery } from './pages/Gallery';
import { Wizard } from './pages/Wizard';
import { ModelDetail } from './pages/ModelDetail';
import { Compare } from './pages/Compare';
import { Settings } from './pages/Settings';
import { Presentation } from './pages/Presentation';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <div className="center-page">…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <>{children}</>;
}

export function App() {
  return (
    <I18nProvider>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/present/:token" element={<Presentation />} />
              <Route
                element={
                  <RequireAuth>
                    <AppLayout />
                  </RequireAuth>
                }
              >
                <Route path="/" element={<Dashboard />} />
                <Route path="/gallery" element={<Gallery />} />
                <Route path="/new" element={<Wizard />} />
                <Route path="/wizard/:id" element={<Wizard />} />
                <Route path="/models/:id" element={<ModelDetail />} />
                <Route path="/compare" element={<Compare />} />
                <Route path="/settings" element={<Settings />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </I18nProvider>
  );
}
