import crypto from 'crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  academicYears,
  correctionPolicies,
  departments,
  digitalSignatures,
  examinationComponents,
  examinationCycles,
  examinations,
  gradingRules,
  institutions,
  marks,
  programs,
  resultPublications,
  sections,
  semesters,
  studentCorrectionRequests,
  students,
  subjects,
  teacherAssignments,
  teachers,
  users,
} from '../../db/schema.ts';
import { type AuthRequest, getClientIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { appendAuditLog, recordSecurityEvent } from '../services/auditService.ts';
import { notifyUser } from '../services/notificationService.ts';
import { generateMarksheetPdfBuffer } from '../services/pdfService.ts';

const router = Router();
router.use(requireAuth, requireRole('student'));
router.param('id', (_req, res, next, val) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val))) {
    return res.status(400).json({ error: 'Invalid resource UUID identifier.' });
  }
  next();
});

const correctionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many correction requests submitted. Please try again later.' },
});

function computeLetterGrade(
  percentage: number,
  scale: Array<{ minPercent: number; maxPercent: number; grade: string; gradePoint: number }>
) {
  for (const band of scale) {
    if (percentage >= band.minPercent && percentage <= band.maxPercent) {
      return { grade: band.grade, gradePoint: band.gradePoint };
    }
  }
  return { grade: percentage >= 40 ? 'P' : 'F', gradePoint: percentage >= 40 ? 4 : 0 };
}

router.get('/overview', async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const [stuRow] = await db
      .select({
        student: students,
        user: users,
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
      .where(eq(students.userId, authUser.id))
      .limit(1);

    if (!stuRow) return res.status(404).json({ error: 'Student academic profile not found.' });

    // Students NEVER see draft/unpublished marks
    const visibleMarks = await db
      .select({
        mark: marks,
        subject: subjects,
        component: examinationComponents,
        exam: examinations,
        cycle: examinationCycles,
        academicYear: academicYears,
        semester: semesters,
      })
      .from(marks)
      .innerJoin(subjects, eq(marks.subjectId, subjects.id))
      .innerJoin(examinationComponents, eq(marks.componentId, examinationComponents.id))
      .innerJoin(examinations, eq(marks.examinationId, examinations.id))
      .innerJoin(examinationCycles, eq(examinations.examinationCycleId, examinationCycles.id))
      .innerJoin(academicYears, eq(marks.academicYearId, academicYears.id))
      .innerJoin(semesters, eq(marks.semesterId, semesters.id))
      .where(
        and(
          eq(marks.studentId, stuRow.student.id),
          inArray(marks.approvalState, ['finalized', 'corrected', 'published'])
        )
      )
      .orderBy(desc(marks.updatedAt));

    const publications = await db
      .select({
        pub: resultPublications,
        academicYear: academicYears,
        semester: semesters,
      })
      .from(resultPublications)
      .innerJoin(academicYears, eq(resultPublications.academicYearId, academicYears.id))
      .innerJoin(semesters, eq(resultPublications.semesterId, semesters.id))
      .where(eq(resultPublications.studentId, stuRow.student.id))
      .orderBy(desc(resultPublications.publishedAt));

    const requests = await db
      .select({
        request: studentCorrectionRequests,
        subject: subjects,
        component: examinationComponents,
      })
      .from(studentCorrectionRequests)
      .innerJoin(subjects, eq(studentCorrectionRequests.subjectId, subjects.id))
      .innerJoin(examinationComponents, eq(studentCorrectionRequests.componentId, examinationComponents.id))
      .where(eq(studentCorrectionRequests.studentId, stuRow.student.id))
      .orderBy(desc(studentCorrectionRequests.createdAt));

    const [activePolicy] = await db
      .select()
      .from(correctionPolicies)
      .where(eq(correctionPolicies.status, 'active'))
      .orderBy(desc(correctionPolicies.createdAt))
      .limit(1);

    const [activeGrading] = await db
      .select()
      .from(gradingRules)
      .where(eq(gradingRules.isActive, true))
      .orderBy(desc(gradingRules.createdAt))
      .limit(1);

    const allYears = await db.select().from(academicYears).orderBy(asc(academicYears.label));
    const allSemesters = await db.select().from(semesters).orderBy(asc(semesters.number));

    // Subject-wise summary calculation
    const subjectGroups = new Map<
      string,
      {
        subjectId: string;
        subjectCode: string;
        subjectName: string;
        credits: number;
        semesterId: string;
        semesterLabel: string;
        academicYearId: string;
        academicYearLabel: string;
        components: Array<any>;
        obtained: number;
        max: number;
        hasPublished: boolean;
        hasAbsent: boolean;
        hasWithheld: boolean;
        hasMalpractice: boolean;
      }
    >();

    for (const row of visibleMarks) {
      // Never expose end-semester marks before cycle is published
      if (row.component.componentKey === 'ese' && row.mark.approvalState !== 'published') {
        continue;
      }

      const key = `${row.subject.id}:${row.semester.id}`;
      if (!subjectGroups.has(key)) {
        subjectGroups.set(key, {
          subjectId: row.subject.id,
          subjectCode: row.subject.code,
          subjectName: row.subject.name,
          credits: row.subject.credits,
          semesterId: row.semester.id,
          semesterLabel: row.semester.label,
          academicYearId: row.academicYear.id,
          academicYearLabel: row.academicYear.label,
          components: [],
          obtained: 0,
          max: 0,
          hasPublished: false,
          hasAbsent: false,
          hasWithheld: false,
          hasMalpractice: false,
        });
      }
      const g = subjectGroups.get(key)!;
      g.components.push({
        marksId: row.mark.id,
        componentId: row.component.id,
        componentKey: row.component.componentKey,
        componentName: row.component.name,
        marksObtained: row.mark.marksObtained,
        maxMarks: row.mark.maxMarks,
        attendanceStatus: row.mark.attendanceStatus,
        approvalState: row.mark.approvalState,
        currentVersion: row.mark.currentVersion,
        integrityHash: row.mark.integrityHash,
        cycleType: row.cycle.cycleType,
        revaluationOpenAt: row.cycle.revaluationOpenAt,
        revaluationCloseAt: row.cycle.revaluationCloseAt,
      });
      g.obtained += row.mark.marksObtained;
      g.max += row.mark.maxMarks;
      if (row.mark.approvalState === 'published') g.hasPublished = true;
      if (row.mark.attendanceStatus === 'absent') g.hasAbsent = true;
      if (row.mark.attendanceStatus === 'withheld') g.hasWithheld = true;
      if (row.mark.attendanceStatus === 'malpractice') g.hasMalpractice = true;
    }

    const gradeScale = activeGrading?.gradeScale || [];
    const subjectSummaries = Array.from(subjectGroups.values()).map((g) => {
      const pct = g.max > 0 ? (g.obtained / g.max) * 100 : 0;
      const { grade, gradePoint } = computeLetterGrade(pct, gradeScale);
      let resultStatus = g.hasPublished ? 'official_published' : 'provisional';
      if (g.hasMalpractice) resultStatus = 'malpractice_review';
      else if (g.hasWithheld) resultStatus = 'withheld';
      else if (g.hasAbsent) resultStatus = 'absent';

      return {
        ...g,
        percentage: Number(pct.toFixed(2)),
        grade,
        gradePoint,
        resultStatus,
      };
    });

    res.json({
      profile: {
        id: stuRow.student.id,
        fullName: stuRow.user.fullName,
        usn: stuRow.student.usn,
        email: stuRow.user.email,
        phone: stuRow.user.phone,
        departmentName: stuRow.department.name,
        departmentCode: stuRow.department.code,
        programName: stuRow.program.name,
        academicYear: stuRow.academicYear.label,
        academicYearId: stuRow.academicYear.id,
        currentSemester: stuRow.semester.label,
        currentSemesterId: stuRow.semester.id,
        section: stuRow.section.name,
        enrollmentStatus: stuRow.student.enrollmentStatus,
      },
      academicYears: allYears,
      semesters: allSemesters,
      subjectSummaries,
      publications: publications.map((p) => ({
        ...p.pub,
        academicYearLabel: p.academicYear.label,
        semesterLabel: p.semester.label,
      })),
      correctionRequests: requests.map((r) => ({
        ...r.request,
        subjectCode: r.subject.code,
        subjectName: r.subject.name,
        componentName: r.component.name,
      })),
      policy: activePolicy || null,
    });
  } catch (error) {
    console.error('Student overview error:', error);
    res.status(500).json({ error: 'Unable to load student dashboard.' });
  }
});

const correctionReqSchema = z.object({
  marksId: z.string().uuid(),
  claimedMarks: z.number().min(0).optional(),
  reasonCode: z.string().trim().min(2).max(100),
  explanation: z.string().trim().min(10).max(1500),
  attachmentId: z.string().uuid().optional(),
});

router.post('/correction-requests', correctionLimiter, async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const parsed = correctionReqSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid correction request details. Provide a reason and explanation (min 10 characters).',
        issues: parsed.error.issues,
      });
    }

    const { marksId, claimedMarks, reasonCode, explanation, attachmentId } = parsed.data;

    const [stu] = await db.select().from(students).where(eq(students.userId, authUser.id)).limit(1);
    if (!stu) return res.status(404).json({ error: 'Student profile not found.' });

    const [markRow] = await db
      .select({
        mark: marks,
        component: examinationComponents,
        exam: examinations,
        cycle: examinationCycles,
        subject: subjects,
      })
      .from(marks)
      .innerJoin(examinationComponents, eq(marks.componentId, examinationComponents.id))
      .innerJoin(examinations, eq(marks.examinationId, examinations.id))
      .innerJoin(examinationCycles, eq(examinations.examinationCycleId, examinationCycles.id))
      .innerJoin(subjects, eq(marks.subjectId, subjects.id))
      .where(eq(marks.id, marksId))
      .limit(1);

    if (!markRow) return res.status(404).json({ error: 'Marks record not found.' });

    // Strict ownership enforcement (IDOR protection)
    if (markRow.mark.studentId !== stu.id) {
      await recordSecurityEvent({
        eventType: 'IDOR_STUDENT_CORRECTION_ATTEMPT',
        severity: 'critical',
        userId: authUser.id,
        actorIdentifier: authUser.institutionCode,
        ipAddress: getClientIp(req),
        description: `Student ${stu.usn} attempted to submit correction request on another student's marksId ${marksId}.`,
      });
      return res.status(403).json({ error: 'Forbidden: You may only submit requests for your own marks.' });
    }

    if (!['finalized', 'corrected', 'published'].includes(markRow.mark.approvalState)) {
      return res.status(400).json({ error: 'Correction requests can only be filed for finalized or published marks.' });
    }

    if (claimedMarks !== undefined && claimedMarks > markRow.mark.maxMarks) {
      return res.status(400).json({
        error: `Claimed marks (${claimedMarks}) cannot exceed component maximum marks (${markRow.mark.maxMarks}).`,
      });
    }

    // Check revaluation request window
    const now = new Date();
    if (now < markRow.cycle.revaluationOpenAt || now > markRow.cycle.revaluationCloseAt) {
      return res.status(400).json({
        error: 'The correction/revaluation request window for this examination cycle is currently closed.',
      });
    }

    const [activePolicy] = await db
      .select()
      .from(correctionPolicies)
      .where(eq(correctionPolicies.status, 'active'))
      .orderBy(desc(correctionPolicies.createdAt))
      .limit(1);

    const maxStudentReq = activePolicy?.maxStudentRequestsPerComponent ?? 1;
    const allowedReasons = activePolicy?.allowedReasons ?? [];
    if (allowedReasons.length > 0 && !allowedReasons.includes(reasonCode)) {
      return res.status(400).json({ error: 'Selected reason is not in the institutional predefined reason list.' });
    }

    // Separate student revaluation limit check
    const existingReqs = await db
      .select()
      .from(studentCorrectionRequests)
      .where(
        and(
          eq(studentCorrectionRequests.studentId, stu.id),
          eq(studentCorrectionRequests.marksId, marksId)
        )
      );

    if (existingReqs.length >= maxStudentReq) {
      return res.status(409).json({
        error: `Student revaluation limit reached: maximum ${maxStudentReq} request(s) permitted per examination component.`,
      });
    }

    // Find assigned teacher for student's section & subject
    const [assignment] = await db
      .select({ teacher: teachers, teacherUser: users })
      .from(teacherAssignments)
      .innerJoin(teachers, eq(teacherAssignments.teacherId, teachers.id))
      .innerJoin(users, eq(teachers.userId, users.id))
      .where(
        and(
          eq(teacherAssignments.subjectId, markRow.mark.subjectId),
          eq(teacherAssignments.sectionId, stu.sectionId),
          eq(teacherAssignments.academicYearId, markRow.mark.academicYearId),
          eq(teacherAssignments.semesterId, markRow.mark.semesterId),
          eq(teacherAssignments.isActive, true)
        )
      )
      .limit(1);

    const isPostPub = markRow.mark.approvalState === 'published';
    const initialStatus = isPostPub ? 'awaiting_post_publication_review' : 'submitted';

    const created = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(studentCorrectionRequests)
        .values({
          studentId: stu.id,
          marksId: markRow.mark.id,
          subjectId: markRow.mark.subjectId,
          componentId: markRow.mark.componentId,
          assignedTeacherId: assignment?.teacher.id ?? null,
          existingMarks: markRow.mark.marksObtained,
          claimedMarks: claimedMarks ?? null,
          reasonCode,
          explanation,
          attachmentId: attachmentId ?? null,
          status: initialStatus,
          isPostPublication: isPostPub,
        })
        .returning();

      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'student',
        action: 'STUDENT_CORRECTION_REQUEST_SUBMITTED',
        studentId: stu.id,
        subjectId: markRow.mark.subjectId,
        examinationId: markRow.mark.examinationId,
        oldMarks: markRow.mark.marksObtained,
        newMarks: claimedMarks ?? null,
        reason: `${reasonCode}: ${explanation}`,
        approvalIdentity: stu.usn,
        previousRecordHash: markRow.mark.integrityHash,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: { requestId: inserted.id, isPostPublication: isPostPub },
      });

      await notifyUser(tx, {
        userId: authUser.id,
        title: 'Correction Request Submitted',
        message: `Your correction request for ${markRow.subject.code} (${markRow.component.name}) has been submitted and routed for review.`,
        category: 'correction',
        relatedEntityType: 'student_correction_request',
        relatedEntityId: inserted.id,
      });

      if (assignment?.teacherUser) {
        await notifyUser(tx, {
          userId: assignment.teacherUser.id,
          title: 'Student Correction Request Assigned',
          message: `${authUser.fullName} (${stu.usn}) requested correction for ${markRow.subject.code} · ${markRow.component.name}.`,
          category: 'correction',
          relatedEntityType: 'student_correction_request',
          relatedEntityId: inserted.id,
        });
      }

      return inserted;
    });

    res.status(201).json({ request: created });
  } catch (error) {
    console.error('Submit student correction error:', error);
    res.status(500).json({ error: 'Failed to submit correction request.' });
  }
});

router.get('/marksheets/:id/pdf', async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const pubId = String(req.params.id);

    const [stu] = await db
      .select({
        student: students,
        user: users,
        department: departments,
        program: programs,
      })
      .from(students)
      .innerJoin(users, eq(students.userId, users.id))
      .innerJoin(departments, eq(students.departmentId, departments.id))
      .innerJoin(programs, eq(students.programId, programs.id))
      .where(eq(students.userId, authUser.id))
      .limit(1);

    if (!stu) return res.status(404).json({ error: 'Student profile not found.' });

    const [pubRow] = await db
      .select({
        pub: resultPublications,
        ay: academicYears,
        sem: semesters,
      })
      .from(resultPublications)
      .innerJoin(academicYears, eq(resultPublications.academicYearId, academicYears.id))
      .innerJoin(semesters, eq(resultPublications.semesterId, semesters.id))
      .where(eq(resultPublications.id, pubId))
      .limit(1);

    if (!pubRow) return res.status(404).json({ error: 'Marksheet not found.' });
    if (pubRow.pub.studentId !== stu.student.id) {
      return res.status(403).json({ error: 'Forbidden: You may only download your own marksheets.' });
    }

    const [inst] = await db.select().from(institutions).limit(1);
    let sigMeta: { keyId: string; signatureBase64: string } | null = null;
    if (pubRow.pub.signatureId) {
      const [sig] = await db
        .select()
        .from(digitalSignatures)
        .where(eq(digitalSignatures.id, pubRow.pub.signatureId))
        .limit(1);
      if (sig) sigMeta = { keyId: sig.keyId, signatureBase64: sig.signatureBase64 };
    }

    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const verificationUrl = `${baseUrl.replace(/\/$/, '')}/verify/${pubRow.pub.marksheetCode}`;
    const snapSubjects = ((pubRow.pub.consolidatedSnapshot as any)?.subjects || []) as any[];

    const pdfBuffer = await generateMarksheetPdfBuffer({
      institutionName: inst?.name || 'BMS College of Engineering',
      institutionAddress: inst?.address || '',
      institutionEmail: inst?.contactEmail || 'coe.office@bms.edu',
      marksheetCode: pubRow.pub.marksheetCode,
      version: pubRow.pub.version,
      isSuperseded: pubRow.pub.overallResultStatus === 'superseded' || Boolean(pubRow.pub.supersededById),
      studentName: stu.user.fullName,
      usn: stu.student.usn,
      departmentName: stu.department.name,
      programName: stu.program.name,
      academicYearLabel: pubRow.ay.label,
      semesterLabel: pubRow.sem.label,
      overallResultStatus: pubRow.pub.overallResultStatus,
      totalMarksObtained: pubRow.pub.totalMarksObtained,
      totalMaxMarks: pubRow.pub.totalMaxMarks,
      percentage: pubRow.pub.percentage,
      sgpa: pubRow.pub.sgpa,
      cgpa: pubRow.pub.cgpa,
      publishedAt: pubRow.pub.publishedAt,
      snapshotHash: pubRow.pub.snapshotHash,
      signatureKeyId: sigMeta?.keyId || null,
      signatureBase64: sigMeta?.signatureBase64 || null,
      verificationUrl,
      subjects: snapSubjects,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${pubRow.pub.marksheetCode}.pdf"`);
    res.send(pdfBuffer);
  } catch (error) {
    console.error('PDF marksheet error:', error);
    res.status(500).json({ error: 'Unable to generate PDF marksheet.' });
  }
});

export default router;
