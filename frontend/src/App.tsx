import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { LandingPage } from './pages/LandingPage';
import { PhasePlaceholderPage } from './pages/PhasePlaceholderPage';

export function App() {
  return (
    <BrowserRouter>
      <AppShell>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route
            path="/login"
            element={
              <PhasePlaceholderPage
                title="Sign In"
                phase="Phase 2"
                description="Student and admin session authentication will be wired in Phase 2."
              />
            }
          />
          <Route
            path="/register"
            element={
              <PhasePlaceholderPage
                title="Create Account"
                phase="Phase 2"
                description="Student registration with Argon2id hashing will be wired in Phase 2."
              />
            }
          />
          <Route
            path="/browse"
            element={
              <PhasePlaceholderPage
                title="Browse Reports"
                phase="Phase 2"
                description="Keyword search, category filters, location/date filters, and pagination will be wired in Phase 2."
              />
            }
          />
          <Route
            path="/dashboard"
            element={
              <PhasePlaceholderPage
                title="Dashboard"
                phase="Phase 2"
                description="User reports, claims summary, and notifications overview will be wired in Phase 2."
              />
            }
          />
          <Route
            path="/report/lost"
            element={
              <PhasePlaceholderPage
                title="Report Lost Item"
                phase="Phase 2"
                description="Lost item reporting with image uploads will be wired in Phase 2."
              />
            }
          />
          <Route
            path="/report/found"
            element={
              <PhasePlaceholderPage
                title="Report Found Item"
                phase="Phase 2"
                description="Found item reporting with private identifying details and image uploads will be wired in Phase 2."
              />
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
    </BrowserRouter>
  );
}

export default App;

