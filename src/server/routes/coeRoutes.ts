import crypto from 'crypto';
import { Router } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  academicYears,
  administrators,
  auditChainCheckpoints,
  auditLogs,
  coeApprovals,
  controllersOfExaminations,
  correctionPolicies,
  departments,
  digitalSignatures,
  examinationComponents,
  examinationCycles,
  examinations,
  gradingRules,
  institutions,
  marks,
  marksVersions,
  programs,
  resultPublications,
  sections,
  securityEvents,
  semesters,
  studentCorrectionRequests,
  students,
  subjects,
  teacherCorrectionRecommendations,
  teachers,
  users,
} from '../../db/schema.ts';
import { type AuthRequest, getClientIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { appendAuditLog, createSignedCheckpoint, verifyFullIntegrity } from '../services/auditService.ts';
import {
  canonicalize,
  computeMarksIntegrityHash,
  hashPassword,
  sha256Hex,
  signPayloadHash,
  verifyPassword,
} from '../services/cryptoService.ts';
import { notifyRole, notifyUser } from '../services/notificationService.ts';
import { provisionSubjectExamsInCycle } from '../services/examProvisionService.ts';

const router = Router();
router.use(requireAuth, requireRole('coe'));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
router.param('id', (_req, res, next, val) => {
  if (!UUID_RE.test(String(val))) return res.status(400).json({ error: 'Invalid resource UUID identifier.' });
  next();
});
router.param('userId', (_req, res, next, val) => {
  if (!UUID_RE.test(String(val))) return res.status(400).json({ error: 'Invalid user UUID identifier.' });
  next();
});

function computeGrade(
  pct: number,
  scale: Array<{ minPercent: number; maxPercent: number; grade: string; gradePoint: number }>
) {
  for (const band of scale) {
    if (pct >= band.minPercent && pct <= band.maxPercent) {
      return { grade: band.grade, gradePoint: band.gradePoint };
    }
  }
  return { grade: pct >= 40 ? 'P' : 'F', gradePoint: pct >= 40 ? 4 : 0 };
}

router.get('/overview', async (_req: AuthRequest, res) => {
  try {
    const [
      allStudents,
      allTeachers,
      allAdmins,
      allDepts,
      allPrograms,
      allSubjects,
      allExams,
      allMarks,
      allRecs,
      allCycles,
      allPubs,
      allSecEvents,
      integrityReport,
      allUsers,
    ] = await Promise.all([
      db.select().from(students),
      db.select().from(teachers),
      db.select().from(administrators),
      db.select().from(departments),
      db.select().from(programs),
      db.select().from(subjects),
      db.select().from(examinations),
      db.select().from(marks),
      db.select().from(teacherCorrectionRecommendations),
      db.select().from(examinationCycles),
      db.select().from(resultPublications),
      db.select().from(securityEvents),
      verifyFullIntegrity(),
      db.select().from(users),
    ]);

    const userMap = new Map(allUsers.map((u) => [u.id, u]));

    const pendingCorrections = allRecs.filter((r) =>
      ['pending_admin', 'returned_for_info', 'escalated_to_coe'].includes(r.status)
    ).length;
    const pendingPostPub = allRecs.filter((r) => r.isPostPublication && r.status === 'escalated_to_coe').length;
    const approvedCorrections = allRecs.filter((r) => ['approved', 'coe_approved'].includes(r.status)).length;
    const rejectedCorrections = allRecs.filter((r) => ['rejected', 'coe_rejected'].includes(r.status)).length;

    // Department-wise marks submission chart
    const deptSubmissionChart = allDepts.map((d) => {
      const deptSubIds = new Set(allSubjects.filter((s) => s.departmentId === d.id).map((s) => s.id));
      const deptMarks = allMarks.filter((m) => deptSubIds.has(m.subjectId));
      return {
        department: d.code,
        finalized: deptMarks.filter((m) => ['finalized', 'corrected', 'published'].includes(m.approvalState)).length,
        draft: deptMarks.filter((m) => m.approvalState === 'draft').length,
      };
    });

    // Subject-wise average performance chart
    const subjectPerfChart = allSubjects.map((sub) => {
      const subMarks = allMarks.filter((m) => m.subjectId === sub.id && m.maxMarks > 0);
      const avgPct =
        subMarks.length > 0
          ? subMarks.reduce((acc, m) => acc + (m.marksObtained / m.maxMarks) * 100, 0) / subMarks.length
          : 0;
      return {
        subject: sub.code,
        avgPercent: Number(avgPct.toFixed(1)),
        entries: subMarks.length,
      };
    });

    // Teacher-wise submission progress chart
    const teacherProgressChart = allTeachers.map((t) => {
      const tUser = userMap.get(t.userId);
      const tMarks = allMarks.filter((m) => m.enteredByUserId === t.userId);
      return {
        teacher: t.teacherCode,
        name: tUser?.fullName || t.teacherCode,
        finalized: tMarks.filter((m) => ['finalized', 'corrected', 'published'].includes(m.approvalState)).length,
        draft: tMarks.filter((m) => m.approvalState === 'draft').length,
      };
    });

    // Semester-wise results chart
    const allSems = await db.select().from(semesters).orderBy(asc(semesters.number));
    const semesterResultsChart = allSems.map((sem) => {
      const semPubs = allPubs.filter(
        (p) => p.semesterId === sem.id && p.overallResultStatus === 'official_published'
      );
      const avgSgpa =
        semPubs.length > 0 ? semPubs.reduce((acc, p) => acc + p.sgpa, 0) / semPubs.length : 0;
      return {
        semester: sem.label,
        publishedCount: semPubs.length,
        avgSgpa: Number(avgSgpa.toFixed(2)),
      };
    });

    res.json({
      metrics: {
        totalStudents: allStudents.length,
        totalTeachers: allTeachers.length,
        totalAdministrators: allAdmins.length,
        totalDepartments: allDepts.length,
        totalCourses: allPrograms.length,
        totalSubjects: allSubjects.length,
        totalExaminations: allExams.length,
        totalMarksEntries: allMarks.length,
        pendingCorrectionRequests: pendingCorrections,
        pendingPostPublicationCorrections: pendingPostPub,
        approvedCorrections,
        rejectedCorrections,
        incompleteMarksSubmissions: allMarks.filter((m) => m.approvalState === 'draft').length,
        completedExaminations: allCycles.filter((c) => c.status === 'published' || c.status === 'archived').length,
        pendingSemesterFinalizations: allCycles.filter((c) => c.status === 'open' || c.status === 'consolidated')
          .length,
        publishedSemesterResults: allPubs.filter((p) => p.overallResultStatus === 'official_published').length,
        securityAlerts: allSecEvents.filter((e) => !e.isResolved).length,
        auditIntegrityStatus: integrityReport.overallStatus,
      },
      charts: {
        deptSubmissionChart,
        subjectPerfChart,
        teacherProgressChart,
        semesterResultsChart,
        correctionStats: [
          { status: 'Pending', count: pendingCorrections },
          { status: 'Post-Pub', count: pendingPostPub },
          { status: 'Approved', count: approvedCorrections },
          { status: 'Rejected', count: rejectedCorrections },
        ],
      },
      integrityReport,
    });
  } catch (error) {
    console.error('COE overview error:', error);
    res.status(500).json({ error: 'Unable to load COE dashboard.' });
  }
});

// Self-service COE Account Credentials & Multi-COE Management
router.get('/coe-accounts', async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        coe: controllersOfExaminations,
        user: users,
      })
      .from(controllersOfExaminations)
      .innerJoin(users, eq(controllersOfExaminations.userId, users.id))
      .orderBy(asc(controllersOfExaminations.appointedAt));

    res.json({
      coeAccounts: rows.map((r) => ({
        coeId: r.coe.id,
        userId: r.user.id,
        coeCode: r.coe.coeCode,
        officeTitle: r.coe.officeTitle,
        fullName: r.user.fullName,
        email: r.user.email,
        isActive: r.user.isActive,
        lastLoginAt: r.user.lastLoginAt,
        appointedAt: r.coe.appointedAt,
      })),
    });
  } catch (error) {
    console.error('List COE accounts error:', error);
    res.status(500).json({ error: 'Unable to list COE accounts.' });
  }
});

router.patch('/account', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      fullName: z.string().trim().min(2).max(120),
      coeCode: z.string().trim().min(3).max(40),
      email: z.string().trim().email(),
      currentPassword: z.string().min(6).max(128),
      newPassword: z.string().min(8).max(128).optional().or(z.literal('')),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid name, COE ID, email, and current password are required (new password min 8 chars if provided).' });
    }

    const authUser = req.authUser!;
    const [currentUser] = await db.select().from(users).where(eq(users.id, authUser.id)).limit(1);
    if (!currentUser) {
      return res.status(404).json({ error: 'COE account not found.' });
    }

    const pwdMatches = await verifyPassword(parsed.data.currentPassword, currentUser.passwordHash);
    if (!pwdMatches) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const emailChanged = normalizedEmail !== currentUser.email.toLowerCase();
    const newPasswordHash =
      parsed.data.newPassword && parsed.data.newPassword.length >= 8
        ? await hashPassword(parsed.data.newPassword)
        : undefined;

    const updated = await db.transaction(async (tx) => {
      const [uRow] = await tx
        .update(users)
        .set({
          fullName: parsed.data.fullName,
          institutionCode: parsed.data.coeCode,
          email: normalizedEmail,
          ...(emailChanged ? { uid: null } : {}),
          ...(newPasswordHash ? { passwordHash: newPasswordHash } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, currentUser.id))
        .returning();

      await tx
        .update(controllersOfExaminations)
        .set({ coeCode: parsed.data.coeCode })
        .where(eq(controllersOfExaminations.userId, currentUser.id));

      await appendAuditLog(tx, {
        userId: currentUser.id,
        userRole: 'coe',
        action: 'COE_UPDATED_OWN_CREDENTIALS',
        approvalIdentity: parsed.data.coeCode,
        reason: `Updated COE login credentials for ${parsed.data.coeCode} (${normalizedEmail})`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: {
          previousCode: currentUser.institutionCode,
          newCode: parsed.data.coeCode,
          emailChanged,
          passwordChanged: Boolean(newPasswordHash),
        },
      });

      return uRow;
    });

    res.json({
      user: {
        id: updated.id,
        role: updated.role,
        institutionCode: updated.institutionCode,
        email: updated.email,
        fullName: updated.fullName,
      },
    });
  } catch (error: any) {
    const pgErr = error?.cause ?? error;
    if (pgErr?.code === '23505') {
      const constraint = String(pgErr?.constraint || '');
      if (constraint.includes('institution_code') || constraint.includes('coe_code')) {
        return res.status(409).json({ error: 'COE ID already exists. Please choose a unique COE ID.' });
      }
      if (constraint.includes('email')) {
        return res.status(409).json({ error: 'Email is already registered to another account.' });
      }
      return res.status(409).json({ error: 'COE ID or email is already in use.' });
    }
    console.error('COE self-update credentials error:', error);
    res.status(500).json({ error: 'Unable to update COE credentials.' });
  }
});

router.post('/coe-accounts', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      fullName: z.string().trim().min(2).max(120),
      coeCode: z.string().trim().min(3).max(40),
      email: z.string().trim().email(),
      password: z.string().min(8).max(128),
      officeTitle: z.string().trim().min(2).max(120).default('Controller of Examinations'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid full name, COE ID, email, and 8+ character password are required.' });
    }

    const pwdHash = await hashPassword(parsed.data.password);
    const normalizedEmail = parsed.data.email.toLowerCase();

    const created = await db.transaction(async (tx) => {
      const [userRow] = await tx
        .insert(users)
        .values({
          role: 'coe',
          institutionCode: parsed.data.coeCode,
          email: normalizedEmail,
          fullName: parsed.data.fullName,
          passwordHash: pwdHash,
          mfaEnabled: true,
          mfaSecret: null,
          isActive: true,
          permissions: { fullGovernance: true },
        })
        .returning();

      const [coeRow] = await tx
        .insert(controllersOfExaminations)
        .values({
          userId: userRow.id,
          coeCode: parsed.data.coeCode,
          officeTitle: parsed.data.officeTitle,
        })
        .returning();

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'coe',
        action: 'COE_CREATED_COE_ACCOUNT',
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Provisioned COE account ${parsed.data.coeCode} (${normalizedEmail})`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: { targetCoeUserId: userRow.id, targetCoeCode: parsed.data.coeCode },
      });

      return { user: userRow, coe: coeRow };
    });

    res.status(201).json({
      coeAccount: {
        coeId: created.coe.id,
        userId: created.user.id,
        coeCode: created.coe.coeCode,
        officeTitle: created.coe.officeTitle,
        fullName: created.user.fullName,
        email: created.user.email,
      },
    });
  } catch (error: any) {
    const pgErr = error?.cause ?? error;
    if (pgErr?.code === '23505') {
      const constraint = String(pgErr?.constraint || '');
      if (constraint.includes('institution_code') || constraint.includes('coe_code')) {
        return res.status(409).json({ error: 'COE ID already exists. Please choose a unique COE ID.' });
      }
      if (constraint.includes('email')) {
        return res.status(409).json({ error: 'Email is already registered to an existing account.' });
      }
      return res.status(409).json({ error: 'COE ID or email already exists.' });
    }
    console.error('COE create COE account error:', error);
    res.status(500).json({ error: 'Unable to create COE account.' });
  }
});

// Administrator Account Management (Section 10.4)
router.get('/administrators', async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        admin: administrators,
        user: users,
      })
      .from(administrators)
      .innerJoin(users, eq(administrators.userId, users.id))
      .orderBy(desc(administrators.createdAt));

    res.json({
      administrators: rows.map((r) => ({
        adminId: r.admin.id,
        userId: r.user.id,
        adminCode: r.admin.adminCode,
        fullName: r.user.fullName,
        email: r.user.email,
        phone: r.user.phone,
        departmentScope: r.admin.departmentScope,
        canPublishResults: r.admin.canPublishResults,
        isActive: r.user.isActive,
        mfaEnabled: r.user.mfaEnabled,
        permissions: r.user.permissions,
        lastLoginAt: r.user.lastLoginAt,
        createdAt: r.admin.createdAt,
      })),
    });
  } catch (error) {
    res.status(500).json({ error: 'Unable to list administrator accounts.' });
  }
});

router.post('/administrators', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      fullName: z.string().trim().min(2).max(120),
      adminCode: z.string().trim().min(3).max(40),
      email: z.string().trim().email(),
      phone: z.string().trim().max(30).optional(),
      password: z.string().min(8).max(128),
      departmentScope: z.string().trim().min(2).max(120).default('All Departments'),
      canPublishResults: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid administrator account details.' });

    const pwdHash = await hashPassword(parsed.data.password);

    const created = await db.transaction(async (tx) => {
      const [userRow] = await tx
        .insert(users)
        .values({
          role: 'admin',
          institutionCode: parsed.data.adminCode,
          email: parsed.data.email.toLowerCase(),
          fullName: parsed.data.fullName,
          phone: parsed.data.phone ?? null,
          passwordHash: pwdHash,
          mfaEnabled: true,
          mfaSecret: null,
          isActive: true,
          permissions: {
            manageAccounts: true,
            manageAcademics: true,
            verifyRoutineCorrections: true,
            generateReports: true,
          },
        })
        .returning();

      const [adminRow] = await tx
        .insert(administrators)
        .values({
          userId: userRow.id,
          adminCode: parsed.data.adminCode,
          departmentScope: parsed.data.departmentScope,
          canPublishResults: parsed.data.canPublishResults,
          createdByCoeUserId: req.authUser!.id,
        })
        .returning();

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'coe',
        action: 'COE_CREATED_ADMINISTRATOR',
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Provisioned administrator ${parsed.data.adminCode}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: { targetAdminId: adminRow.id, canPublishResults: parsed.data.canPublishResults },
      });

      return { user: userRow, admin: adminRow };
    });

    res.status(201).json({
      administrator: {
        adminId: created.admin.id,
        userId: created.user.id,
        adminCode: created.admin.adminCode,
        fullName: created.user.fullName,
        email: created.user.email,
      },
    });
  } catch (error: any) {
    const pgErr = error?.cause ?? error;
    if (pgErr?.code === '23505') {
      const constraint = String(pgErr?.constraint || '');
      if (constraint.includes('institution_code')) {
        return res.status(409).json({ error: 'Admin ID already exists. Please choose a unique Admin ID.' });
      }
      if (constraint.includes('email')) {
        return res.status(409).json({ error: 'Official email is already registered to an existing account.' });
      }
      return res.status(409).json({ error: 'Admin ID or email already exists.' });
    }
    console.error('COE create admin error:', error);
    res.status(500).json({ error: 'Unable to create administrator account.' });
  }
});

router.patch('/administrators/:userId', async (req: AuthRequest, res) => {
  try {
    const targetUserId = String(req.params.userId);
    const schema = z.object({
      isActive: z.boolean().optional(),
      canPublishResults: z.boolean().optional(),
      permissions: z.record(z.string(), z.boolean()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid administrator update payload.' });

    const updated = await db.transaction(async (tx) => {
      if (parsed.data.isActive !== undefined || parsed.data.permissions !== undefined) {
        await tx
          .update(users)
          .set({
            ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
            ...(parsed.data.permissions !== undefined ? { permissions: parsed.data.permissions } : {}),
            updatedAt: new Date(),
          })
          .where(eq(users.id, targetUserId));
      }

      if (parsed.data.canPublishResults !== undefined) {
        await tx
          .update(administrators)
          .set({ canPublishResults: parsed.data.canPublishResults })
          .where(eq(administrators.userId, targetUserId));
      }

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'coe',
        action: 'COE_UPDATED_ADMINISTRATOR_PERMISSIONS',
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Updated administrator account ${targetUserId}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: parsed.data,
      });

      const [u] = await tx.select().from(users).where(eq(users.id, targetUserId)).limit(1);
      return u;
    });

    res.json({ administrator: updated });
  } catch (error) {
    res.status(500).json({ error: 'Unable to update administrator account.' });
  }
});

// Examination Cycles, Deadlines, Locks & Grading Rules
router.get('/examination-cycles', async (_req: AuthRequest, res) => {
  try {
    const [cycles, years, sems, rules, exams, comps, subs] = await Promise.all([
      db.select().from(examinationCycles).orderBy(desc(examinationCycles.createdAt)),
      db.select().from(academicYears).orderBy(asc(academicYears.label)),
      db.select().from(semesters).orderBy(asc(semesters.number)),
      db.select().from(gradingRules).orderBy(desc(gradingRules.createdAt)),
      db.select().from(examinations),
      db.select().from(examinationComponents),
      db.select().from(subjects),
    ]);

    const yearMap = new Map(years.map((y) => [y.id, y.label]));
    const semMap = new Map(sems.map((s) => [s.id, s.label]));

    res.json({
      cycles: cycles.map((c) => ({
        ...c,
        academicYearLabel: yearMap.get(c.academicYearId) || '',
        semesterLabel: semMap.get(c.semesterId) || '',
        examsCount: exams.filter((e) => e.examinationCycleId === c.id).length,
      })),
      academicYears: years,
      semesters: sems,
      gradingRules: rules,
      subjects: subs,
      componentsCount: comps.length,
    });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load examination cycles.' });
  }
});

router.post('/examination-cycles', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      name: z.string().trim().min(3).max(120),
      academicYearId: z.string().uuid(),
      semesterId: z.string().uuid(),
      cycleType: z.enum(['regular', 'supplementary']),
      iaDeadline: z.string(),
      eseDeadline: z.string(),
      revaluationOpenAt: z.string(),
      revaluationCloseAt: z.string(),
      moderationRuleNote: z.string().trim().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid examination cycle parameters.' });

    const created = await db.transaction(async (tx) => {
      const [cycle] = await tx
        .insert(examinationCycles)
        .values({
          name: parsed.data.name,
          academicYearId: parsed.data.academicYearId,
          semesterId: parsed.data.semesterId,
          cycleType: parsed.data.cycleType,
          status: 'open',
          iaDeadline: new Date(parsed.data.iaDeadline),
          eseDeadline: new Date(parsed.data.eseDeadline),
          revaluationOpenAt: new Date(parsed.data.revaluationOpenAt),
          revaluationCloseAt: new Date(parsed.data.revaluationCloseAt),
          moderationRuleNote: parsed.data.moderationRuleNote ?? null,
          createdByUserId: req.authUser!.id,
        })
        .returning();

      const [sem] = await tx
        .select()
        .from(semesters)
        .where(eq(semesters.id, parsed.data.semesterId))
        .limit(1);
      if (sem) {
        const semSubjects = await tx
          .select()
          .from(subjects)
          .where(eq(subjects.semesterNumber, sem.number));
        for (const subj of semSubjects) {
          await provisionSubjectExamsInCycle(tx, {
            cycleId: cycle.id,
            subjectId: subj.id,
            subjectCode: subj.code,
            iaDeadline: cycle.iaDeadline,
            eseDeadline: cycle.eseDeadline,
            isLocked: false,
          });
        }
      }

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'coe',
        action: 'COE_CREATED_EXAM_CYCLE',
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Created ${parsed.data.cycleType} examination cycle: ${cycle.name}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });
      return cycle;
    });

    res.status(201).json({ cycle: created });
  } catch (error) {
    res.status(500).json({ error: 'Unable to create examination cycle.' });
  }
});

router.patch('/examination-cycles/:id/lock', async (req: AuthRequest, res) => {
  try {
    const cycleId = String(req.params.id);
    const lock = Boolean(req.body?.lock);
    const [cycle] = await db.select().from(examinationCycles).where(eq(examinationCycles.id, cycleId)).limit(1);
    if (!cycle) return res.status(404).json({ error: 'Examination cycle not found.' });
    if (cycle.status === 'published') {
      return res.status(409).json({ error: 'Published examination cycles remain permanently locked.' });
    }

    await db.transaction(async (tx) => {
      await tx
        .update(examinationCycles)
        .set({ status: lock ? 'marks_locked' : 'open' })
        .where(eq(examinationCycles.id, cycleId));
      await tx
        .update(examinations)
        .set({ isLocked: lock })
        .where(eq(examinations.examinationCycleId, cycleId));

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'coe',
        action: lock ? 'COE_LOCKED_EXAM_MARKS' : 'COE_UNLOCKED_EXAM_MARKS',
        approvalIdentity: req.authUser!.institutionCode,
        reason: `${lock ? 'Locked' : 'Reopened'} examination cycle ${cycle.name}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });

      if (lock) {
        await notifyRole(tx, 'teacher', {
          title: 'Examination Marks Locked by COE',
          message: `COE locked marks submissions for ${cycle.name}.`,
          category: 'marks',
        });
      }
    });

    res.json({ success: true, status: lock ? 'marks_locked' : 'open' });
  } catch (error) {
    res.status(500).json({ error: 'Unable to update examination cycle lock status.' });
  }
});

// Grading Rule Management (configurable per institution)
router.post('/grading-rules', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      name: z.string().trim().min(3).max(120),
      iaWeightagePercent: z.number().int().min(0).max(100),
      eseWeightagePercent: z.number().int().min(0).max(100),
      passThresholdPercent: z.number().int().min(20).max(60),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || parsed.data.iaWeightagePercent + parsed.data.eseWeightagePercent !== 100) {
      return res.status(400).json({ error: 'Invalid grading rule or IA + ESE weightages do not equal 100.' });
    }

    const [current] = await db
      .select()
      .from(gradingRules)
      .where(eq(gradingRules.isActive, true))
      .orderBy(desc(gradingRules.createdAt))
      .limit(1);

    const created = await db.transaction(async (tx) => {
      await tx.update(gradingRules).set({ isActive: false }).where(eq(gradingRules.isActive, true));
      const [row] = await tx
        .insert(gradingRules)
        .values({
          ...parsed.data,
          gradeScale: current?.gradeScale || [
            { minPercent: 90, maxPercent: 100, grade: 'O', gradePoint: 10 },
            { minPercent: 80, maxPercent: 89.99, grade: 'A+', gradePoint: 9 },
            { minPercent: 70, maxPercent: 79.99, grade: 'A', gradePoint: 8 },
            { minPercent: 60, maxPercent: 69.99, grade: 'B+', gradePoint: 7 },
            { minPercent: 50, maxPercent: 59.99, grade: 'B', gradePoint: 6 },
            { minPercent: 40, maxPercent: 49.99, grade: 'P', gradePoint: 4 },
            { minPercent: 0, maxPercent: 39.99, grade: 'F', gradePoint: 0 },
          ],
          isActive: true,
          approvedByCoeId: req.authUser!.id,
        })
        .returning();

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'coe',
        action: 'COE_UPDATED_GRADING_RULES',
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Activated grading rule: ${row.name} (${row.iaWeightagePercent}/${row.eseWeightagePercent})`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });
      return row;
    });

    res.status(201).json({ gradingRule: created });
  } catch (error) {
    res.status(500).json({ error: 'Unable to update grading rules.' });
  }
});

// Policy Approval (Section 8.5)
router.get('/policies', async (_req: AuthRequest, res) => {
  try {
    const policies = await db.select().from(correctionPolicies).orderBy(desc(correctionPolicies.createdAt));
    res.json({ policies });
  } catch (error) {
    res.status(500).json({ error: 'Unable to fetch correction policies.' });
  }
});

router.post('/policies/:id/decide', async (req: AuthRequest, res) => {
  try {
    const policyId = String(req.params.id);
    const schema = z.object({
      decision: z.enum(['approved', 'rejected']),
      documentedReason: z.string().trim().min(5).max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Decision and documented reason are required.' });

    const [target] = await db.select().from(correctionPolicies).where(eq(correctionPolicies.id, policyId)).limit(1);
    if (!target || target.status !== 'pending_coe_approval') {
      return res.status(404).json({ error: 'Pending policy proposal not found.' });
    }

    const [prevActive] = await db
      .select()
      .from(correctionPolicies)
      .where(eq(correctionPolicies.status, 'active'))
      .limit(1);

    await db.transaction(async (tx) => {
      if (parsed.data.decision === 'approved') {
        await tx
          .update(correctionPolicies)
          .set({ status: 'superseded' })
          .where(eq(correctionPolicies.status, 'active'));
        await tx
          .update(correctionPolicies)
          .set({ status: 'active', approvedByCoeId: req.authUser!.id })
          .where(eq(correctionPolicies.id, policyId));
      } else {
        await tx
          .update(correctionPolicies)
          .set({ status: 'superseded', approvedByCoeId: req.authUser!.id })
          .where(eq(correctionPolicies.id, policyId));
      }

      await tx.insert(coeApprovals).values({
        targetType: 'policy_change',
        targetId: policyId,
        coeUserId: req.authUser!.id,
        decision: parsed.data.decision,
        documentedReason: parsed.data.documentedReason,
      });

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'coe',
        action: `COE_POLICY_${parsed.data.decision.toUpperCase()}`,
        approvalIdentity: req.authUser!.institutionCode,
        reason: parsed.data.documentedReason,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: { oldPolicy: prevActive, newPolicy: target },
      });
    });

    res.json({ success: true, decision: parsed.data.decision });
  } catch (error) {
    res.status(500).json({ error: 'Unable to process policy decision.' });
  }
});

// COE Escalated & Post-Publication Corrections (Section 8.4 & 11.2)
router.get('/corrections', async (_req: AuthRequest, res) => {
  try {
    const recs = await db
      .select({
        rec: teacherCorrectionRecommendations,
        teacher: teachers,
        teacherUser: users,
        student: students,
        mark: marks,
        subject: subjects,
        component: examinationComponents,
      })
      .from(teacherCorrectionRecommendations)
      .innerJoin(teachers, eq(teacherCorrectionRecommendations.teacherId, teachers.id))
      .innerJoin(users, eq(teachers.userId, users.id))
      .innerJoin(students, eq(teacherCorrectionRecommendations.studentId, students.id))
      .innerJoin(marks, eq(teacherCorrectionRecommendations.marksId, marks.id))
      .innerJoin(subjects, eq(marks.subjectId, subjects.id))
      .innerJoin(examinationComponents, eq(marks.componentId, examinationComponents.id))
      .orderBy(desc(teacherCorrectionRecommendations.createdAt));

    const stuUsers = await db.select().from(users).where(eq(users.role, 'student'));
    const stuNameMap = new Map(stuUsers.map((u) => [u.id, u.fullName]));

    res.json({
      recommendations: recs.map((r) => ({
        ...r.rec,
        teacherCode: r.teacher.teacherCode,
        teacherName: r.teacherUser.fullName,
        studentUsn: r.student.usn,
        studentName: stuNameMap.get(r.student.userId) || r.student.usn,
        subjectCode: r.subject.code,
        subjectName: r.subject.name,
        componentName: r.component.name,
        currentMarkApprovalState: r.mark.approvalState,
        currentMarkVersion: r.mark.currentVersion,
      })),
    });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load COE correction queue.' });
  }
});

router.post('/corrections/:id/decide', async (req: AuthRequest, res) => {
  try {
    const recId = String(req.params.id);
    const schema = z.object({
      decision: z.enum(['approved', 'rejected']),
      documentedReason: z.string().trim().min(10).max(1000),
      attachmentId: z.string().uuid().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Decision and documented reason (min 10 chars) are required.' });
    }
    const { decision, documentedReason, attachmentId } = parsed.data;
    const authUser = req.authUser!;

    const outcome = await db.transaction(async (tx) => {
      const [rec] = await tx
        .select()
        .from(teacherCorrectionRecommendations)
        .where(eq(teacherCorrectionRecommendations.id, recId))
        .limit(1);
      if (!rec) throw new Error('HTTP_404: Correction recommendation not found.');

      if (!['escalated_to_coe', 'pending_admin', 'returned_for_info'].includes(rec.status)) {
        throw new Error(`HTTP_409: Recommendation already processed (${rec.status}).`);
      }

      await tx.execute(sql`SELECT id FROM marks WHERE id = ${rec.marksId} FOR UPDATE`);
      const [mark] = await tx.select().from(marks).where(eq(marks.id, rec.marksId)).limit(1);
      if (!mark) throw new Error('HTTP_404: Marks record not found.');

      const [stu] = await tx.select().from(students).where(eq(students.id, rec.studentId)).limit(1);
      const [teacherRow] = await tx.select().from(teachers).where(eq(teachers.id, rec.teacherId)).limit(1);

      const isPostPub = rec.isPostPublication || mark.approvalState === 'published';
      if (decision === 'approved' && isPostPub && !attachmentId && !rec.attachmentId) {
        // COE may provide supporting attachment or rely on teacher's attached evidence
        // Per Section 8.4: "COE approval requires a documented reason and supporting evidence."
        // Allow if documentedReason + either attachmentId or rec.attachmentId is present, otherwise require attachment
        const [pol] = await tx
          .select()
          .from(correctionPolicies)
          .where(eq(correctionPolicies.status, 'active'))
          .limit(1);
        if (pol?.requireAttachmentForPostPub) {
          throw new Error(
            'HTTP_400: Supporting evidence file attachment is mandatory for post-publication correction approval.'
          );
        }
      }

      await tx.insert(coeApprovals).values({
        targetType: isPostPub ? 'post_publication_correction' : 'correction',
        targetId: rec.id,
        coeUserId: authUser.id,
        decision,
        documentedReason,
        attachmentId: attachmentId || rec.attachmentId || null,
      });

      if (decision === 'rejected') {
        await tx
          .update(teacherCorrectionRecommendations)
          .set({ status: 'coe_rejected', updatedAt: new Date() })
          .where(eq(teacherCorrectionRecommendations.id, rec.id));

        if (rec.studentRequestId) {
          await tx
            .update(studentCorrectionRequests)
            .set({ status: 'rejected', reviewerComment: documentedReason, updatedAt: new Date() })
            .where(eq(studentCorrectionRequests.id, rec.studentRequestId));
        }

        await appendAuditLog(tx, {
          userId: authUser.id,
          userRole: 'coe',
          action: 'COE_REJECTED_CORRECTION',
          studentId: mark.studentId,
          subjectId: mark.subjectId,
          examinationId: mark.examinationId,
          oldMarks: mark.marksObtained,
          newMarks: rec.proposedMarks,
          reason: documentedReason,
          approvalIdentity: authUser.institutionCode,
          requestId: req.requestId || crypto.randomUUID(),
          ipOrSessionRef: getClientIp(req),
        });

        if (stu) {
          await notifyUser(tx, {
            userId: stu.userId,
            title: 'Correction Request Rejected by COE',
            message: `COE reviewed and rejected the correction request: ${documentedReason}`,
            category: 'correction',
          });
        }
        return { decision: 'rejected' };
      }

      // APPROVED: Create new marks version, preserve history, recalculate & reissue marksheet if post-publication!
      const now = new Date();
      const nextVersion = mark.currentVersion + 1;
      const targetApprovalState = isPostPub ? 'published' : 'corrected';
      const newHash = computeMarksIntegrityHash({
        studentId: mark.studentId,
        subjectId: mark.subjectId,
        examinationId: mark.examinationId,
        componentId: mark.componentId,
        marksObtained: rec.proposedMarks,
        maxMarks: mark.maxMarks,
        recordVersion: nextVersion,
        academicYearId: mark.academicYearId,
        semesterId: mark.semesterId,
        enteredByUserId: mark.enteredByUserId,
        approvalState: targetApprovalState,
        finalizedAtIso: now.toISOString(),
      });

      await tx
        .update(marks)
        .set({
          marksObtained: rec.proposedMarks,
          approvalState: targetApprovalState,
          currentVersion: nextVersion,
          previousHash: mark.integrityHash,
          integrityHash: newHash,
          isLocked: true,
          finalizedAt: now,
          updatedAt: now,
        })
        .where(eq(marks.id, mark.id));

      await tx.insert(marksVersions).values({
        marksId: mark.id,
        versionNumber: nextVersion,
        studentId: mark.studentId,
        subjectId: mark.subjectId,
        examinationId: mark.examinationId,
        componentId: mark.componentId,
        marksObtained: rec.proposedMarks,
        maxMarks: mark.maxMarks,
        attendanceStatus: mark.attendanceStatus,
        approvalState: targetApprovalState,
        enteredByUserId: teacherRow?.userId || mark.enteredByUserId,
        approvedByUserId: authUser.id,
        changeReason: `COE ${isPostPub ? 'Post-Publication' : 'Escalated'} Approval: ${documentedReason}`,
        integrityHash: newHash,
        previousHash: mark.integrityHash,
        isPostPublication: isPostPub,
        finalizedAt: now,
      });

      await tx
        .update(teacherCorrectionRecommendations)
        .set({ status: 'coe_approved', updatedAt: now })
        .where(eq(teacherCorrectionRecommendations.id, rec.id));

      if (rec.studentRequestId) {
        await tx
          .update(studentCorrectionRequests)
          .set({ status: 'resolved', reviewerComment: documentedReason, updatedAt: now })
          .where(eq(studentCorrectionRequests.id, rec.studentRequestId));
      }

      let reissuedMarksheetCode: string | null = null;
      if (isPostPub && stu) {
        // Find active official publication for this student & semester and reissue a new version!
        const [prevPub] = await tx
          .select()
          .from(resultPublications)
          .where(
            and(
              eq(resultPublications.studentId, stu.id),
              eq(resultPublications.semesterId, mark.semesterId),
              eq(resultPublications.overallResultStatus, 'official_published')
            )
          )
          .orderBy(desc(resultPublications.version))
          .limit(1);

        if (prevPub) {
          const allStuSemMarks = await tx
            .select({
              mark: marks,
              subject: subjects,
              component: examinationComponents,
            })
            .from(marks)
            .innerJoin(subjects, eq(marks.subjectId, subjects.id))
            .innerJoin(examinationComponents, eq(marks.componentId, examinationComponents.id))
            .where(and(eq(marks.studentId, stu.id), eq(marks.semesterId, mark.semesterId)));

          const [grading] = await tx
            .select()
            .from(gradingRules)
            .where(eq(gradingRules.isActive, true))
            .limit(1);
          const scale = grading?.gradeScale || [];

          const subjMap = new Map<string, any>();
          for (const row of allStuSemMarks) {
            if (!subjMap.has(row.subject.id)) {
              subjMap.set(row.subject.id, {
                subjectId: row.subject.id,
                subjectCode: row.subject.code,
                subjectName: row.subject.name,
                credits: row.subject.credits,
                internalObtained: 0,
                internalMax: 0,
                externalObtained: 0,
                externalMax: 0,
              });
            }
            const g = subjMap.get(row.subject.id);
            if (row.component.componentKey === 'ese') {
              g.externalObtained += row.mark.marksObtained;
              g.externalMax += row.mark.maxMarks;
            } else {
              g.internalObtained += row.mark.marksObtained;
              g.internalMax += row.mark.maxMarks;
            }
          }

          const recalculatedSubjects = Array.from(subjMap.values()).map((s) => {
            const totalObtained = s.internalObtained + s.externalObtained;
            const totalMax = s.internalMax + s.externalMax;
            const pct = totalMax > 0 ? (totalObtained / totalMax) * 100 : 0;
            const { grade, gradePoint } = computeGrade(pct, scale);
            return {
              ...s,
              totalObtained,
              totalMax,
              grade,
              gradePoint,
              status: pct >= (grading?.passThresholdPercent ?? 40) ? 'PASS' : 'FAIL',
            };
          });

          const totalObt = recalculatedSubjects.reduce((a, b) => a + b.totalObtained, 0);
          const totalMax = recalculatedSubjects.reduce((a, b) => a + b.totalMax, 0);
          const pct = totalMax > 0 ? (totalObt / totalMax) * 100 : 0;
          const totalCreds = recalculatedSubjects.reduce((a, b) => a + b.credits, 0);
          const sgpa =
            totalCreds > 0
              ? recalculatedSubjects.reduce((a, b) => a + b.gradePoint * b.credits, 0) / totalCreds
              : 0;

          const newVersion = prevPub.version + 1;
          const baseCode = prevPub.marksheetCode.replace(/-V\d+$/, '');
          reissuedMarksheetCode = `${baseCode}-V${newVersion}`;
          const newPubId = crypto.randomUUID();
          const newSnapshot = {
            ...(prevPub.consolidatedSnapshot as Record<string, unknown>),
            marksheetCode: reissuedMarksheetCode,
            version: newVersion,
            subjects: recalculatedSubjects,
            totalMarksObtained: totalObt,
            totalMaxMarks: totalMax,
            percentage: Number(pct.toFixed(2)),
            sgpa: Number(sgpa.toFixed(2)),
            cgpa: Number(sgpa.toFixed(2)),
            reissuedReason: documentedReason,
          };
          const snapshotHash = sha256Hex(canonicalize(newSnapshot));
          const sigData = signPayloadHash(snapshotHash);
          const [sig] = await tx
            .insert(digitalSignatures)
            .values({
              entityType: 'result_publication',
              entityId: newPubId,
              algorithm: sigData.algorithm,
              keyId: sigData.keyId,
              publicKeyPem: sigData.publicKeyPem,
              payloadHash: snapshotHash,
              signatureBase64: sigData.signatureBase64,
              signedByUserId: authUser.id,
            })
            .returning();

          await tx.insert(resultPublications).values({
            id: newPubId,
            marksheetCode: reissuedMarksheetCode,
            studentId: stu.id,
            examinationCycleId: prevPub.examinationCycleId,
            academicYearId: prevPub.academicYearId,
            semesterId: prevPub.semesterId,
            totalMarksObtained: totalObt,
            totalMaxMarks: totalMax,
            percentage: Number(pct.toFixed(2)),
            sgpa: Number(sgpa.toFixed(2)),
            cgpa: Number(sgpa.toFixed(2)),
            overallResultStatus: 'official_published',
            version: newVersion,
            consolidatedSnapshot: newSnapshot,
            snapshotHash,
            signatureId: sig.id,
            publishedByUserId: authUser.id,
            publishedAt: now,
          });

          // Mark previous marksheet as superseded
          await tx
            .update(resultPublications)
            .set({
              overallResultStatus: 'superseded',
              supersededById: newPubId,
            })
            .where(eq(resultPublications.id, prevPub.id));
        }
      }

      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'coe',
        action: isPostPub ? 'COE_APPROVED_POST_PUBLICATION_CORRECTION' : 'COE_APPROVED_ESCALATED_CORRECTION',
        studentId: mark.studentId,
        subjectId: mark.subjectId,
        examinationId: mark.examinationId,
        oldMarks: mark.marksObtained,
        newMarks: rec.proposedMarks,
        reason: documentedReason,
        approvalIdentity: authUser.institutionCode,
        previousRecordHash: mark.integrityHash,
        newRecordHash: newHash,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: { newVersion: nextVersion, reissuedMarksheetCode },
      });

      if (stu) {
        await notifyUser(tx, {
          userId: stu.userId,
          title: isPostPub ? 'Marksheet Reissued After Post-Publication Correction' : 'Escalated Correction Approved',
          message: reissuedMarksheetCode
            ? `COE approved your post-publication correction. Updated marksheet ${reissuedMarksheetCode} has been issued and prior version marked superseded.`
            : `COE approved your escalated correction (${mark.marksObtained} -> ${rec.proposedMarks}).`,
          category: 'result',
        });
      }
      if (teacherRow) {
        await notifyUser(tx, {
          userId: teacherRow.userId,
          title: 'COE Approved Correction Recommendation',
          message: `COE approved your recommendation for USN ${stu?.usn || ''}.`,
          category: 'correction',
        });
      }

      return { decision: 'approved', newVersion: nextVersion, newHash, reissuedMarksheetCode };
    });

    res.json(outcome);
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.startsWith('HTTP_')) {
      return res.status(Number(msg.slice(5, 8))).json({ error: msg.slice(10) });
    }
    console.error('COE correction decide error:', error);
    res.status(500).json({ error: 'Unable to process COE correction decision.' });
  }
});

// Helper to consolidate and validate a semester examination cycle
async function consolidateCycleData(cycleId: string) {
  const [cycle] = await db.select().from(examinationCycles).where(eq(examinationCycles.id, cycleId)).limit(1);
  if (!cycle) return null;

  const [cycleExams, allComps, allSubs, cycleStudents, stuUsers, cycleMarks, pendingRecs, pendingStuReqs, grading] =
    await Promise.all([
      db.select().from(examinations).where(eq(examinations.examinationCycleId, cycleId)),
      db.select().from(examinationComponents),
      db.select().from(subjects),
      db
        .select()
        .from(students)
        .where(and(eq(students.academicYearId, cycle.academicYearId), eq(students.currentSemesterId, cycle.semesterId))),
      db.select().from(users).where(eq(users.role, 'student')),
      db
        .select()
        .from(marks)
        .where(and(eq(marks.academicYearId, cycle.academicYearId), eq(marks.semesterId, cycle.semesterId))),
      db
        .select()
        .from(teacherCorrectionRecommendations)
        .where(inArray(teacherCorrectionRecommendations.status, ['pending_admin', 'returned_for_info', 'escalated_to_coe'])),
      db
        .select()
        .from(studentCorrectionRequests)
        .where(
          inArray(studentCorrectionRequests.status, [
            'submitted',
            'under_teacher_review',
            'returned_for_info',
            'forwarded_to_admin',
            'escalated_to_coe',
          ])
        ),
      db.select().from(gradingRules).where(eq(gradingRules.isActive, true)).limit(1),
    ]);

  const examIds = new Set(cycleExams.map((e) => e.id));
  const relevantComps = allComps.filter((c) => examIds.has(c.examinationId));
  const subMap = new Map(allSubs.map((s) => [s.id, s]));
  const userMap = new Map(stuUsers.map((u) => [u.id, u]));
  const scale = grading[0]?.gradeScale || [];
  const passThreshold = grading[0]?.passThresholdPercent ?? 40;

  const validationErrors: Array<{ type: string; message: string }> = [];
  const marksByStuId = new Map<string, typeof cycleMarks>();
  for (const m of cycleMarks) {
    if (!marksByStuId.has(m.studentId)) marksByStuId.set(m.studentId, []);
    marksByStuId.get(m.studentId)!.push(m);
  }

  // Check hash integrity & unfinalized drafts
  const draftCount = cycleMarks.filter((m) => m.approvalState === 'draft').length;
  if (draftCount > 0) {
    validationErrors.push({
      type: 'UNFINALIZED_DRAFT_MARKS',
      message: `${draftCount} marks entry(ies) in this semester are still in Draft state and must be finalized by faculty.`,
    });
  }

  // Check missing marks for students in matching department subjects
  let missingCount = 0;
  const studentResults = cycleStudents.map((stu) => {
    const stuUser = userMap.get(stu.userId);
    const stuMarks = marksByStuId.get(stu.id) || [];
    const stuDeptSubs = allSubs.filter((s) => s.departmentId === stu.departmentId);

    const subjectRows = stuDeptSubs
      .map((sub) => {
        const subExams = cycleExams.filter((e) => e.subjectId === sub.id);
        const subComps = relevantComps.filter((c) => subExams.some((e) => e.id === c.examinationId));
        const subMarks = stuMarks.filter((m) => m.subjectId === sub.id);

        if (subComps.length > 0 && subMarks.length === 0) {
          missingCount++;
        }

        let iaObt = 0;
        let iaMax = 0;
        let eseObt = 0;
        let eseMax = 0;
        let hasAbsent = false;
        let hasMalpractice = false;
        let hasWithheld = false;

        for (const m of subMarks) {
          const comp = subComps.find((c) => c.id === m.componentId);
          if (m.attendanceStatus === 'absent') hasAbsent = true;
          if (m.attendanceStatus === 'malpractice') hasMalpractice = true;
          if (m.attendanceStatus === 'withheld') hasWithheld = true;
          if (comp?.componentKey === 'ese') {
            eseObt += m.marksObtained;
            eseMax += m.maxMarks;
          } else {
            iaObt += m.marksObtained;
            iaMax += m.maxMarks;
          }
        }

        const totalObtained = iaObt + eseObt;
        const totalMax = iaMax + eseMax;
        const pct = totalMax > 0 ? (totalObtained / totalMax) * 100 : 0;
        const { grade, gradePoint } = computeGrade(pct, scale);
        let status = pct >= passThreshold ? 'PASS' : 'FAIL';
        if (hasMalpractice) status = 'MALPRACTICE_REVIEW';
        else if (hasWithheld) status = 'WITHHELD';
        else if (hasAbsent) status = 'ABSENT';

        return {
          subjectId: sub.id,
          subjectCode: sub.code,
          subjectName: sub.name,
          credits: sub.credits,
          internalObtained: iaObt,
          internalMax: iaMax,
          externalObtained: eseObt,
          externalMax: eseMax,
          totalObtained,
          totalMax,
          grade,
          gradePoint,
          status,
        };
      })
      .filter((sr) => sr.totalMax > 0);

    const totalMarksObtained = subjectRows.reduce((a, b) => a + b.totalObtained, 0);
    const totalMaxMarks = subjectRows.reduce((a, b) => a + b.totalMax, 0);
    const percentage = totalMaxMarks > 0 ? (totalMarksObtained / totalMaxMarks) * 100 : 0;
    const totalCredits = subjectRows.reduce((a, b) => a + b.credits, 0);
    const sgpa =
      totalCredits > 0 ? subjectRows.reduce((a, b) => a + b.gradePoint * b.credits, 0) / totalCredits : 0;

    return {
      studentId: stu.id,
      userId: stu.userId,
      usn: stu.usn,
      studentName: stuUser?.fullName || stu.usn,
      totalMarksObtained,
      totalMaxMarks,
      percentage: Number(percentage.toFixed(2)),
      sgpa: Number(sgpa.toFixed(2)),
      cgpa: Number(sgpa.toFixed(2)),
      subjects: subjectRows,
      overallStatus: subjectRows.some((s) => s.status === 'MALPRACTICE_REVIEW')
        ? 'malpractice_review'
        : subjectRows.some((s) => s.status === 'WITHHELD')
          ? 'withheld'
          : subjectRows.some((s) => s.status === 'ABSENT')
            ? 'absent'
            : 'official_published',
    };
  });

  if (missingCount > 0) {
    validationErrors.push({
      type: 'MISSING_MARKS_RECORDS',
      message: `${missingCount} student-subject assignment(s) have missing marks for configured examination components.`,
    });
  }

  const cycleMarkIds = new Set(cycleMarks.map((m) => m.id));
  const pendingCycleRecs = pendingRecs.filter((r) => cycleMarkIds.has(r.marksId));
  const pendingCycleStuReqs = pendingStuReqs.filter((r) => cycleMarkIds.has(r.marksId));

  if (pendingCycleRecs.length > 0 || pendingCycleStuReqs.length > 0) {
    validationErrors.push({
      type: 'PENDING_CORRECTION_REQUESTS',
      message: `${pendingCycleRecs.length} teacher recommendation(s) and ${pendingCycleStuReqs.length} student request(s) are still pending resolution.`,
    });
  }

  return {
    cycle,
    validationErrors,
    pendingCorrectionsCount: pendingCycleRecs.length + pendingCycleStuReqs.length,
    missingCount,
    draftCount,
    studentResults: studentResults.filter((sr) => sr.subjects.length > 0),
    subMapSize: subMap.size,
  };
}

router.post('/results/consolidate', async (req: AuthRequest, res) => {
  try {
    const cycleId = String(req.body?.cycleId || '');
    if (!cycleId) return res.status(400).json({ error: 'Examination cycleId is required.' });

    const data = await consolidateCycleData(cycleId);
    if (!data) return res.status(404).json({ error: 'Examination cycle not found.' });

    if (data.validationErrors.length === 0 && data.cycle.status !== 'published') {
      await db.transaction(async (tx) => {
        await tx
          .update(examinationCycles)
          .set({ status: 'consolidated' })
          .where(eq(examinationCycles.id, cycleId));
        await appendAuditLog(tx, {
          userId: req.authUser!.id,
          userRole: 'coe',
          action: 'COE_CONSOLIDATED_SEMESTER_RESULTS',
          approvalIdentity: req.authUser!.institutionCode,
          reason: `Consolidated semester results for ${data.cycle.name} (${data.studentResults.length} students)`,
          requestId: req.requestId || crypto.randomUUID(),
          ipOrSessionRef: getClientIp(req),
        });
      });
    }

    res.json({
      cycle: data.cycle,
      canPublish: data.validationErrors.length === 0 && data.studentResults.length > 0,
      validationErrors: data.validationErrors,
      pendingCorrectionsCount: data.pendingCorrectionsCount,
      studentResults: data.studentResults,
    });
  } catch (error) {
    console.error('Consolidate results error:', error);
    res.status(500).json({ error: 'Unable to consolidate semester results.' });
  }
});

router.post('/results/publish', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      cycleId: z.string().uuid(),
      documentedReason: z.string().trim().min(5).max(500),
      allowPartialIfOnlyMissing: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Cycle ID and publication authorization note are required.' });
    }

    const { cycleId, documentedReason } = parsed.data;
    const data = await consolidateCycleData(cycleId);
    if (!data) return res.status(404).json({ error: 'Examination cycle not found.' });
    if (data.cycle.status === 'published') {
      return res.status(409).json({ error: 'Official results for this examination cycle are already published.' });
    }

    // Block publication if mandatory validation errors remain unresolved
    const blockingErrors = data.validationErrors.filter((e) =>
      parsed.data.allowPartialIfOnlyMissing ? e.type !== 'MISSING_MARKS_RECORDS' : true
    );

    if (blockingErrors.length > 0) {
      return res.status(409).json({
        error: 'Cannot publish official results while mandatory validation errors remain unresolved.',
        validationErrors: blockingErrors,
      });
    }

    if (data.studentResults.length === 0) {
      return res.status(400).json({ error: 'No consolidated student results available to publish.' });
    }

    const integrity = await verifyFullIntegrity();
    if (integrity.overallStatus !== 'VERIFIED') {
      return res.status(409).json({
        error: 'Publication blocked: Cryptographic audit-chain or marks-hash verification failed.',
        integrity,
      });
    }

    const authUser = req.authUser!;
    const published = await db.transaction(async (tx) => {
      const now = new Date();
      const [ay] = await tx.select().from(academicYears).where(eq(academicYears.id, data.cycle.academicYearId)).limit(1);
      const [sem] = await tx.select().from(semesters).where(eq(semesters.id, data.cycle.semesterId)).limit(1);

      // Lock all marks and examinations in this cycle
      const cycleExams = await tx.select().from(examinations).where(eq(examinations.examinationCycleId, cycleId));
      const examIds = cycleExams.map((e) => e.id);
      if (examIds.length > 0) {
        await tx.update(examinations).set({ isLocked: true }).where(inArray(examinations.id, examIds));
        const cycleMarks = await tx.select().from(marks).where(inArray(marks.examinationId, examIds));
        for (const m of cycleMarks) {
          const pubHash = computeMarksIntegrityHash({
            studentId: m.studentId,
            subjectId: m.subjectId,
            examinationId: m.examinationId,
            componentId: m.componentId,
            marksObtained: m.marksObtained,
            maxMarks: m.maxMarks,
            recordVersion: m.currentVersion,
            academicYearId: m.academicYearId,
            semesterId: m.semesterId,
            enteredByUserId: m.enteredByUserId,
            approvalState: 'published',
            finalizedAtIso: (m.finalizedAt || now).toISOString(),
          });
          await tx
            .update(marks)
            .set({
              approvalState: 'published',
              isLocked: true,
              previousHash: m.integrityHash,
              integrityHash: pubHash,
              finalizedAt: m.finalizedAt || now,
              updatedAt: now,
            })
            .where(eq(marks.id, m.id));
        }
      }

      const issuedCodes: string[] = [];
      for (let i = 0; i < data.studentResults.length; i++) {
        const sr = data.studentResults[i];
        const marksheetCode = `BMS-MS-${new Date().getFullYear()}-${String(i + 1).padStart(3, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const pubId = crypto.randomUUID();
        const snapshot = {
          marksheetCode,
          studentId: sr.studentId,
          usn: sr.usn,
          academicYear: ay?.label || '',
          semester: sem?.label || '',
          subjects: sr.subjects,
          totalMarksObtained: sr.totalMarksObtained,
          totalMaxMarks: sr.totalMaxMarks,
          percentage: sr.percentage,
          sgpa: sr.sgpa,
          cgpa: sr.cgpa,
        };
        const snapshotHash = sha256Hex(canonicalize(snapshot));
        const sigData = signPayloadHash(snapshotHash);
        const [sig] = await tx
          .insert(digitalSignatures)
          .values({
            entityType: 'result_publication',
            entityId: pubId,
            algorithm: sigData.algorithm,
            keyId: sigData.keyId,
            publicKeyPem: sigData.publicKeyPem,
            payloadHash: snapshotHash,
            signatureBase64: sigData.signatureBase64,
            signedByUserId: authUser.id,
          })
          .returning();

        await tx.insert(resultPublications).values({
          id: pubId,
          marksheetCode,
          studentId: sr.studentId,
          examinationCycleId: cycleId,
          academicYearId: data.cycle.academicYearId,
          semesterId: data.cycle.semesterId,
          totalMarksObtained: sr.totalMarksObtained,
          totalMaxMarks: sr.totalMaxMarks,
          percentage: sr.percentage,
          sgpa: sr.sgpa,
          cgpa: sr.cgpa,
          overallResultStatus: sr.overallStatus,
          version: 1,
          consolidatedSnapshot: snapshot,
          snapshotHash,
          signatureId: sig.id,
          publishedByUserId: authUser.id,
          publishedAt: now,
        });

        issuedCodes.push(marksheetCode);
        await notifyUser(tx, {
          userId: sr.userId,
          title: 'Official Semester Results Published',
          message: `Your official ${sem?.label || ''} results are published. Signed marksheet ${marksheetCode} is ready for download.`,
          category: 'result',
        });
      }

      await tx.update(examinationCycles).set({ status: 'published' }).where(eq(examinationCycles.id, cycleId));
      await tx.insert(coeApprovals).values({
        targetType: 'result_publication',
        targetId: cycleId,
        coeUserId: authUser.id,
        decision: 'approved',
        documentedReason,
      });

      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'coe',
        action: 'COE_PUBLISHED_OFFICIAL_RESULTS',
        approvalIdentity: authUser.institutionCode,
        reason: documentedReason,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: { cycleId, issuedCount: issuedCodes.length, issuedCodes },
      });

      await createSignedCheckpoint(tx, authUser.id);
      return issuedCodes;
    });

    res.json({ published: true, issuedCount: published.length, marksheetCodes: published });
  } catch (error) {
    console.error('Publish results error:', error);
    res.status(500).json({ error: 'Unable to publish official semester results.' });
  }
});

// Audit & Cryptographic Integrity Oversight
router.get('/audit/logs', async (_req: AuthRequest, res) => {
  try {
    const [logs, checkpoints, sigs] = await Promise.all([
      db.select().from(auditLogs).orderBy(desc(auditLogs.sequenceNumber)).limit(150),
      db.select().from(auditChainCheckpoints).orderBy(desc(auditChainCheckpoints.checkpointNumber)),
      db.select().from(digitalSignatures).orderBy(desc(digitalSignatures.signedAt)).limit(50),
    ]);
    res.json({ logs, checkpoints, signatures: sigs });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load audit logs.' });
  }
});

router.post('/audit/verify', async (req: AuthRequest, res) => {
  try {
    const report = await verifyFullIntegrity();
    await db.transaction(async (tx) => {
      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'coe',
        action: 'COE_EXECUTED_INTEGRITY_VERIFICATION',
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Integrity verification status: ${report.overallStatus}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: report.summary,
      });
    });
    res.json(report);
  } catch (error) {
    console.error('Verify audit error:', error);
    res.status(500).json({ error: 'Unable to complete integrity verification.' });
  }
});

router.post('/audit/checkpoint', async (req: AuthRequest, res) => {
  try {
    const result = await db.transaction(async (tx) => createSignedCheckpoint(tx, req.authUser!.id));
    res.status(201).json(result);
  } catch (error) {
    res.status(500).json({ error: 'Unable to create signed audit checkpoint.' });
  }
});

router.get('/security-events', async (_req: AuthRequest, res) => {
  try {
    const events = await db.select().from(securityEvents).orderBy(desc(securityEvents.createdAt)).limit(100);
    res.json({ events });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load security events.' });
  }
});

router.patch('/security-events/:id/resolve', async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const [updated] = await db
      .update(securityEvents)
      .set({ isResolved: true })
      .where(eq(securityEvents.id, id))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Security event not found.' });
    res.json({ event: updated });
  } catch (error) {
    res.status(500).json({ error: 'Unable to resolve security event.' });
  }
});

// Editable Institution Settings (Landing page institution name & contact details)
router.patch('/institution', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      name: z.string().trim().min(3).max(160),
      tagline: z.string().trim().min(3).max(160).optional(),
      address: z.string().trim().min(3).max(240).optional(),
      contactEmail: z.string().trim().email().optional(),
      contactPhone: z.string().trim().min(4).max(40).optional(),
      privacyNotice: z.string().trim().min(10).max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid institution configuration.' });

    const [existing] = await db.select().from(institutions).limit(1);
    if (!existing) return res.status(404).json({ error: 'Institution not initialized.' });

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(institutions)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(eq(institutions.id, existing.id))
        .returning();

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'coe',
        action: 'COE_UPDATED_INSTITUTION_PROFILE',
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Updated institution name/details to ${row.name}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });
      return row;
    });

    res.json({ institution: updated });
  } catch (error) {
    res.status(500).json({ error: 'Unable to update institution configuration.' });
  }
});

export default router;
