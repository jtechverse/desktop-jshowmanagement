import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { MobileFullscreenButton } from '@/components/MobileFullscreenButton';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { RequireAuth } from '@/components/RequireAuth';
import { Toaster } from '@/components/ui/feedback';
import { PublicLayout } from '@/components/PublicLayout';
import { LandingPage } from '@/pages/Landing';
import { AboutPage } from '@/pages/public/AboutPage';
import { ContactPage } from '@/pages/public/ContactPage';
import { PrivacyPolicyPage, TermsOfServicePage } from '@/pages/public/LegalPages';
import { MonitorPage } from '@/pages/Monitor';
import { AccountPage } from '@/pages/app/Account';
import { BillingPage } from '@/pages/app/Billing';
import { DashboardPage } from '@/pages/app/Dashboard';
import { EditorPage } from '@/pages/app/Editor';
import { PrompterPage } from '@/pages/app/Prompter';
import { PresentationPage } from '@/pages/app/Presentation';
import { ReportPage } from '@/pages/app/Report';
import { ResolumePage } from '@/pages/app/Resolume';
import { ShowtimePage } from '@/pages/app/Showtime';
import { AuthCallbackPage } from '@/pages/auth/AuthCallback';
import { ForgotPasswordPage } from '@/pages/auth/ForgotPassword';
import { LoginPage } from '@/pages/auth/Login';
import { RegisterPage } from '@/pages/auth/Register';
import { ResetPasswordPage } from '@/pages/auth/ResetPassword';
import { VerifyEmailPage } from '@/pages/auth/VerifyEmail';
import { isDesktopApp } from '@/lib/platform';
import { useAuthStore } from '@/stores/auth';

/**
 * Landing for guests; authenticated users (e.g. a session restored by the
 * desktop shell at launch) are taken straight to the dashboard instead of
 * staring at a "Masuk" button as if they were logged out.
 */
function LandingRoute() {
  const user = useAuthStore((s) => s.user);
  const booted = useAuthStore((s) => s.booted);
  const navigate = useNavigate();

  useEffect(() => {
    // Desktop shell: skip the marketing landing entirely — straight to login
    // (LoginPage forwards a restored session to /app).
    if (isDesktopApp()) {
      navigate('/login', { replace: true });
      return;
    }
    // The marketing site lives on the apex domain; the app subdomain goes
    // straight to login (LoginPage forwards signed-in users to /app).
    if (window.location.hostname.startsWith('app.')) {
      navigate('/login', { replace: true });
      return;
    }
    if (booted && user) navigate('/app', { replace: true });
  }, [booted, user, navigate]);

  return <LandingPage />;
}

export default function App() {
  const boot = useAuthStore((s) => s.boot);
  const location = useLocation();

  useEffect(() => {
    void boot();
  }, [boot]);

  return (
    // Outer safety net only (no pathname key): the layout subtree must NOT
    // remount on navigation (that reset sidebar state — plan fetch, socket
    // listeners — causing visible blinking). Page-level crashes are caught
    // by the pathname-keyed boundary around <Outlet /> inside AppLayout,
    // which keeps the navigating-away reset behavior where it matters.
    <ErrorBoundary>
      <MobileFullscreenButton />
      <Routes>
        <Route element={<PublicLayout />}>
          <Route index element={<LandingRoute />} />
          <Route path="tentang" element={<AboutPage />} />
          <Route path="kontak" element={<ContactPage />} />
          <Route path="privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="terms-of-service" element={<TermsOfServicePage />} />
        </Route>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/auth/callback" element={<AuthCallbackPage />} />

        {/* Public stage monitor — token in the path is the credential. */}
        <Route path="/m/:token" element={<MonitorPage />} />
        <Route path="/output/:token" element={<MonitorPage />} />

        <Route element={<RequireAuth />}>
          <Route path="/app" element={<AppLayout />}>
            <Route index element={<DashboardPage />} />
            <Route path="rundowns/:id/editor" element={<EditorPage />} />
            <Route path="rundowns/:id/showtime" element={<ShowtimePage />} />
            <Route path="rundowns/:id/prompter" element={<PrompterPage />} />
            <Route path="rundowns/:id/report" element={<ReportPage />} />
            <Route path="resolume" element={<ResolumePage />} />
            <Route path="presentations" element={<PresentationPage />} />
            <Route path="billing" element={<BillingPage />} />
            <Route path="account" element={<AccountPage />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </ErrorBoundary>
  );
}
