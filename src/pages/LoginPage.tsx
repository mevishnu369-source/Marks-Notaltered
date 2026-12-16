import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { signInWithPopup } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { apiRequest } from '../lib/api.ts';

type PortalRole = 'student' | 'teacher' | 'admin' | 'coe';

const ROLE_CONFIG: Record<
  PortalRole,
  {
    title: string;
    subtitle: string;
    idLabel: string;
    idPlaceholder: string;
    emailLabel: string;
    mfaRequired: boolean;
  }
> = {
  student: {
    title: 'Student Login',
    subtitle: 'Access your internal assessment marks, semester results, and official marksheets.',
    idLabel: 'USN / Registration Number',
    idPlaceholder: 'e.g. 1BM23CS001',
    emailLabel: 'Registered Email',
    mfaRequired: false,
  },
  teacher: {
    title: 'Teacher / Faculty Login',
    subtitle: 'Enter marks for assigned classes and submit audited correction recommendations.',
    idLabel: 'Teacher ID',
    idPlaceholder: 'e.g. FAC101',
    emailLabel: 'Registered Official Email',
    mfaRequired: false,
  },
  admin: {
    title: 'Administrator Login',
    subtitle: 'Manage academic records, student/teacher accounts, and routine pre-publication reviews.',
    idLabel: 'Admin ID',
    idPlaceholder: 'e.g. ADM001',
    emailLabel: 'Official Email',
    mfaRequired: true,
  },
  coe: {
    title: 'Controller of Examinations Login',
    subtitle: 'Highest examination authority with cryptographic verification and official publication access.',
    idLabel: 'COE ID',
    idPlaceholder: 'e.g. COE001',
    emailLabel: 'Official Email',
    mfaRequired: true,
  },
};

export function LoginPage({ onAuthSuccess }: { onAuthSuccess: () => Promise<void> }) {
  const { role: rawRole } = useParams<{ role: string }>();
  const role: PortalRole = ['student', 'teacher', 'admin', 'coe'].includes(rawRole || '')
    ? (rawRole as PortalRole)
    : 'student';
  const cfg = ROLE_CONFIG[role];
  const navigate = useNavigate();

  const [institutionCode, setInstitutionCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaSvg, setCaptchaSvg] = useState('');
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step-2 Email OTP challenge state
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [mfaMaskedEmail, setMfaMaskedEmail] = useState<string | null>(null);
  const [mfaDeliveryMode, setMfaDeliveryMode] = useState<'email' | 'dev_preview' | null>(null);
  const [devPreviewOtp, setDevPreviewOtp] = useState<string | null>(null);
  const [smtpWarning, setSmtpWarning] = useState<string | null>(null);

  // Forgot Password modal state
  const [resetMode, setResetMode] = useState<'none' | 'request' | 'confirm'>('none');
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [resetTokenInput, setResetTokenInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [devResetPreview, setDevResetPreview] = useState<string | null>(null);

  // Development-only demo helper
  const [devAccounts, setDevAccounts] = useState<any[]>([]);
  const captchaInputRef = useRef<HTMLInputElement | null>(null);

  async function loadCaptcha() {
    try {
      const res = await apiRequest<{ token: string; svg: string }>('/api/public/captcha');
      setCaptchaToken(res.token);
      setCaptchaSvg(res.svg);
      setCaptchaAnswer('');
    } catch {
      setError('Unable to load security verification challenge.');
    }
  }

  async function loadDevDemo() {
    try {
      const res = await apiRequest<{ accounts: any[] }>('/api/auth/dev-demo-info');
      setDevAccounts(res.accounts || []);
    } catch {
      setDevAccounts([]);
    }
  }

  useEffect(() => {
    setMfaChallengeToken(null);
    setMfaMaskedEmail(null);
    setMfaDeliveryMode(null);
    setDevPreviewOtp(null);
    setSmtpWarning(null);
    setMfaCode('');
    setError(null);
    loadCaptcha();
    loadDevDemo();
  }, [role]);

  function applyMfaChallengeResponse(res: any) {
    setMfaChallengeToken(res.mfaChallengeToken);
    setMfaMaskedEmail(res.maskedEmail || null);
    setMfaDeliveryMode(res.delivery || 'email');
    setDevPreviewOtp(res.devPreviewOtp || null);
    setSmtpWarning(res.smtpWarning || null);
    setMfaCode('');
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<any>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          role,
          institutionCode: institutionCode.trim(),
          email: email.trim(),
          password,
          captchaToken,
          captchaAnswer: captchaAnswer.trim(),
        }),
      });
      if ((res?.otpRequired || res?.mfaStepRequired) && res?.mfaChallengeToken) {
        applyMfaChallengeResponse(res);
        return;
      }
      await onAuthSuccess();
      navigate(`/dashboard/${role}`);
    } catch (err: any) {
      setError(err.message || 'Authentication failed.');
      loadCaptcha();
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyMfaStep(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaChallengeToken) return;
    setError(null);
    setLoading(true);
    try {
      await apiRequest('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          mfaChallengeToken,
          mfaCode: mfaCode.trim(),
        }),
      });
      await onAuthSuccess();
      navigate(`/dashboard/${role}`);
    } catch (err: any) {
      setError(err.message || 'Invalid OTP.');
    } finally {
      setLoading(false);
    }
  }

  async function handleResendMfaOtp() {
    if (!mfaChallengeToken) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<any>('/api/auth/otp/resend', {
        method: 'POST',
        body: JSON.stringify({ mfaChallengeToken }),
      });
      if (res?.mfaChallengeToken) {
        applyMfaChallengeResponse(res);
      }
    } catch (err: any) {
      setError(err.message || 'Unable to resend OTP.');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleLogin() {
    setError(null);
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const res = await apiRequest<any>('/api/auth/firebase-login', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ role }),
      });
      if ((res?.otpRequired || res?.mfaStepRequired) && res?.mfaChallengeToken) {
        applyMfaChallengeResponse(res);
        return;
      }
      await onAuthSuccess();
      navigate(`/dashboard/${role}`);
    } catch (err: any) {
      setError(err.message || 'Google Sign-In failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResetMsg(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string; devPreviewResetToken?: string }>(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim(),
            institutionCode: institutionCode.trim(),
            captchaToken,
            captchaAnswer: captchaAnswer.trim(),
          }),
        }
      );
      setResetMsg(res.message);
      if (res.devPreviewResetToken) {
        setDevResetPreview(res.devPreviewResetToken);
        setResetTokenInput(res.devPreviewResetToken);
      }
      setResetMode('confirm');
      loadCaptcha();
    } catch (err: any) {
      setError(err.message || 'Unable to request password reset.');
      loadCaptcha();
    } finally {
      setLoading(false);
    }
  }

  async function handleCompleteReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: resetTokenInput.trim(),
          newPassword: newPasswordInput,
          captchaToken,
          captchaAnswer: captchaAnswer.trim(),
        }),
      });
      setResetMsg(res.message);
      setResetMode('none');
      setPassword(newPasswordInput);
      loadCaptcha();
    } catch (err: any) {
      setError(err.message || 'Unable to reset password.');
      loadCaptcha();
    } finally {
      setLoading(false);
    }
  }

  const currentRoleDemo = devAccounts.find((a) => a.role === role);

  function fillDemoCredentials() {
    if (!currentRoleDemo) return;
    setInstitutionCode(currentRoleDemo.institutionCode);
    setEmail(currentRoleDemo.email);
    setPassword(currentRoleDemo.password);
    setTimeout(() => captchaInputRef.current?.focus(), 0);
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full mx-auto">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-800 hover:underline mb-6"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to BMS Landing Page</span>
        </Link>

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-center gap-2.5 text-navy-950">
            <ShieldCheck className="w-6 h-6 text-navy-800 shrink-0" aria-hidden="true" />
            <h1 className="font-display font-bold text-xl">{cfg.title}</h1>
          </div>
          <p className="mt-2 text-xs text-slate-600 leading-relaxed">{cfg.subtitle}</p>

          {error && (
            <div
              role="alert"
              className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {resetMsg && (
            <div className="mt-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{resetMsg}</span>
            </div>
          )}

          {resetMode === 'none' && mfaChallengeToken ? (
            <form onSubmit={handleVerifyMfaStep} className="mt-6 space-y-4">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1.5">
                <div className="font-semibold text-navy-950 flex items-center gap-2">
                  <Mail className="w-4 h-4 text-navy-800 shrink-0" aria-hidden="true" />
                  <span>
                    {mfaDeliveryMode === 'email'
                      ? `6-digit OTP sent to ${mfaMaskedEmail}`
                      : `Email OTP ready for ${mfaMaskedEmail}`}
                  </span>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  {mfaDeliveryMode === 'email'
                    ? 'Check your Gmail inbox (or Spam folder) for the 6-digit One-Time Password. It expires in 10 minutes.'
                    : smtpWarning
                      ? `${smtpWarning} Use the development preview OTP below while updating your Secrets.`
                      : 'Gmail SMTP (GMAIL_USER / GMAIL_APP_PASSWORD) is not yet configured in Secrets. Use the development preview OTP below locally, or configure Gmail SMTP to send real OTP emails to Gmail.'}
                </p>
                {devPreviewOtp && (
                  <div className="mt-2 p-2.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-mono text-xs flex items-center justify-between">
                    <span>Dev Preview OTP: <strong>{devPreviewOtp}</strong></span>
                    <button
                      type="button"
                      onClick={() => setMfaCode(devPreviewOtp)}
                      className="px-2 py-0.5 rounded bg-amber-200/70 hover:bg-amber-200 text-amber-950 font-sans font-semibold text-[11px]"
                    >
                      Fill OTP
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="mfa-step-code" className="block text-xs font-semibold text-slate-700 mb-1">
                  6-Digit Email OTP
                </label>
                <input
                  id="mfa-step-code"
                  type="text"
                  required
                  autoFocus
                  inputMode="numeric"
                  maxLength={6}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="000000"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-base font-mono tracking-widest text-center text-navy-950"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg bg-navy-900 text-white text-sm font-semibold hover:bg-navy-800 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>{loading ? 'Verifying OTP...' : 'Verify OTP & Sign In'}</span>
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleResendMfaOtp}
                  className="text-navy-700 font-medium hover:underline disabled:opacity-50"
                >
                  Resend OTP to Gmail
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMfaChallengeToken(null);
                    setDevPreviewOtp(null);
                    setMfaCode('');
                    setError(null);
                    loadCaptcha();
                  }}
                  className="text-slate-500 hover:text-slate-800"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          ) : resetMode === 'none' ? (
            <form onSubmit={handleLogin} className="mt-6 space-y-4">
              <div>
                <label htmlFor="inst-code" className="block text-xs font-semibold text-slate-700 mb-1">
                  {cfg.idLabel}
                </label>
                <input
                  id="inst-code"
                  type="text"
                  required
                  value={institutionCode}
                  onChange={(e) => setInstitutionCode(e.target.value)}
                  placeholder={cfg.idPlaceholder}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-mono text-navy-950"
                />
              </div>

              <div>
                <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700 mb-1">
                  {cfg.emailLabel}
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@bms.edu"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-navy-950"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-navy-950"
                />
              </div>

              {cfg.mfaRequired && (
                <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center gap-2">
                  <Mail className="w-3.5 h-3.5 text-navy-700 shrink-0" aria-hidden="true" />
                  <span>After verifying your password, a 6-digit OTP will be sent to your entered Gmail address.</span>
                </div>
              )}

              {/* Server-Verified Challenge CAPTCHA */}
              <div>
                <label htmlFor="captcha-answer" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Bot Protection Challenge
                </label>
                <div className="flex items-center gap-2">
                  {captchaSvg && (
                    <img
                      src={`data:image/svg+xml;utf8,${encodeURIComponent(captchaSvg)}`}
                      alt="Security verification challenge"
                      width={170}
                      height={44}
                      className="shrink-0 rounded-md overflow-hidden"
                    />
                  )}
                  <button
                    type="button"
                    onClick={loadCaptcha}
                    className="p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600"
                    aria-label="Refresh CAPTCHA"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <input
                    ref={captchaInputRef}
                    id="captcha-answer"
                    type="text"
                    required
                    inputMode="numeric"
                    value={captchaAnswer}
                    onChange={(e) => setCaptchaAnswer(e.target.value)}
                    placeholder="Answer"
                    className="w-full min-w-[70px] px-3 py-2.5 rounded-lg border border-slate-300 text-sm font-mono text-navy-950"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg bg-navy-900 text-white text-sm font-semibold hover:bg-navy-800 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4" aria-hidden="true" />
                <span>
                  {loading
                    ? 'Authenticating...'
                    : cfg.mfaRequired
                      ? 'Send OTP to Email'
                      : `Sign In to ${cfg.title.replace(' Login', '')}`}
                </span>
              </button>

              <div className="relative py-2">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-white px-2 text-slate-400">or provisioned Google SSO</span>
                </div>
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleLogin}
                className="w-full py-2.5 px-4 rounded-lg border border-slate-300 bg-white text-navy-950 text-xs font-semibold hover:bg-slate-50 transition-colors"
              >
                Sign in with Google (Provisioned Accounts Only)
              </button>

              <div className="pt-2 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setResetMode('request');
                    setError(null);
                  }}
                  className="text-navy-700 font-medium hover:underline"
                >
                  Forgot password?
                </button>
                <span className="text-slate-400">No self-registration</span>
              </div>
            </form>
          ) : resetMode === 'request' ? (
            <form onSubmit={handleRequestReset} className="mt-6 space-y-4">
              <h2 className="text-sm font-semibold text-navy-950 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-navy-700" />
                <span>Request Single-Use Password Reset</span>
              </h2>
              <div>
                <label htmlFor="reset-id" className="block text-xs font-semibold text-slate-700 mb-1">
                  {cfg.idLabel}
                </label>
                <input
                  id="reset-id"
                  type="text"
                  required
                  value={institutionCode}
                  onChange={(e) => setInstitutionCode(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="reset-email" className="block text-xs font-semibold text-slate-700 mb-1">
                  {cfg.emailLabel}
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="reset-cap" className="block text-xs font-semibold text-slate-700 mb-1">
                  CAPTCHA
                </label>
                <div className="flex items-center gap-2">
                  {captchaSvg && (
                    <img
                      src={`data:image/svg+xml;utf8,${encodeURIComponent(captchaSvg)}`}
                      alt="Security verification challenge"
                      width={170}
                      height={44}
                      className="shrink-0 rounded-md overflow-hidden"
                    />
                  )}
                  <input
                    id="reset-cap"
                    type="text"
                    required
                    value={captchaAnswer}
                    onChange={(e) => setCaptchaAnswer(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                    placeholder="Answer"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setResetMode('none')}
                  className="flex-1 py-2 px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 py-2 px-3 rounded-lg bg-navy-900 text-white text-xs font-semibold"
                >
                  Issue Reset Token
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleCompleteReset} className="mt-6 space-y-4">
              <h2 className="text-sm font-semibold text-navy-950">Complete Password Reset</h2>
              {devResetPreview && (
                <div className="p-2.5 rounded-lg bg-slate-100 text-xs text-slate-700 font-mono break-all">
                  Dev Preview Token: {devResetPreview}
                </div>
              )}
              <div>
                <label htmlFor="reset-token" className="block text-xs font-semibold text-slate-700 mb-1">
                  Single-Use Reset Token
                </label>
                <input
                  id="reset-token"
                  type="text"
                  required
                  value={resetTokenInput}
                  onChange={(e) => setResetTokenInput(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="reset-new-pwd" className="block text-xs font-semibold text-slate-700 mb-1">
                  New Password (min 8 chars)
                </label>
                <input
                  id="reset-new-pwd"
                  type="password"
                  required
                  minLength={8}
                  value={newPasswordInput}
                  onChange={(e) => setNewPasswordInput(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="reset-cap2" className="block text-xs font-semibold text-slate-700 mb-1">
                  CAPTCHA
                </label>
                <div className="flex items-center gap-2">
                  {captchaSvg && (
                    <img
                      src={`data:image/svg+xml;utf8,${encodeURIComponent(captchaSvg)}`}
                      alt="Security verification challenge"
                      width={170}
                      height={44}
                      className="shrink-0 rounded-md overflow-hidden"
                    />
                  )}
                  <input
                    id="reset-cap2"
                    type="text"
                    required
                    value={captchaAnswer}
                    onChange={(e) => setCaptchaAnswer(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                    placeholder="Answer"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setResetMode('none')}
                  className="flex-1 py-2 px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 py-2 px-3 rounded-lg bg-navy-900 text-white text-xs font-semibold"
                >
                  Update Password
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Development-Only Demo Credentials Helper */}
        {currentRoleDemo && (
          <div className="mt-5 bg-white border border-slate-200 rounded-xl p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-navy-950">Development-Only Demo Account</span>
              <button
                type="button"
                onClick={fillDemoCredentials}
                className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-navy-800 font-semibold transition-colors"
              >
                Fill Fields
              </button>
            </div>
            <div className="mt-2 space-y-1 text-slate-600 font-mono text-[11px]">
              <div>ID: {currentRoleDemo.institutionCode}</div>
              <div>Email: {currentRoleDemo.email}</div>
              <div>Pass: {currentRoleDemo.password}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
