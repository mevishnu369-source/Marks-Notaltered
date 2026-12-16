import crypto from 'crypto';
import { Router } from 'express';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  academicYears,
  administrators,
  adminVerificationRecords,
  auditLogs,
  correctionPolicies,
  departments,
  examinationComponents,
  examinationCycles,
  examinations,
  marks,
  marksVersions,
  passwordResetTokens,
  programs,
  resultPublications,
  sections,
  securityEvents,
  semesters,
  studentCorrectionRequests,
  students,
  subjects,
  teacherAssignments,
  teacherCorrectionRecommendations,
  teachers,
  users,
} from '../../db/schema.ts';
import { type AuthRequest, getClientIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { appendAuditLog, recordSecurityEvent } from '../services/auditService.ts';
import { computeMarksIntegrityHash, generateRandomToken, hashPassword, hashToken } from '../services/cryptoService.ts';
import { provisionSubjectExamsInCycle } from '../services/examProvisionService.ts';
import { notifyRole, notifyUser } from '../services/notificationService.ts';

const router = Router();
router.use(requireAuth, requireRole('admin'));
router.param('id', (_req, res, next, val) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val))) {
    return res.status(400).json({ error: 'Invalid resource UUID identifier.' });
  }
  next();
});

function csvSafeCell(val: unknown): string {
  let s = val === null || val === undefined ? '' : String(val);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

router.get('/overview', async (_req: AuthRequest, res) => {
  try {
    const [
      allStudents,
      allTeachers,
      allDepts,
      allPrograms,
      allSubjects,
      allMarks,
      allRecs,
      allCycles,
      allPubs,
      allSecEvents,
      allStuReqs,
    ] = await Promise.all([
      db.select().from(students),
      db.select().from(teachers),
      db.select().from(departments),
      db.select().from(programs),
      db.select().from(subjects),
      db.select().from(marks),
      db.select().from(teacherCorrectionRecommendations),
      db.select().from(examinationCycles),
      db.select().from(resultPublications),
      db.select().from(securityEvents),
      db.select().from(studentCorrectionRequests),
    ]);

    const pendingCorrections = allRecs.filter((r) =>
      ['pending_admin', 'returned_for_info'].includes(r.status)
    ).length;
    const approvedCorrections = allRecs.filter((r) =>
      ['approved', 'coe_approved'].includes(r.status)
    ).length;
    const rejectedCorrections = allRecs.filter((r) =>
      ['rejected', 'coe_rejected'].includes(r.status)
    ).length;
    const incompleteMarks = allMarks.filter((m) => m.approvalState === 'draft').length;
    const activeCycles = allCycles.filter((c) => c.status === 'open' || c.status === 'marks_locked').length;
    const awaitingCoe = allCycles.filter((c) => c.status === 'consolidated').length;
    const publishedResultsCount = allPubs.filter((p) => p.overallResultStatus === 'official_published').length;
    const unresolvedAlerts = allSecEvents.filter((e) => !e.isResolved).length;

    // Chart data: Marks state distribution
    const marksByState = [
      { state: 'Draft', count: allMarks.filter((m) => m.approvalState === 'draft').length },
      { state: 'Finalized', count: allMarks.filter((m) => m.approvalState === 'finalized').length },
      { state: 'Corrected', count: allMarks.filter((m) => m.approvalState === 'corrected').length },
      { state: 'Published', count: allMarks.filter((m) => m.approvalState === 'published').length },
    ];

    const departmentBreakdown = allDepts.map((d) => ({
      department: d.code,
      students: allStudents.filter((s) => s.departmentId === d.id).length,
      teachers: allTeachers.filter((t) => t.departmentId === d.id).length,
      subjects: allSubjects.filter((sub) => sub.departmentId === d.id).length,
    }));

    res.json({
      metrics: {
        totalStudents: allStudents.length,
        totalTeachers: allTeachers.length,
        totalDepartments: allDepts.length,
        totalCourses: allPrograms.length,
        totalSubjects: allSubjects.length,
        totalMarksRecords: allMarks.length,
        pendingCorrectionRequests: pendingCorrections + allStuReqs.filter((r) => r.status === 'submitted').length,
        approvedCorrections,
        rejectedCorrections,
        incompleteMarksSubmissions: incompleteMarks,
        activeExaminationCycles: activeCycles,
        resultsAwaitingCoeApproval: awaitingCoe,
        publishedSemesterResults: publishedResultsCount,
        securityAlerts: unresolvedAlerts,
      },
      charts: {
        marksByState,
        departmentBreakdown,
      },
    });
  } catch (error) {
    console.error('Admin overview error:', error);
    res.status(500).json({ error: 'Unable to load administrator dashboard.' });
  }
});

// Account Management (strictly student & teacher only; NEVER admin or COE)
router.get('/users', async (_req: AuthRequest, res) => {
  try {
    const stuRows = await db
      .select({
        user: users,
        student: students,
        department: departments,
        program: programs,
        academicYear: academicYears,
        semester: semesters,
        section: sections,
      })
      .from(students)
      .innerJoin(users, eq(students.userId, users.id))
      .innerJoin(departments, eq(students.departmentId, departments.id))
      .innerJoin(programs, eq(students.programId, programs.id))
      .innerJoin(academicYears, eq(students.academicYearId, academicYears.id))
      .innerJoin(semesters, eq(students.currentSemesterId, semesters.id))
      .innerJoin(sections, eq(students.sectionId, sections.id))
      .orderBy(desc(users.createdAt));

    const teaRows = await db
      .select({
        user: users,
        teacher: teachers,
        department: departments,
      })
      .from(teachers)
      .innerJoin(users, eq(teachers.userId, users.id))
      .innerJoin(departments, eq(teachers.departmentId, departments.id))
      .orderBy(desc(users.createdAt));

    res.json({
      students: stuRows.map((r) => ({
        userId: r.user.id,
        studentId: r.student.id,
        fullName: r.user.fullName,
        usn: r.student.usn,
        email: r.user.email,
        phone: r.user.phone,
        isActive: r.user.isActive,
        lastLoginAt: r.user.lastLoginAt,
        departmentId: r.department.id,
        departmentName: r.department.name,
        programId: r.program.id,
        programName: r.program.name,
        academicYearId: r.academicYear.id,
        academicYear: r.academicYear.label,
        semesterId: r.semester.id,
        semester: r.semester.label,
        sectionId: r.section.id,
        section: r.section.name,
      })),
      teachers: teaRows.map((r) => ({
        userId: r.user.id,
        teacherId: r.teacher.id,
        fullName: r.user.fullName,
        teacherCode: r.teacher.teacherCode,
        email: r.user.email,
        phone: r.user.phone,
        designation: r.teacher.designation,
        isActive: r.user.isActive,
        mfaEnabled: r.user.mfaEnabled,
        lastLoginAt: r.user.lastLoginAt,
        departmentId: r.department.id,
        departmentName: r.department.name,
      })),
    });
  } catch (error) {
    console.error('Admin list users error:', error);
    res.status(500).json({ error: 'Unable to list student and teacher accounts.' });
  }
});

const createAccountSchema = z.object({
  role: z.enum(['student', 'teacher', 'admin', 'coe']),
  fullName: z.string().trim().min(2).max(120),
  institutionCode: z.string().trim().min(3).max(40),
  email: z.string().trim().email(),
  phone: z.string().trim().max(30).optional(),
  password: z.string().min(8).max(128),
  departmentId: z.string().uuid(),
  programId: z.string().uuid().optional(),
  academicYearId: z.string().uuid().optional(),
  semesterId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  designation: z.string().trim().max(80).optional(),
});

router.post('/users', async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const parsed = createAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid account payload.', issues: parsed.error.issues });
    }
    const data = parsed.data;

    // Hard server-side enforcement: Administrators CANNOT create Admin or COE accounts
    if (data.role === 'coe' || data.role === 'admin') {
      await recordSecurityEvent({
        eventType: 'PRIVILEGE_ESCALATION_BLOCKED',
        severity: 'critical',
        userId: authUser.id,
        actorIdentifier: authUser.institutionCode,
        ipAddress: getClientIp(req),
        description: `Administrator ${authUser.institutionCode} attempted to create a ${data.role.toUpperCase()} account (${data.email}).`,
      });
      return res.status(403).json({
        error: 'Forbidden: Administrators cannot create COE or Administrator accounts.',
      });
    }

    const pwdHash = await hashPassword(data.password);

    const created = await db.transaction(async (tx) => {
      const [userRow] = await tx
        .insert(users)
        .values({
          role: data.role,
          institutionCode: data.institutionCode,
          email: data.email.toLowerCase(),
          fullName: data.fullName,
          phone: data.phone ?? null,
          passwordHash: pwdHash,
          isActive: true,
        })
        .returning();

      if (data.role === 'student') {
        if (!data.programId || !data.academicYearId || !data.semesterId || !data.sectionId) {
          throw new Error('HTTP_400: Program, academic year, semester, and section are required for student accounts.');
        }
        await tx.insert(students).values({
          userId: userRow.id,
          usn: data.institutionCode,
          departmentId: data.departmentId,
          programId: data.programId,
          academicYearId: data.academicYearId,
          currentSemesterId: data.semesterId,
          sectionId: data.sectionId,
        });
      } else {
        await tx.insert(teachers).values({
          userId: userRow.id,
          teacherCode: data.institutionCode,
          departmentId: data.departmentId,
          designation: data.designation || 'Assistant Professor',
        });
      }

      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'admin',
        action: `ADMIN_CREATED_${data.role.toUpperCase()}_ACCOUNT`,
        approvalIdentity: authUser.institutionCode,
        reason: `Provisioned ${data.role} account ${data.institutionCode}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: { targetUserId: userRow.id, institutionCode: data.institutionCode },
      });

      return userRow;
    });

    res.status(201).json({
      user: {
        id: created.id,
        role: created.role,
        institutionCode: created.institutionCode,
        email: created.email,
        fullName: created.fullName,
      },
    });
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.startsWith('HTTP_')) {
      return res.status(Number(msg.slice(5, 8))).json({ error: msg.slice(10) });
    }
    const pgCode = error?.cause?.code ?? error?.code;
    if (msg.includes('unique') || pgCode === '23505') {
      return res.status(409).json({ error: 'An account with this ID or email already exists.' });
    }
    console.error('Admin create user error:', error);
    res.status(500).json({ error: 'Unable to create account.' });
  }
});

router.patch('/users/:id/status', async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const targetId = String(req.params.id);
    const isActive = Boolean(req.body?.isActive);

    const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!target) return res.status(404).json({ error: 'User account not found.' });
    if (target.role === 'coe' || target.role === 'admin') {
      return res.status(403).json({ error: 'Forbidden: Administrators cannot modify COE or Admin accounts.' });
    }

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(users)
        .set({ isActive, updatedAt: new Date() })
        .where(eq(users.id, targetId))
        .returning();

      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'admin',
        action: isActive ? 'ADMIN_ACTIVATED_ACCOUNT' : 'ADMIN_DEACTIVATED_ACCOUNT',
        approvalIdentity: authUser.institutionCode,
        reason: `${isActive ? 'Activated' : 'Deactivated'} ${target.role} ${target.institutionCode}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });

      return row;
    });

    res.json({ user: { id: updated.id, isActive: updated.isActive } });
  } catch (error) {
    console.error('Update user status error:', error);
    res.status(500).json({ error: 'Unable to update account status.' });
  }
});

router.post('/users/:id/trigger-reset', async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const targetId = String(req.params.id);
    const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.role === 'coe' || target.role === 'admin') {
      return res.status(403).json({ error: 'Forbidden: Cannot trigger reset for COE/Admin accounts.' });
    }

    const rawToken = generateRandomToken(24);
    await db.insert(passwordResetTokens).values({
      userId: target.id,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    await db.transaction(async (tx) => {
      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'admin',
        action: 'ADMIN_TRIGGERED_PASSWORD_RESET',
        approvalIdentity: authUser.institutionCode,
        reason: `Triggered single-use password reset token for ${target.institutionCode}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });
      await notifyUser(tx, {
        userId: target.id,
        title: 'Password Reset Initiated',
        message: 'An administrator has issued a time-limited single-use password reset workflow for your account.',
        category: 'system',
      });
    });

    res.json({
      success: true,
      message: 'Single-use password reset token generated.',
      ...(process.env.NODE_ENV !== 'production' ? { devPreviewResetToken: rawToken } : {}),
    });
  } catch (error) {
    console.error('Admin trigger reset error:', error);
    res.status(500).json({ error: 'Unable to trigger password reset.' });
  }
});

// Academic Management
router.get('/academics', async (_req: AuthRequest, res) => {
  try {
    const [depts, progs, subs, years, sems, secs, assigns, cycles] = await Promise.all([
      db.select().from(departments),
      db.select().from(programs),
      db.select().from(subjects),
      db.select().from(academicYears).orderBy(asc(academicYears.label)),
      db.select().from(semesters).orderBy(asc(semesters.number)),
      db
        .select({
          section: sections,
          department: departments,
          program: programs,
          semester: semesters,
        })
        .from(sections)
        .innerJoin(departments, eq(sections.departmentId, departments.id))
        .innerJoin(programs, eq(sections.programId, programs.id))
        .innerJoin(semesters, eq(sections.semesterId, semesters.id))
        .orderBy(asc(departments.code), asc(semesters.number), asc(sections.name)),
      db
        .select({
          assignment: teacherAssignments,
          teacher: teachers,
          teacherUser: users,
          subject: subjects,
          section: sections,
          semester: semesters,
          academicYear: academicYears,
        })
        .from(teacherAssignments)
        .innerJoin(teachers, eq(teacherAssignments.teacherId, teachers.id))
        .innerJoin(users, eq(teachers.userId, users.id))
        .innerJoin(subjects, eq(teacherAssignments.subjectId, subjects.id))
        .innerJoin(sections, eq(teacherAssignments.sectionId, sections.id))
        .innerJoin(semesters, eq(teacherAssignments.semesterId, semesters.id))
        .innerJoin(academicYears, eq(teacherAssignments.academicYearId, academicYears.id)),
      db.select().from(examinationCycles),
    ]);

    res.json({
      departments: depts,
      programs: progs,
      subjects: subs,
      academicYears: years,
      semesters: sems,
      sections: secs.map((s) => ({
        id: s.section.id,
        name: s.section.name,
        departmentId: s.section.departmentId,
        departmentCode: s.department.code,
        programId: s.section.programId,
        programCode: s.program.code,
        semesterId: s.section.semesterId,
        semesterNumber: s.semester.number,
        semesterLabel: s.semester.label,
        createdAt: s.section.createdAt,
      })),
      teacherAssignments: assigns.map((a) => ({
        id: a.assignment.id,
        teacherId: a.teacher.id,
        teacherCode: a.teacher.teacherCode,
        teacherName: a.teacherUser.fullName,
        subjectCode: a.subject.code,
        subjectName: a.subject.name,
        sectionName: a.section.name,
        semesterLabel: a.semester.label,
        academicYearLabel: a.academicYear.label,
        isActive: a.assignment.isActive,
      })),
      examinationCycles: cycles,
    });
  } catch (error) {
    console.error('Admin academics fetch error:', error);
    res.status(500).json({ error: 'Unable to fetch academic records.' });
  }
});

router.post('/academics/departments', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      code: z.string().trim().min(2).max(16),
      name: z.string().trim().min(3).max(120),
      headName: z.string().trim().max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid department details.' });

    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(departments)
        .values({
          code: parsed.data.code.toUpperCase(),
          name: parsed.data.name,
          headName: parsed.data.headName ?? null,
        })
        .returning();
      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'admin',
        action: 'ACADEMIC_DEPARTMENT_CREATED',
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Created department ${row.code} (${row.name})`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });
      return row;
    });
    res.status(201).json({ department: created });
  } catch (error: any) {
    if ((error?.cause?.code ?? error?.code) === '23505') return res.status(409).json({ error: 'Department code already exists.' });
    res.status(500).json({ error: 'Unable to create department.' });
  }
});

router.post('/academics/subjects', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      departmentId: z.string().uuid(),
      programId: z.string().uuid(),
      code: z.string().trim().min(2).max(20),
      name: z.string().trim().min(3).max(120),
      credits: z.number().int().min(1).max(10),
      semesterNumber: z.number().int().min(1).max(10),
      internalWeightage: z.number().int().min(0).max(100).default(40),
      externalWeightage: z.number().int().min(0).max(100).default(60),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || parsed.data.internalWeightage + parsed.data.externalWeightage !== 100) {
      return res.status(400).json({ error: 'Invalid subject details or weightages do not sum to 100.' });
    }

    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(subjects)
        .values({
          ...parsed.data,
          code: parsed.data.code.toUpperCase(),
        })
        .returning();
      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'admin',
        action: 'ACADEMIC_SUBJECT_CREATED',
        subjectId: row.id,
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Created subject ${row.code} (${row.name})`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });
      return row;
    });
    res.status(201).json({ subject: created });
  } catch (error: any) {
    if ((error?.cause?.code ?? error?.code) === '23505') return res.status(409).json({ error: 'Subject code already exists.' });
    res.status(500).json({ error: 'Unable to create subject.' });
  }
});

router.post('/academics/assignments', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      teacherId: z.string().uuid(),
      subjectId: z.string().uuid(),
      sectionId: z.string().uuid(),
      academicYearId: z.string().uuid(),
      semesterId: z.string().uuid(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid teacher assignment parameters.' });

    const created = await db.transaction(async (tx) => {
      const [row] = await tx.insert(teacherAssignments).values(parsed.data).returning();

      const [subj] = await tx.select().from(subjects).where(eq(subjects.id, parsed.data.subjectId)).limit(1);
      const openCycles = await tx
        .select()
        .from(examinationCycles)
        .where(
          and(
            eq(examinationCycles.academicYearId, parsed.data.academicYearId),
            eq(examinationCycles.semesterId, parsed.data.semesterId),
            eq(examinationCycles.status, 'open')
          )
        );
      if (subj) {
        for (const openCycle of openCycles) {
          await provisionSubjectExamsInCycle(tx, {
            cycleId: openCycle.id,
            subjectId: subj.id,
            subjectCode: subj.code,
            iaDeadline: openCycle.iaDeadline,
            eseDeadline: openCycle.eseDeadline,
            isLocked: false,
          });
        }
      }

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'admin',
        action: 'TEACHER_ASSIGNMENT_CREATED',
        subjectId: row.subjectId,
        approvalIdentity: req.authUser!.institutionCode,
        reason: `Assigned teacher ${row.teacherId} to subject ${row.subjectId} section ${row.sectionId}`,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });
      return row;
    });
    res.status(201).json({ assignment: created });
  } catch (error: any) {
    if ((error?.cause?.code ?? error?.code) === '23505') return res.status(409).json({ error: 'This teacher assignment already exists.' });
    res.status(500).json({ error: 'Unable to assign teacher.' });
  }
});

// Correction Management Dashboard
router.get('/corrections', async (_req: AuthRequest, res) => {
  try {
    const [activePolicy] = await db
      .select()
      .from(correctionPolicies)
      .where(eq(correctionPolicies.status, 'active'))
      .orderBy(desc(correctionPolicies.createdAt))
      .limit(1);
    const maxAttempts = activePolicy?.maxTeacherAttempts ?? 2;

    const recs = await db
      .select({
        rec: teacherCorrectionRecommendations,
        teacher: teachers,
        teacherUser: users,
        student: students,
        mark: marks,
        subject: subjects,
        component: examinationComponents,
        department: departments,
      })
      .from(teacherCorrectionRecommendations)
      .innerJoin(teachers, eq(teacherCorrectionRecommendations.teacherId, teachers.id))
      .innerJoin(users, eq(teachers.userId, users.id))
      .innerJoin(students, eq(teacherCorrectionRecommendations.studentId, students.id))
      .innerJoin(marks, eq(teacherCorrectionRecommendations.marksId, marks.id))
      .innerJoin(subjects, eq(marks.subjectId, subjects.id))
      .innerJoin(examinationComponents, eq(marks.componentId, examinationComponents.id))
      .innerJoin(departments, eq(students.departmentId, departments.id))
      .orderBy(desc(teacherCorrectionRecommendations.createdAt));

    const studentUsers = await db.select().from(users).where(eq(users.role, 'student'));
    const studentNameMap = new Map(studentUsers.map((u) => [u.id, u.fullName]));

    const adminVerifs = await db.select().from(adminVerificationRecords).orderBy(desc(adminVerificationRecords.createdAt));

    const attemptTotals: Record<string, number> = {};
    for (const r of recs) {
      if (r.rec.status !== 'blocked_limit') {
        attemptTotals[r.rec.marksId] = (attemptTotals[r.rec.marksId] || 0) + 1;
      }
    }

    res.json({
      policy: activePolicy || null,
      recommendations: recs.map((r) => {
        const used = attemptTotals[r.rec.marksId] || r.rec.attemptNumber;
        return {
          ...r.rec,
          teacherCode: r.teacher.teacherCode,
          teacherName: r.teacherUser.fullName,
          studentUsn: r.student.usn,
          studentName: studentNameMap.get(r.student.userId) || r.student.usn,
          departmentName: r.department.name,
          subjectCode: r.subject.code,
          subjectName: r.subject.name,
          componentName: r.component.name,
          attemptsUsed: used,
          attemptsRemaining: Math.max(0, maxAttempts - used),
          verificationHistory: adminVerifs.filter((v) => v.recommendationId === r.rec.id),
        };
      }),
    });
  } catch (error) {
    console.error('Admin corrections fetch error:', error);
    res.status(500).json({ error: 'Unable to load correction recommendations.' });
  }
});

const adminActionSchema = z.object({
  action: z.enum(['verify', 'request_info', 'approve_routine', 'reject', 'escalate_to_coe']),
  remarks: z.string().trim().min(5).max(1000),
});

router.post('/corrections/:id/action', async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const recId = String(req.params.id);
    const parsed = adminActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid action and administrative remarks (min 5 chars) are required.' });
    }
    const { action, remarks } = parsed.data;

    const result = await db.transaction(async (tx) => {
      const [rec] = await tx
        .select()
        .from(teacherCorrectionRecommendations)
        .where(eq(teacherCorrectionRecommendations.id, recId))
        .limit(1);
      if (!rec) throw new Error('HTTP_404: Correction recommendation not found.');

      const [teacherRow] = await tx.select().from(teachers).where(eq(teachers.id, rec.teacherId)).limit(1);
      if (teacherRow && teacherRow.userId === authUser.id) {
        throw new Error('HTTP_403: Administrators cannot approve their own correction recommendations.');
      }

      if (!['pending_admin', 'returned_for_info'].includes(rec.status)) {
        throw new Error(`HTTP_409: Recommendation is already in "${rec.status}" state.`);
      }

      await tx.execute(sql`SELECT id FROM marks WHERE id = ${rec.marksId} FOR UPDATE`);
      const [mark] = await tx.select().from(marks).where(eq(marks.id, rec.marksId)).limit(1);
      if (!mark) throw new Error('HTTP_404: Target marks record not found.');

      const [activePolicy] = await tx
        .select()
        .from(correctionPolicies)
        .where(eq(correctionPolicies.status, 'active'))
        .orderBy(desc(correctionPolicies.createdAt))
        .limit(1);

      const [stu] = await tx.select().from(students).where(eq(students.id, rec.studentId)).limit(1);

      if (action === 'approve_routine') {
        if (rec.isPostPublication || mark.approvalState === 'published') {
          throw new Error(
            'HTTP_403: Post-publication corrections cannot be approved by Administrators. Escalate to COE.'
          );
        }
        if (!(activePolicy?.allowAdminRoutinePrePubApproval ?? true)) {
          throw new Error('HTTP_403: Institutional policy requires COE approval for all corrections. Escalate to COE.');
        }
        if (rec.flaggedForAdditionalReview) {
          throw new Error(
            'HTTP_403: Recommendations flagged for additional review ("Other" reason) must be escalated to COE.'
          );
        }

        const now = new Date();
        const nextVersion = mark.currentVersion + 1;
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
          approvalState: 'corrected',
          finalizedAtIso: now.toISOString(),
        });

        await tx
          .update(marks)
          .set({
            marksObtained: rec.proposedMarks,
            approvalState: 'corrected',
            currentVersion: nextVersion,
            previousHash: mark.integrityHash,
            integrityHash: newHash,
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
          approvalState: 'corrected',
          enteredByUserId: teacherRow?.userId || mark.enteredByUserId,
          approvedByUserId: authUser.id,
          changeReason: `${rec.reasonCode}: ${rec.explanation} | Admin Remarks: ${remarks}`,
          integrityHash: newHash,
          previousHash: mark.integrityHash,
          isPostPublication: false,
          finalizedAt: now,
        });

        await tx
          .update(teacherCorrectionRecommendations)
          .set({ status: 'approved', updatedAt: now })
          .where(eq(teacherCorrectionRecommendations.id, rec.id));

        await tx.insert(adminVerificationRecords).values({
          recommendationId: rec.id,
          adminUserId: authUser.id,
          decision: 'approved_routine',
          remarks,
        });

        if (rec.studentRequestId) {
          await tx
            .update(studentCorrectionRequests)
            .set({ status: 'approved', reviewerComment: remarks, updatedAt: now })
            .where(eq(studentCorrectionRequests.id, rec.studentRequestId));
        }

        await appendAuditLog(tx, {
          userId: authUser.id,
          userRole: 'admin',
          action: 'ADMIN_APPROVED_ROUTINE_CORRECTION',
          studentId: mark.studentId,
          subjectId: mark.subjectId,
          examinationId: mark.examinationId,
          oldMarks: mark.marksObtained,
          newMarks: rec.proposedMarks,
          reason: remarks,
          approvalIdentity: authUser.institutionCode,
          previousRecordHash: mark.integrityHash,
          newRecordHash: newHash,
          requestId: req.requestId || crypto.randomUUID(),
          ipOrSessionRef: getClientIp(req),
          details: { recommendationId: rec.id, newVersion: nextVersion },
        });

        if (stu) {
          await notifyUser(tx, {
            userId: stu.userId,
            title: 'Marks Correction Approved',
            message: `Your marks correction (${mark.marksObtained} -> ${rec.proposedMarks}) has been verified and approved (v${nextVersion}).`,
            category: 'correction',
          });
        }
        if (teacherRow) {
          await notifyUser(tx, {
            userId: teacherRow.userId,
            title: 'Correction Recommendation Approved',
            message: `Administrator approved your correction recommendation for USN ${stu?.usn || ''}.`,
            category: 'correction',
          });
        }

        return { status: 'approved', newVersion: nextVersion, newHash };
      }

      // Non-approval actions: verify, request_info, reject, escalate_to_coe
      const decisionMap: Record<string, { recStatus: string; verifDecision: string; stuStatus?: string }> = {
        verify: { recStatus: 'pending_admin', verifDecision: 'verified' },
        request_info: { recStatus: 'returned_for_info', verifDecision: 'requested_info', stuStatus: 'returned_for_info' },
        reject: { recStatus: 'rejected', verifDecision: 'rejected', stuStatus: 'rejected' },
        escalate_to_coe: { recStatus: 'escalated_to_coe', verifDecision: 'escalated_to_coe', stuStatus: 'escalated_to_coe' },
      };

      const cfg = decisionMap[action];
      await tx
        .update(teacherCorrectionRecommendations)
        .set({ status: cfg.recStatus, updatedAt: new Date() })
        .where(eq(teacherCorrectionRecommendations.id, rec.id));

      await tx.insert(adminVerificationRecords).values({
        recommendationId: rec.id,
        adminUserId: authUser.id,
        decision: cfg.verifDecision,
        remarks,
      });

      if (rec.studentRequestId && cfg.stuStatus) {
        await tx
          .update(studentCorrectionRequests)
          .set({ status: cfg.stuStatus, reviewerComment: remarks, updatedAt: new Date() })
          .where(eq(studentCorrectionRequests.id, rec.studentRequestId));
      }

      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'admin',
        action: `ADMIN_${action.toUpperCase()}_CORRECTION`,
        studentId: mark.studentId,
        subjectId: mark.subjectId,
        examinationId: mark.examinationId,
        oldMarks: mark.marksObtained,
        newMarks: rec.proposedMarks,
        reason: remarks,
        approvalIdentity: authUser.institutionCode,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });

      if (action === 'escalate_to_coe') {
        await notifyRole(tx, 'coe', {
          title: 'Correction Escalated to COE',
          message: `Administrator ${authUser.institutionCode} escalated correction recommendation (${stu?.usn || ''}) to COE: ${remarks}`,
          category: 'correction',
        });
      }
      if (teacherRow) {
        await notifyUser(tx, {
          userId: teacherRow.userId,
          title: `Correction Recommendation: ${action.replace(/_/g, ' ')}`,
          message: `Admin remarks: ${remarks}`,
          category: 'correction',
        });
      }
      if (stu && cfg.stuStatus) {
        await notifyUser(tx, {
          userId: stu.userId,
          title: 'Correction Request Status Updated',
          message: `Your correction request status is now "${cfg.stuStatus.replace(/_/g, ' ')}".`,
          category: 'correction',
        });
      }

      return { status: cfg.recStatus };
    });

    res.json(result);
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.startsWith('HTTP_')) {
      return res.status(Number(msg.slice(5, 8))).json({ error: msg.slice(10) });
    }
    console.error('Admin correction action error:', error);
    res.status(500).json({ error: 'Unable to process correction action.' });
  }
});

// Policy proposal (requires COE approval before becoming active)
router.get('/policies', async (_req: AuthRequest, res) => {
  try {
    const policies = await db.select().from(correctionPolicies).orderBy(desc(correctionPolicies.createdAt));
    res.json({ policies });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load correction policies.' });
  }
});

router.post('/policies/propose', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      maxTeacherAttempts: z.number().int().min(1).max(10),
      maxStudentRequestsPerComponent: z.number().int().min(1).max(5),
      requireAttachmentForPostPub: z.boolean(),
      requireAdditionalReviewForOther: z.boolean(),
      allowAdminRoutinePrePubApproval: z.boolean(),
      changeReason: z.string().trim().min(10).max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid policy proposal parameters.' });

    const [active] = await db
      .select()
      .from(correctionPolicies)
      .where(eq(correctionPolicies.status, 'active'))
      .orderBy(desc(correctionPolicies.createdAt))
      .limit(1);

    const proposed = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(correctionPolicies)
        .values({
          ...parsed.data,
          allowedReasons: active?.allowedReasons || [
            'Incorrect Marks Entry',
            'Calculation Error',
            'Data Entry Mistake',
            'Incorrect Student Record Mapping',
            'Incorrect Assessment Component',
            'Marks Entered for the Wrong Student',
            'Marks Verification Error',
            'Revaluation / Rechecking Request',
            'Other',
          ],
          proposedByAdminId: req.authUser!.id,
          status: 'pending_coe_approval',
        })
        .returning();

      await appendAuditLog(tx, {
        userId: req.authUser!.id,
        userRole: 'admin',
        action: 'POLICY_CHANGE_PROPOSED',
        approvalIdentity: req.authUser!.institutionCode,
        reason: parsed.data.changeReason,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: { oldPolicy: active, proposedPolicy: row },
      });

      await notifyRole(tx, 'coe', {
        title: 'Correction Policy Change Proposed',
        message: `Administrator ${req.authUser!.institutionCode} proposed an updated correction policy awaiting COE approval.`,
        category: 'system',
      });

      return row;
    });

    res.status(201).json({ policy: proposed });
  } catch (error) {
    console.error('Propose policy error:', error);
    res.status(500).json({ error: 'Unable to propose policy change.' });
  }
});

// Disabled by default per spec Section 2.3 & 19
router.post('/publish-results', async (req: AuthRequest, res) => {
  const authUser = req.authUser!;
  if (!authUser.canPublishResults) {
    await recordSecurityEvent({
      eventType: 'ADMIN_UNAUTHORIZED_PUBLISH_ATTEMPT',
      severity: 'critical',
      userId: authUser.id,
      actorIdentifier: authUser.institutionCode,
      ipAddress: getClientIp(req),
      description: `Administrator ${authUser.institutionCode} attempted official result publication without COE-granted permission.`,
    });
    return res.status(403).json({
      error: 'Forbidden: Administrators cannot publish official semester results unless explicitly granted permission by the COE.',
    });
  }
  res.status(400).json({ error: 'Use COE consolidation and publication workflow.' });
});

// Authorized CSV Report Export
router.get('/reports/export.csv', async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        usn: students.usn,
        studentName: users.fullName,
        subjectCode: subjects.code,
        subjectName: subjects.name,
        componentName: examinationComponents.name,
        marksObtained: marks.marksObtained,
        maxMarks: marks.maxMarks,
        attendanceStatus: marks.attendanceStatus,
        approvalState: marks.approvalState,
        version: marks.currentVersion,
        integrityHash: marks.integrityHash,
      })
      .from(marks)
      .innerJoin(students, eq(marks.studentId, students.id))
      .innerJoin(users, eq(students.userId, users.id))
      .innerJoin(subjects, eq(marks.subjectId, subjects.id))
      .innerJoin(examinationComponents, eq(marks.componentId, examinationComponents.id))
      .orderBy(students.usn, subjects.code);

    const header = [
      'USN',
      'Student Name',
      'Subject Code',
      'Subject Name',
      'Component',
      'Marks Obtained',
      'Max Marks',
      'Attendance',
      'State',
      'Version',
      'SHA-256 Integrity Hash',
    ].join(',');

    const lines = rows.map((r) =>
      [
        csvSafeCell(r.usn),
        csvSafeCell(r.studentName),
        csvSafeCell(r.subjectCode),
        csvSafeCell(r.subjectName),
        csvSafeCell(r.componentName),
        csvSafeCell(r.marksObtained),
        csvSafeCell(r.maxMarks),
        csvSafeCell(r.attendanceStatus),
        csvSafeCell(r.approvalState),
        csvSafeCell(r.version),
        csvSafeCell(r.integrityHash || 'DRAFT'),
      ].join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="bms-academic-marks-report.csv"');
    res.send([header, ...lines].join('\n'));
  } catch (error) {
    console.error('CSV export error:', error);
    res.status(500).json({ error: 'Unable to export CSV report.' });
  }
});

export default router;
