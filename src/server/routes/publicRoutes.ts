import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  academicYears,
  departments,
  digitalSignatures,
  institutions,
  programs,
  resultPublications,
  semesters,
  students,
  users,
} from '../../db/schema.ts';
import { SESSION_COOKIE_NAME } from '../middleware/auth.ts';
import { canonicalize, hashToken, sha256Hex, verifyPayloadSignature } from '../services/cryptoService.ts';
import { createCaptchaChallenge } from '../services/cryptoService.ts';
import { ensureSeeded } from '../services/seedService.ts';
import { sessions } from '../../db/schema.ts';
import { and, gt, isNull } from 'drizzle-orm';

const router = Router();

router.get('/institution', async (_req, res) => {
  try {
    await ensureSeeded();
    const [inst] = await db.select().from(institutions).limit(1);
    res.json({ institution: inst || null });
  } catch (error) {
    console.error('Error loading institution:', error);
    res.status(500).json({ error: 'Unable to load institution configuration.' });
  }
});

router.get('/captcha', (_req, res) => {
  const challenge = createCaptchaChallenge();
  res.json({
    token: challenge.token,
    svg: challenge.svg,
  });
});

// QR verification endpoint: protects private student PII unless appropriately authenticated
router.get('/verify/:marksheetCode', async (req, res) => {
  try {
    await ensureSeeded();
    const code = String(req.params.marksheetCode || '').trim();
    if (!code) {
      return res.status(400).json({ error: 'Marksheet code is required.' });
    }

    const [pub] = await db
      .select()
      .from(resultPublications)
      .where(eq(resultPublications.marksheetCode, code))
      .limit(1);

    if (!pub) {
      return res.status(404).json({
        authentic: false,
        found: false,
        error: 'No official marksheet found with this verification code.',
      });
    }

    const [inst] = await db.select().from(institutions).limit(1);

    let signatureValid = false;
    let signatureMeta: { algorithm: string; keyId: string; signedAt: Date } | null = null;
    if (pub.signatureId) {
      const [sig] = await db
        .select()
        .from(digitalSignatures)
        .where(eq(digitalSignatures.id, pub.signatureId))
        .limit(1);
      if (sig) {
        const recomputedHash = sha256Hex(canonicalize(pub.consolidatedSnapshot));
        const hashMatches = recomputedHash === pub.snapshotHash && sig.payloadHash === pub.snapshotHash;
        signatureValid =
          hashMatches && verifyPayloadSignature(sig.payloadHash, sig.signatureBase64, sig.publicKeyPem);
        signatureMeta = {
          algorithm: sig.algorithm,
          keyId: sig.keyId,
          signedAt: sig.signedAt,
        };
      }
    }

    let supersededByCode: string | null = null;
    if (pub.supersededById) {
      const [newer] = await db
        .select({ marksheetCode: resultPublications.marksheetCode })
        .from(resultPublications)
        .where(eq(resultPublications.id, pub.supersededById))
        .limit(1);
      if (newer) supersededByCode = newer.marksheetCode;
    }

    const isSuperseded = pub.overallResultStatus === 'superseded' || Boolean(pub.supersededById);

    // Check optional authentication to decide whether sensitive student details may be included
    let authorizedForDetails = false;
    const rawToken: string | undefined =
      req.cookies?.[SESSION_COOKIE_NAME] ||
      (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : undefined);

    if (rawToken) {
      const tokenHash = hashToken(rawToken);
      const authRows = await db
        .select({ user: users })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(
          and(
            eq(sessions.tokenHash, tokenHash),
            isNull(sessions.revokedAt),
            gt(sessions.expiresAt, new Date())
          )
        )
        .limit(1);

      if (authRows.length > 0 && authRows[0].user.isActive) {
        const u = authRows[0].user;
        if (u.role === 'coe' || u.role === 'admin') {
          authorizedForDetails = true;
        } else if (u.role === 'student') {
          const [stu] = await db.select().from(students).where(eq(students.userId, u.id)).limit(1);
          if (stu && stu.id === pub.studentId) {
            authorizedForDetails = true;
          }
        }
      }
    }

    let privateDetails: Record<string, unknown> | null = null;
    if (authorizedForDetails) {
      const [stuRow] = await db
        .select({
          usn: students.usn,
          fullName: users.fullName,
          departmentName: departments.name,
          programName: programs.name,
          academicYear: academicYears.label,
          semester: semesters.label,
        })
        .from(students)
        .innerJoin(users, eq(students.userId, users.id))
        .innerJoin(departments, eq(students.departmentId, departments.id))
        .innerJoin(programs, eq(students.programId, programs.id))
        .innerJoin(academicYears, eq(academicYears.id, pub.academicYearId))
        .innerJoin(semesters, eq(semesters.id, pub.semesterId))
        .where(eq(students.id, pub.studentId))
        .limit(1);

      if (stuRow) {
        privateDetails = {
          ...stuRow,
          totalMarksObtained: pub.totalMarksObtained,
          totalMaxMarks: pub.totalMaxMarks,
          percentage: pub.percentage,
          sgpa: pub.sgpa,
          cgpa: pub.cgpa,
          subjects: (pub.consolidatedSnapshot as any)?.subjects || [],
        };
      }
    }

    res.json({
      found: true,
      authentic: signatureValid,
      matchesOfficialSignedRecord: signatureValid,
      marksheetCode: pub.marksheetCode,
      version: pub.version,
      publicationStatus: pub.overallResultStatus,
      isSuperseded,
      supersededByCode,
      publishedAt: pub.publishedAt,
      snapshotHashPrefix: `${pub.snapshotHash.slice(0, 16)}...${pub.snapshotHash.slice(-8)}`,
      signature: signatureMeta,
      institutionName: inst?.name || 'BMS College of Engineering',
      requiresAuthForStudentDetails: !authorizedForDetails,
      privateDetails,
    });
  } catch (error) {
    console.error('QR verification error:', error);
    res.status(500).json({ error: 'Unable to verify marksheet authenticity.' });
  }
});

export default router;
