import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { apiRequest } from './lib/api.ts';
import { AdminDashboard } from './pages/AdminDashboard.tsx';
import { CoeDashboard } from './pages/CoeDashboard.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { StudentDashboard } from './pages/StudentDashboard.tsx';
import { TeacherDashboard } from './pages/TeacherDashboard.tsx';
import { VerifyMarksheetPage } from './pages/VerifyMarksheetPage.tsx';

function AppRoutes() {
  const [user, setUser] = useState<any>(null);
  const [institution, setInstitution] = useState<any>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const navigate = useNavigate();

  async function refreshSession() {
    try {
      const me = await apiRequest<{ user: any }>('/api/auth/me');
      setUser(me.user);
    } catch {
      setUser(null);
    } finally {
      setCheckingAuth(false);
    }
  }

  async function refreshInstitution() {
    try {
      const res = await apiRequest<{ institution: any }>('/api/public/institution');
      setInstitution(res.institution);
    } catch {
      // Ignore transient error
    }
  }

  useEffect(() => {
    refreshInstitution();
    refreshSession();
  }, []);

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore
    }
    setUser(null);
    navigate('/');
  }

  const instName = institution?.name || 'BMS College of Engineering';

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Initializing secure BMS session...
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/verify/:marksheetCode" element={<VerifyMarksheetPage />} />
      <Route path="/login/:role" element={<LoginPage onAuthSuccess={refreshSession} />} />

      <Route
        path="/dashboard/student"
        element={
          user?.role === 'student' ? (
            <StudentDashboard institutionName={instName} onLogout={handleLogout} />
          ) : (
            <Navigate to="/login/student" replace />
          )
        }
      />

      <Route
        path="/dashboard/teacher"
        element={
          user?.role === 'teacher' ? (
            <TeacherDashboard institutionName={instName} onLogout={handleLogout} />
          ) : (
            <Navigate to="/login/teacher" replace />
          )
        }
      />

      <Route
        path="/dashboard/admin"
        element={
          user?.role === 'admin' ? (
            <AdminDashboard institutionName={instName} user={user} onLogout={handleLogout} />
          ) : (
            <Navigate to="/login/admin" replace />
          )
        }
      />

      <Route
        path="/dashboard/coe"
        element={
          user?.role === 'coe' ? (
            <CoeDashboard
              institution={institution}
              user={user}
              onInstitutionUpdated={refreshInstitution}
              onProfileUpdated={refreshSession}
              onLogout={handleLogout}
            />
          ) : (
            <Navigate to="/login/coe" replace />
          )
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
