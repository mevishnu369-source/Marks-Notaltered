import crypto from 'crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  administrators,
  controllersOfExaminations,
  mfaEmailOtps,
  passwordResetTokens,
  sessions,
  students,
  teachers,
  users,
} from '../../db/schema.ts';
import { adminAuth } from '../../lib/firebase-admin.ts';
import {
  type AuthRequest,
  clearSessionCookie,
  getClientIp,
  requireAuth,
  setSessionCookie,
  type UserRole,
} from '../middleware/auth.ts';
import { appendAuditLog, recordSecurityEvent } from '../services/auditService.ts';
import {
  createMfaChallengeToken,
  generateEmailOtpCode,
  generateRandomToken,
  hashPassword,
  hashToken,
  verifyCaptchaChallenge,
  verifyMfaChallengeToken,
  verifyPassword,
} from '../services/cryptoService.ts';
import { describeSmtpFailure, isEmailConfigured, maskEmail, sendMfaOtpEmail } from '../services/emailService.ts';
import { ensureSeeded } from '../services/seedService.ts';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

const loginSchema = z.object({
  role: z.enum(['student', 'teacher', 'admin', 'coe']),
  institutionCode: z.string().trim().min(2).max(40),
  email: z.string().trim().email(),
  password: z.string().min(6).max(128),
  captchaToken: z.string().min(10),
  captchaAnswer: z.string().trim().min(1),
  mfaCode: z.string().trim().optional(),
});

async function createSessionForUser(req: AuthRequest, res: any, user: typeof users.$inferSelect) {
  const rawToken = generateRandomToken(32);
  const csrfToken = generateRandomToken(24);
  const maxAgeMs = 8 * 60 * 60 * 1000; // 8-hour session expiry
  const expiresAt = new Date(Date.now() + maxAgeMs);

  await db.insert(sessions).values({
    userId: user.id,
    tokenHash: hashToken(rawToken),
    csrfToken,
    ipAddress: getClientIp(req),
    userAgent: String(req.headers['user-agent'] || 'unknown').slice(0, 200),
    expiresAt,
  });

  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));

  await db.transaction(async (tx) => {
    await appendAuditLog(tx, {
      userId: user.id,
      userRole: user.role,
      action: 'USER_LOGIN_SUCCESS',
      approvalIdentity: user.institutionCode,
      requestId: req.requestId || crypto.randomUUID(),
      ipOrSessionRef: getClientIp(req),
      details: { role: user.role, institutionCode: user.institutionCode },
    });
  });

  setSessionCookie(req, res, rawToken, maxAgeMs);
  return { rawToken, expiresAt };
}

async function verifyEmailOtpForUser(user: typeof users.$inferSelect, submittedCode: string): Promise<boolean> {
  const code = submittedCode.trim();
  if (!/^\d{6}$/.test(code)) return false;

  const now = new Date();
  const [otpRow] = await db
    .select()
    .from(mfaEmailOtps)
    .where(
      and(
        eq(mfaEmailOtps.userId, user.id),
        isNull(mfaEmailOtps.usedAt),
        gt(mfaEmailOtps.expiresAt, now)
      )
    )
    .orderBy(desc(mfaEmailOtps.createdAt))
    .limit(1);

  if (!otpRow || otpRow.attempts >= 5) {
    return false;
  }

  const submittedHash = hashToken(code);
  const matches =
    submittedHash.length === otpRow.codeHash.length &&
    crypto.timingSafeEqual(Buffer.from(submittedHash), Buffer.from(otpRow.codeHash));

  if (!matches) {
    const nextAttempts = otpRow.attempts + 1;
    await db
      .update(mfaEmailOtps)
      .set({
        attempts: nextAttempts,
        ...(nextAttempts >= 5 ? { usedAt: now } : {}),
      })
      .where(eq(mfaEmailOtps.id, otpRow.id));
    return false;
  }

  const claimed = await db
    .update(mfaEmailOtps)
    .set({ usedAt: now })
    .where(and(eq(mfaEmailOtps.id, otpRow.id), isNull(mfaEmailOtps.usedAt)))
    .returning({ id: mfaEmailOtps.id });

  return claimed.length > 0;
}

async function issueEmailOtpChallenge(req: AuthRequest, res: any, user: typeof users.$inferSelect) {
  const isSyntheticDemoEmail =
    process.env.NODE_ENV !== 'production' && user.email.toLowerCase().endsWith('@bms.edu');
  const smtpReady = isEmailConfigured() && !isSyntheticDemoEmail;
  if (!smtpReady && process.env.NODE_ENV === 'production') {
    return res.status(503).json({
      error: 'Email OTP delivery is not configured on the server (set GMAIL_USER and GMAIL_APP_PASSWORD).',
      emailConfigured: false,
    });
  }

  const otp = generateEmailOtpCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000);

  await db.transaction(async (tx) => {
    await tx
      .update(mfaEmailOtps)
      .set({ usedAt: now })
      .where(and(eq(mfaEmailOtps.userId, user.id), isNull(mfaEmailOtps.usedAt)));

    await tx.insert(mfaEmailOtps).values({
      userId: user.id,
      codeHash: hashToken(otp),
      expiresAt,
    });

    await appendAuditLog(tx, {
      userId: user.id,
      userRole: user.role,
      action: 'LOGIN_EMAIL_OTP_ISSUED',
      approvalIdentity: user.institutionCode,
      requestId: req.requestId || crypto.randomUUID(),
      ipOrSessionRef: getClientIp(req),
      details: { delivery: smtpReady ? 'gmail_smtp' : 'dev_preview' },
    });
  });

  const mfaChallengeToken = createMfaChallengeToken(user.id, user.role);
  const maskedEmail = maskEmail(user.email);

  if (isSyntheticDemoEmail) {
    return res.json({
      authenticated: false,
      otpRequired: true,
      mfaStepRequired: true,
      delivery: 'dev_preview',
      maskedEmail,
      mfaChallengeToken,
      expiresInSeconds: 600,
      devPreviewOtp: otp,
      smtpWarning: 'Demo @bms.edu addresses have no external inbox. Use the development preview OTP below, then add your real Gmail account inside the dashboard.',
    });
  }

  if (smtpReady) {
    try {
      await sendMfaOtpEmail({
        to: user.email,
        fullName: user.fullName,
        institutionCode: user.institutionCode,
        role: user.role,
        otp,
        expiresMinutes: 10,
      });
      return res.json({
        authenticated: false,
        otpRequired: true,
        mfaStepRequired: true,
        delivery: 'email',
        maskedEmail,
        mfaChallengeToken,
        expiresInSeconds: 600,
      });
    } catch (mailError: any) {
      const hint = describeSmtpFailure(mailError);
      console.warn('Gmail OTP delivery warning:', hint);
      await recordSecurityEvent({
        eventType: 'EMAIL_OTP_DELIVERY_FAILED',
        severity: 'warning',
        userId: user.id,
        actorIdentifier: user.email,
        ipAddress: getClientIp(req),
        description: `Failed to send Gmail OTP for ${user.institutionCode}: ${mailError?.responseCode || mailError?.code || 'SMTP_ERROR'}`,
      });

      if (process.env.NODE_ENV === 'production') {
        return res.status(502).json({ error: hint });
      }

      return res.json({
        authenticated: false,
        otpRequired: true,
        mfaStepRequired: true,
        delivery: 'dev_preview',
        maskedEmail,
        mfaChallengeToken,
        expiresInSeconds: 600,
        devPreviewOtp: otp,
        smtpWarning: hint,
      });
    }
  }

  return res.json({
    authenticated: false,
    otpRequired: true,
    mfaStepRequired: true,
    delivery: 'dev_preview',
    maskedEmail,
    mfaChallengeToken,
    expiresInSeconds: 600,
    devPreviewOtp: otp,
  });
}

router.post('/login', authLimiter, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid login submission. Check all required fields.',
        issues: parsed.error.issues,
      });
    }

    const { role, institutionCode, email, password, captchaToken, captchaAnswer, mfaCode } = parsed.data;
    const ip = getClientIp(req);

    if (!verifyCaptchaChallenge(captchaToken, captchaAnswer)) {
      await recordSecurityEvent({
        eventType: 'CAPTCHA_VERIFICATION_FAILED',
        severity: 'warning',
        actorIdentifier: `${role}:${email}`,
        ipAddress: ip,
        description: `Invalid or expired CAPTCHA submitted on ${role} login.`,
      });
      return res.status(400).json({ error: 'Verification challenge failed or expired. Please refresh CAPTCHA.' });
    }

    const [user] = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.role, role),
          eq(users.institutionCode, institutionCode),
          eq(users.email, email.toLowerCase())
        )
      )
      .limit(1);

    if (!user) {
      await recordSecurityEvent({
        eventType: 'LOGIN_FAILED_UNKNOWN_USER',
        severity: 'warning',
        actorIdentifier: `${role}:${institutionCode}:${email}`,
        ipAddress: ip,
        description: `Failed ${role} login attempt for ${institutionCode} (${email}).`,
      });
      return res.status(401).json({ error: 'Invalid ID, email, or password for this role portal.' });
    }

    if (!user.isActive) {
      await recordSecurityEvent({
        eventType: 'LOGIN_BLOCKED_INACTIVE_ACCOUNT',
        severity: 'warning',
        userId: user.id,
        actorIdentifier: user.email,
        ipAddress: ip,
        description: `Deactivated account ${user.institutionCode} attempted login.`,
      });
      return res.status(403).json({ error: 'This account is inactive or suspended.' });
    }

    const passwordOk = await verifyPassword(password, user.passwordHash);
    if (!passwordOk) {
      await recordSecurityEvent({
        eventType: 'LOGIN_FAILED_BAD_PASSWORD',
        severity: 'warning',
        userId: user.id,
        actorIdentifier: user.email,
        ipAddress: ip,
        description: `Incorrect password entered for ${user.role} account ${user.institutionCode}.`,
      });
      return res.status(401).json({ error: 'Invalid ID, email, or password for this role portal.' });
    }

    // Email OTP verification for Admin and COE accounts
    const otpRequired = role === 'admin' || role === 'coe' || user.mfaEnabled;
    if (otpRequired) {
      if (!mfaCode) {
        return await issueEmailOtpChallenge(req, res, user);
      }
      const otpOk = await verifyEmailOtpForUser(user, mfaCode);
      if (!otpOk) {
        await recordSecurityEvent({
          eventType: 'EMAIL_OTP_VERIFICATION_FAILED',
          severity: 'critical',
          userId: user.id,
          actorIdentifier: user.email,
          ipAddress: ip,
          description: `Invalid 6-digit Email OTP submitted for ${user.role} (${user.institutionCode}).`,
        });
        return res.status(401).json({ error: 'Invalid or expired 6-digit Email OTP.' });
      }
    }

    const sessionInfo = await createSessionForUser(req, res, user);

    res.json({
      authenticated: true,
      expiresAt: sessionInfo.expiresAt.toISOString(),
      user: {
        id: user.id,
        role: user.role,
        institutionCode: user.institutionCode,
        email: user.email,
        fullName: user.fullName,
        mfaEnabled: user.mfaEnabled,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Authentication service encountered an error.' });
  }
});

// Provisioned-only Google Sign-In via Firebase ID Token (no public self-registration)
router.post('/firebase-login', authLimiter, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const authHeader = req.headers.authorization;
    const idToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const requestedRole = String(req.body?.role || '') as UserRole;
    const mfaCode = req.body?.mfaCode ? String(req.body.mfaCode) : undefined;

    if (!idToken || !['student', 'teacher', 'admin', 'coe'].includes(requestedRole)) {
      return res.status(400).json({ error: 'Firebase ID token and valid role are required.' });
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.email) {
      return res.status(401).json({ error: 'Google account email claim missing.' });
    }

    const [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, decoded.email.toLowerCase()), eq(users.role, requestedRole)))
      .limit(1);

    if (!user) {
      await recordSecurityEvent({
        eventType: 'UNPROVISIONED_GOOGLE_LOGIN_BLOCKED',
        severity: 'warning',
        actorIdentifier: `${requestedRole}:${decoded.email}`,
        ipAddress: getClientIp(req),
        description: `Blocked unprovisioned Google Sign-In for ${decoded.email} on ${requestedRole} portal.`,
      });
      return res.status(403).json({
        error: 'No provisioned institutional account matches this Google email for the selected role. Public self-registration is disabled.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({ error: 'This account is inactive or suspended.' });
    }

    if (requestedRole === 'admin' || requestedRole === 'coe' || user.mfaEnabled) {
      if (!mfaCode) {
        return await issueEmailOtpChallenge(req, res, user);
      }
      const otpOk = await verifyEmailOtpForUser(user, mfaCode);
      if (!otpOk) {
        return res.status(401).json({ error: 'Invalid or expired 6-digit Email OTP.' });
      }
    }

    if (!user.uid) {
      await db.update(users).set({ uid: decoded.uid }).where(eq(users.id, user.id));
    }

    const sessionInfo = await createSessionForUser(req, res, user);
    res.json({
      authenticated: true,
      expiresAt: sessionInfo.expiresAt.toISOString(),
      user: {
        id: user.id,
        role: user.role,
        institutionCode: user.institutionCode,
        email: user.email,
        fullName: user.fullName,
        mfaEnabled: user.mfaEnabled,
      },
    });
  } catch (error) {
    console.error('Firebase login error:', error);
    res.status(401).json({ error: 'Google Sign-In verification failed.' });
  }
});

// Step-2 Email OTP verification
async function handleOtpVerify(req: AuthRequest, res: any) {
  try {
    const schema = z.object({
      mfaChallengeToken: z.string().min(20),
      mfaCode: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit OTP.'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid challenge token and 6-digit OTP are required.' });
    }

    const challenge = verifyMfaChallengeToken(parsed.data.mfaChallengeToken, false);
    if (!challenge) {
      return res.status(401).json({ error: 'OTP session expired. Please sign in again.' });
    }

    const [user] = await db.select().from(users).where(eq(users.id, challenge.userId)).limit(1);
    if (!user || !user.isActive || user.role !== challenge.role) {
      return res.status(401).json({ error: 'Account not found or inactive.' });
    }

    const otpOk = await verifyEmailOtpForUser(user, parsed.data.mfaCode);
    if (!otpOk) {
      await recordSecurityEvent({
        eventType: 'EMAIL_OTP_VERIFICATION_FAILED',
        severity: 'critical',
        userId: user.id,
        actorIdentifier: user.email,
        ipAddress: getClientIp(req),
        description: `Invalid 6-digit Email OTP submitted for ${user.institutionCode}.`,
      });
      return res.status(401).json({ error: 'Invalid or expired 6-digit OTP. Check your Gmail or click Resend.' });
    }

    verifyMfaChallengeToken(parsed.data.mfaChallengeToken, true);
    const sessionInfo = await createSessionForUser(req, res, user);

    res.json({
      authenticated: true,
      expiresAt: sessionInfo.expiresAt.toISOString(),
      user: {
        id: user.id,
        role: user.role,
        institutionCode: user.institutionCode,
        email: user.email,
        fullName: user.fullName,
        mfaEnabled: user.mfaEnabled,
      },
    });
  } catch (error) {
    console.error('OTP verify error:', error);
    res.status(500).json({ error: 'Unable to verify OTP.' });
  }
}

async function handleOtpResend(req: AuthRequest, res: any) {
  try {
    const schema = z.object({ mfaChallengeToken: z.string().min(20) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid OTP challenge token is required.' });
    }

    const challenge = verifyMfaChallengeToken(parsed.data.mfaChallengeToken, false);
    if (!challenge) {
      return res.status(401).json({ error: 'OTP session expired. Please sign in again.' });
    }

    const [latestOtp] = await db
      .select()
      .from(mfaEmailOtps)
      .where(eq(mfaEmailOtps.userId, challenge.userId))
      .orderBy(desc(mfaEmailOtps.createdAt))
      .limit(1);

    if (latestOtp && Date.now() - new Date(latestOtp.createdAt).getTime() < 25_000) {
      return res.status(429).json({ error: 'Please wait 25 seconds before requesting another OTP.' });
    }

    const [user] = await db.select().from(users).where(eq(users.id, challenge.userId)).limit(1);
    if (!user || !user.isActive || user.role !== challenge.role) {
      return res.status(401).json({ error: 'Account not found or inactive.' });
    }

    verifyMfaChallengeToken(parsed.data.mfaChallengeToken, true);
    return await issueEmailOtpChallenge(req, res, user);
  } catch (error) {
    console.error('OTP resend error:', error);
    res.status(500).json({ error: 'Unable to resend OTP.' });
  }
}

router.post('/otp/verify', authLimiter, handleOtpVerify);
router.post('/otp/resend', authLimiter, handleOtpResend);
router.post('/mfa/verify', authLimiter, handleOtpVerify);
router.post('/mfa/resend', authLimiter, handleOtpResend);

router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    let profileDetails: Record<string, unknown> = {};

    if (authUser.role === 'student') {
      const [stu] = await db.select().from(students).where(eq(students.userId, authUser.id)).limit(1);
      profileDetails = stu ? { ...stu } : {};
    } else if (authUser.role === 'teacher') {
      const [tea] = await db.select().from(teachers).where(eq(teachers.userId, authUser.id)).limit(1);
      profileDetails = tea ? { ...tea } : {};
    } else if (authUser.role === 'admin') {
      const [adm] = await db.select().from(administrators).where(eq(administrators.userId, authUser.id)).limit(1);
      profileDetails = adm ? { ...adm } : {};
    } else if (authUser.role === 'coe') {
      const [coe] = await db
        .select()
        .from(controllersOfExaminations)
        .where(eq(controllersOfExaminations.userId, authUser.id))
        .limit(1);
      profileDetails = coe ? { ...coe } : {};
    }

    res.json({
      user: {
        id: authUser.id,
        role: authUser.role,
        institutionCode: authUser.institutionCode,
        email: authUser.email,
        fullName: authUser.fullName,
        phone: authUser.phone,
        mfaEnabled: authUser.mfaEnabled,
        permissions: authUser.permissions,
        canPublishResults: authUser.canPublishResults ?? false,
      },
      profile: profileDetails,
    });
  } catch (error) {
    console.error('Me endpoint error:', error);
    res.status(500).json({ error: 'Unable to fetch user session.' });
  }
});

router.post('/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, authUser.sessionId));
    await db.transaction(async (tx) => {
      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: authUser.role,
        action: 'USER_LOGOUT',
        approvalIdentity: authUser.institutionCode,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });
    });
    clearSessionCookie(req, res);
    res.json({ loggedOut: true });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Logout failed.' });
  }
});

const forgotSchema = z.object({
  email: z.string().trim().email(),
  institutionCode: z.string().trim().min(2),
  captchaToken: z.string().min(10),
  captchaAnswer: z.string().trim().min(1),
});

router.post('/forgot-password', authLimiter, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid email, ID, and CAPTCHA answer are required.' });
    }
    const { email, institutionCode, captchaToken, captchaAnswer } = parsed.data;
    if (!verifyCaptchaChallenge(captchaToken, captchaAnswer)) {
      return res.status(400).json({ error: 'CAPTCHA verification failed or expired.' });
    }

    const [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, email.toLowerCase()), eq(users.institutionCode, institutionCode)))
      .limit(1);

    let devPreviewResetToken: string | undefined;
    if (user && user.isActive) {
      const rawResetToken = generateRandomToken(24);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15-minute TTL
      await db.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash: hashToken(rawResetToken),
        expiresAt,
      });

      await db.transaction(async (tx) => {
        await appendAuditLog(tx, {
          userId: user.id,
          userRole: user.role,
          action: 'PASSWORD_RESET_REQUESTED',
          approvalIdentity: user.institutionCode,
          requestId: req.requestId || crypto.randomUUID(),
          ipOrSessionRef: getClientIp(req),
        });
      });

      if (process.env.NODE_ENV !== 'production') {
        devPreviewResetToken = rawResetToken;
      }
    }

    res.json({
      message:
        'If an active account matches the provided credentials, a single-use 15-minute password reset token has been issued.',
      ...(devPreviewResetToken ? { devPreviewResetToken } : {}),
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ error: 'Unable to process password reset request.' });
  }
});

const resetSchema = z.object({
  token: z.string().trim().min(16),
  newPassword: z.string().min(8).max(128),
  captchaToken: z.string().min(10),
  captchaAnswer: z.string().trim().min(1),
});

router.post('/reset-password', authLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid reset token, strong new password (8+ chars), and CAPTCHA are required.' });
    }
    const { token, newPassword, captchaToken, captchaAnswer } = parsed.data;
    if (!verifyCaptchaChallenge(captchaToken, captchaAnswer)) {
      return res.status(400).json({ error: 'CAPTCHA verification failed or expired.' });
    }

    const tokenHash = hashToken(token);
    const now = new Date();
    const [resetRow] = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, now)
        )
      )
      .limit(1);

    if (!resetRow) {
      return res.status(400).json({ error: 'Invalid, expired, or already-used password reset token.' });
    }

    const newHash = await hashPassword(newPassword);

    await db.transaction(async (tx) => {
      await tx.update(passwordResetTokens).set({ usedAt: now }).where(eq(passwordResetTokens.id, resetRow.id));
      await tx.update(users).set({ passwordHash: newHash, updatedAt: now }).where(eq(users.id, resetRow.userId));
      await tx.update(sessions).set({ revokedAt: now }).where(eq(sessions.userId, resetRow.userId));

      const [u] = await tx.select().from(users).where(eq(users.id, resetRow.userId)).limit(1);
      await appendAuditLog(tx, {
        userId: resetRow.userId,
        userRole: u?.role || 'unknown',
        action: 'PASSWORD_RESET_COMPLETED',
        approvalIdentity: u?.institutionCode || resetRow.userId,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });
    });

    res.json({ success: true, message: 'Password updated successfully. All prior sessions have been invalidated.' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ error: 'Password reset failed.' });
  }
});

// Development-only demo credentials helper (never active in production)
router.get('/dev-demo-info', async (_req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({ error: 'Not found' });
  }
  await ensureSeeded();
  res.json({
    environment: 'development-only',
    notice: 'Development-only demonstration credentials. Disable or remove before production deployment.',
    accounts: [
      {
        role: 'student',
        institutionCode: '1BM23CS001',
        email: 'aarav.patel@bms.edu',
        password: 'Student@Bms2026!',
        mfaRequired: false,
      },
      {
        role: 'teacher',
        institutionCode: 'FAC101',
        email: 'ananya.sharma@bms.edu',
        password: 'Teacher@Bms2026!',
        mfaRequired: false,
      },
      {
        role: 'admin',
        institutionCode: 'ADM001',
        email: 'admin@bms.edu',
        password: 'Admin@Bms2026!',
        otpRequired: true,
      },
      {
        role: 'coe',
        institutionCode: 'COE001',
        email: 'coe@bms.edu',
        password: 'Coe@Bms2026!',
        otpRequired: true,
      },
    ],
  });
});

export default router;
