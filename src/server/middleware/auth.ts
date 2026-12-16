import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { administrators, controllersOfExaminations, sessions, students, teachers, users } from '../../db/schema.ts';
import { hashToken } from '../services/cryptoService.ts';
import { recordSecurityEvent } from '../services/auditService.ts';

export type UserRole = 'student' | 'teacher' | 'admin' | 'coe';

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  institutionCode: string;
  email: string;
  fullName: string;
  phone: string | null;
  mfaEnabled: boolean;
  permissions: Record<string, boolean>;
  studentId?: string;
  teacherId?: string;
  adminId?: string;
  canPublishResults?: boolean;
  coeId?: string;
  sessionId: string;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
  requestId?: string;
}

export const SESSION_COOKIE_NAME = 'bms_session';

export function attachRequestContext(req: AuthRequest, _res: Response, next: NextFunction) {
  req.requestId = crypto.randomUUID();
  next();
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function isHttpsRequest(req: Request): boolean {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

export function setSessionCookie(req: Request, res: Response, rawToken: string, maxAgeMs: number) {
  const https = isHttpsRequest(req);
  if (https) {
    res.cookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
      maxAge: maxAgeMs,
    });
  } else {
    res.cookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: maxAgeMs,
    });
  }
}

export function clearSessionCookie(req: Request, res: Response) {
  const https = isHttpsRequest(req);
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: https,
    sameSite: https ? 'none' : 'lax',
    path: '/',
  });
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    let rawToken: string | undefined = req.cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken) {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        rawToken = authHeader.slice(7).trim();
      }
    }

    if (!rawToken) {
      return res.status(401).json({ error: 'Authentication required. Please log in.' });
    }

    const tokenHash = hashToken(rawToken);
    const now = new Date();
    const rows = await db
      .select({
        session: sessions,
        user: users,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now)
        )
      )
      .limit(1);

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
    }

    const { session, user } = rows[0];
    if (!user.isActive) {
      await recordSecurityEvent({
        eventType: 'DEACTIVATED_ACCOUNT_ACCESS_ATTEMPT',
        severity: 'warning',
        userId: user.id,
        actorIdentifier: user.email,
        ipAddress: getClientIp(req),
        description: `Deactivated account ${user.institutionCode} attempted API access.`,
      });
      return res.status(403).json({ error: 'Account has been deactivated. Contact examination office.' });
    }

    // CSRF protection for cookie-authenticated mutations
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.cookies?.[SESSION_COOKIE_NAME]) {
      const requestedWith = req.headers['x-requested-with'];
      const origin = req.headers.origin;
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      let originAllowed = false;
      if (origin && host) {
        try {
          const parsedOrigin = new URL(origin);
          originAllowed = parsedOrigin.host === String(host);
        } catch {
          originAllowed = false;
        }
      }
      if (requestedWith !== 'BMS-Client' && !originAllowed) {
        await recordSecurityEvent({
          eventType: 'CSRF_VALIDATION_FAILED',
          severity: 'critical',
          userId: user.id,
          actorIdentifier: user.email,
          ipAddress: getClientIp(req),
          description: `Blocked mutation ${req.method} ${req.path} due to missing CSRF header or mismatched Origin.`,
        });
        return res.status(403).json({ error: 'Forbidden: CSRF protection validation failed.' });
      }
    }

    const authUser: AuthenticatedUser = {
      id: user.id,
      role: user.role as UserRole,
      institutionCode: user.institutionCode,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      mfaEnabled: user.mfaEnabled,
      permissions: user.permissions ?? {},
      sessionId: session.id,
    };

    if (user.role === 'student') {
      const [stu] = await db.select().from(students).where(eq(students.userId, user.id)).limit(1);
      if (stu) authUser.studentId = stu.id;
    } else if (user.role === 'teacher') {
      const [tea] = await db.select().from(teachers).where(eq(teachers.userId, user.id)).limit(1);
      if (tea) authUser.teacherId = tea.id;
    } else if (user.role === 'admin') {
      const [adm] = await db.select().from(administrators).where(eq(administrators.userId, user.id)).limit(1);
      if (adm) {
        authUser.adminId = adm.id;
        authUser.canPublishResults = adm.canPublishResults;
      }
    } else if (user.role === 'coe') {
      const [coe] = await db
        .select()
        .from(controllersOfExaminations)
        .where(eq(controllersOfExaminations.userId, user.id))
        .limit(1);
      if (coe) authUser.coeId = coe.id;
    }

    req.authUser = authUser;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    return res.status(500).json({ error: 'Authentication verification failed.' });
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      await recordSecurityEvent({
        eventType: 'UNAUTHORIZED_ROLE_ACCESS',
        severity: 'warning',
        userId: req.authUser.id,
        actorIdentifier: `${req.authUser.role}:${req.authUser.institutionCode}`,
        ipAddress: getClientIp(req),
        description: `User ${req.authUser.institutionCode} (${req.authUser.role}) attempted unauthorized access to ${req.method} ${req.originalUrl}.`,
      });
      return res.status(403).json({
        error: `Forbidden: This operation requires one of [${allowedRoles.join(', ')}] role permissions.`,
      });
    }
    next();
  };
}
