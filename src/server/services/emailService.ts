import nodemailer from 'nodemailer';

function cleanEnv(val: string | undefined): string {
  return (val || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();
}

function getSmtpConfig() {
  const rawGmailUser = cleanEnv(process.env.GMAIL_USER);
  const gmailUser = rawGmailUser && !rawGmailUser.includes('@') ? `${rawGmailUser}@gmail.com` : rawGmailUser;
  const gmailAppPassword = cleanEnv(process.env.GMAIL_APP_PASSWORD).replace(/[\s\u00A0]+/g, '');

  if (gmailUser && gmailAppPassword) {
    return {
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: gmailUser,
      pass: gmailAppPassword,
      fromEmail: gmailUser,
      fromName: cleanEnv(process.env.MAIL_FROM_NAME) || 'BMS College of Engineering',
      isGmail: true,
    };
  }

  const smtpHost = cleanEnv(process.env.SMTP_HOST);
  const smtpUser = cleanEnv(process.env.SMTP_USER);
  const smtpPass = cleanEnv(process.env.SMTP_PASS);
  const smtpPort = Number(cleanEnv(process.env.SMTP_PORT)) || 587;

  if (smtpHost && smtpUser && smtpPass) {
    return {
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      user: smtpUser,
      pass: smtpPass,
      fromEmail: cleanEnv(process.env.SMTP_FROM) || smtpUser,
      fromName: cleanEnv(process.env.MAIL_FROM_NAME) || 'BMS College of Engineering',
      isGmail: false,
    };
  }

  return null;
}

export function isEmailConfigured(): boolean {
  return getSmtpConfig() !== null;
}

export function describeSmtpFailure(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  const cfg = getSmtpConfig();
  if (msg.includes('535') || msg.toLowerCase().includes('badcredentials') || msg.toLowerCase().includes('username and password not accepted')) {
    if (cfg?.isGmail && !/^[a-zA-Z0-9]{16}$/.test(cfg.pass)) {
      return 'Gmail rejected login (535): GMAIL_APP_PASSWORD does not match a 16-character Google App Password. Enable 2-Step Verification on your Gmail account and generate an App Password at myaccount.google.com/apppasswords (do not use your regular Gmail password).';
    }
    return 'Gmail rejected GMAIL_USER / GMAIL_APP_PASSWORD (535). Verify GMAIL_USER is the exact Gmail address where 2-Step Verification is enabled and GMAIL_APP_PASSWORD is an active 16-character Google App Password.';
  }
  return 'Unable to send the 6-digit OTP via Gmail SMTP. Check GMAIL_USER and GMAIL_APP_PASSWORD in Settings -> Secrets.';
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendMfaOtpEmail(params: {
  to: string;
  fullName: string;
  institutionCode: string;
  role: string;
  otp: string;
  expiresMinutes: number;
}): Promise<void> {
  const cfg = getSmtpConfig();
  if (!cfg) {
    throw new Error('Gmail SMTP is not configured.');
  }

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
  });

  const roleLabel = params.role === 'coe' ? 'Controller of Examinations' : 'Administrator';
  const safeName = escapeHtml(params.fullName);
  const safeCode = escapeHtml(params.institutionCode);
  const safeOtp = escapeHtml(params.otp);
  const safeFromName = cfg.fromName.replace(/["\r\n]/g, '');

  await transporter.sendMail({
    from: `"${safeFromName}" <${cfg.fromEmail}>`,
    to: params.to,
    subject: `${params.otp} is your BMS ${roleLabel} Login OTP`,
    text: [
      `Hello ${params.fullName},`,
      '',
      `A login attempt was initiated for your BMS ${roleLabel} account (${params.institutionCode}).`,
      '',
      `Your 6-digit One-Time Password (OTP) is: ${params.otp}`,
      '',
      `This OTP expires in ${params.expiresMinutes} minutes and can only be used once.`,
      'If you did not initiate this sign-in, please ignore this email and contact the Examination Office immediately.',
      '',
      `${cfg.fromName} — BMS Secure Marks Management System`,
    ].join('\n'),
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff; color: #0f172a;">
        <div style="font-size: 13px; font-weight: 700; color: #1e3a8a; letter-spacing: 0.04em; text-transform: uppercase;">
          ${escapeHtml(cfg.fromName)}
        </div>
        <h2 style="margin: 8px 0 12px; font-size: 18px; color: #0f172a;">
          ${escapeHtml(roleLabel)} Sign-In OTP
        </h2>
        <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: #334155;">
          Hello <strong>${safeName}</strong>, enter the 6-digit One-Time Password (OTP) below to complete sign-in for ID <strong>${safeCode}</strong>:
        </p>
        <div style="margin: 20px 0; padding: 16px; border-radius: 10px; background: #f8fafc; border: 1px solid #cbd5e1; text-align: center;">
          <span style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 28px; font-weight: 700; letter-spacing: 0.25em; color: #0f172a;">
            ${safeOtp}
          </span>
        </div>
        <p style="margin: 0 0 8px; font-size: 12px; color: #64748b;">
          This OTP expires in <strong>${params.expiresMinutes} minutes</strong> and can only be used once.
        </p>
        <p style="margin: 0; font-size: 12px; color: #64748b;">
          If you did not request this login, contact the Controller of Examinations office immediately.
        </p>
      </div>
    `,
  });
}
