import crypto from 'crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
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
  marks,
  marksVersions,
  programs,
  sections,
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
import { canonicalize, computeMarksIntegrityHash, sha256Hex, signPayloadHash } from '../services/cryptoService.ts';
import { notifyRole, notifyUser } from '../services/notificationService.ts';

const router = Router();
router.use(requireAuth, requireRole('teacher'));

const recLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Too many correction recommendations submitted. Please try again later.' },
});

async function getTeacherContext(userId: string) {
  const [row] = await db
    .select({
      teacher: teachers,
      user: users,
      department: departments,
    })
    .from(teachers)
    .innerJoin(users, eq(teachers.userId, users.id))
    .innerJoin(departments, eq(teachers.departmentId, departments.id))
    .where(eq(teachers.userId, userId))
    .limit(1);
  return row || null;
}

router.get('/overview', async (req: AuthRequest, res) => {
  try {
    const ctx = await getTeacherContext(req.authUser!.id);
    if (!ctx) return res.status(404).json({ error: 'Teacher profile not found.' });

    const assignments = await db
      .select({
        assignment: teacherAssignments,
        subject: subjects,
        section: sections,
        department: departments,
        program: programs,
        academicYear: academicYears,
        semester: semesters,
      })
      .from(teacherAssignments)
      .innerJoin(subjects, eq(teacherAssignments.subjectId, subjects.id))
      .innerJoin(sections, eq(teacherAssignments.sectionId, sections.id))
      .innerJoin(departments, eq(subjects.departmentId, departments.id))
      .innerJoin(programs, eq(subjects.programId, programs.id))
      .innerJoin(academicYears, eq(teacherAssignments.academicYearId, academicYears.id))
      .innerJoin(semesters, eq(teacherAssignments.semesterId, semesters.id))
      .where(and(eq(teacherAssignments.teacherId, ctx.teacher.id), eq(teacherAssignments.isActive, true)));

    const assignedSubjectIds = Array.from(new Set(assignments.map((a) => a.subject.id)));
    const assignedSectionIds = Array.from(new Set(assignments.map((a) => a.section.id)));

    const assignedStudents =
      assignedSectionIds.length > 0
        ? await db
            .select({
              student: students,
              user: users,
              section: sections,
              program: programs,
              semester: semesters,
              academicYear: academicYears,
            })
            .from(students)
            .innerJoin(users, eq(students.userId, users.id))
            .innerJoin(sections, eq(students.sectionId, sections.id))
            .innerJoin(programs, eq(students.programId, programs.id))
            .innerJoin(semesters, eq(students.currentSemesterId, semesters.id))
            .innerJoin(academicYears, eq(students.academicYearId, academicYears.id))
            .where(inArray(students.sectionId, assignedSectionIds))
        : [];

    const studentIds = assignedStudents.map((s) => s.student.id);
    const examComponentsList =
      assignedSubjectIds.length > 0
        ? await db
            .select({
              component: examinationComponents,
              exam: examinations,
              cycle: examinationCycles,
              subject: subjects,
            })
            .from(examinationComponents)
            .innerJoin(examinations, eq(examinationComponents.examinationId, examinations.id))
            .innerJoin(examinationCycles, eq(examinations.examinationCycleId, examinationCycles.id))
            .innerJoin(subjects, eq(examinations.subjectId, subjects.id))
            .where(inArray(examinations.subjectId, assignedSubjectIds))
        : [];

    const existingMarks =
      studentIds.length > 0 && assignedSubjectIds.length > 0
        ? await db
            .select()
            .from(marks)
            .where(and(inArray(marks.studentId, studentIds), inArray(marks.subjectId, assignedSubjectIds)))
        : [];

    const pendingRequests = await db
      .select({
        request: studentCorrectionRequests,
        student: students,
        studentUser: users,
        subject: subjects,
        component: examinationComponents,
      })
      .from(studentCorrectionRequests)
      .innerJoin(students, eq(studentCorrectionRequests.studentId, students.id))
      .innerJoin(users, eq(students.userId, users.id))
      .innerJoin(subjects, eq(studentCorrectionRequests.subjectId, subjects.id))
      .innerJoin(examinationComponents, eq(studentCorrectionRequests.componentId, examinationComponents.id))
      .where(eq(studentCorrectionRequests.assignedTeacherId, ctx.teacher.id))
      .orderBy(desc(studentCorrectionRequests.createdAt));

    const myRecommendations = await db
      .select({
        rec: teacherCorrectionRecommendations,
        student: students,
        studentUser: users,
      })
      .from(teacherCorrectionRecommendations)
      .innerJoin(students, eq(teacherCorrectionRecommendations.studentId, students.id))
      .innerJoin(users, eq(students.userId, users.id))
      .where(eq(teacherCorrectionRecommendations.teacherId, ctx.teacher.id))
      .orderBy(desc(teacherCorrectionRecommendations.createdAt));

    const [activePolicy] = await db
      .select()
      .from(correctionPolicies)
      .where(eq(correctionPolicies.status, 'active'))
      .orderBy(desc(correctionPolicies.createdAt))
      .limit(1);

    // Compute per-mark attempt counts
    const attemptsByMarksId: Record<string, number> = {};
    for (const r of myRecommendations) {
      if (r.rec.status !== 'blocked_limit') {
        attemptsByMarksId[r.rec.marksId] = (attemptsByMarksId[r.rec.marksId] || 0) + 1;
      }
    }

    res.json({
      profile: {
        teacherId: ctx.teacher.id,
        teacherCode: ctx.teacher.teacherCode,
        fullName: ctx.user.fullName,
        email: ctx.user.email,
        designation: ctx.teacher.designation,
        departmentName: ctx.department.name,
        departmentCode: ctx.department.code,
      },
      assignments: assignments.map((a) => ({
        id: a.assignment.id,
        subjectId: a.subject.id,
        subjectCode: a.subject.code,
        subjectName: a.subject.name,
        credits: a.subject.credits,
        sectionId: a.section.id,
        sectionName: a.section.name,
        programName: a.program.name,
        departmentName: a.department.name,
        academicYearId: a.academicYear.id,
        academicYearLabel: a.academicYear.label,
        semesterId: a.semester.id,
        semesterNumber: a.semester.number,
        semesterLabel: a.semester.label,
      })),
      students: assignedStudents.map((s) => ({
        id: s.student.id,
        usn: s.student.usn,
        fullName: s.user.fullName,
        email: s.user.email,
        sectionId: s.section.id,
        sectionName: s.section.name,
        programName: s.program.name,
        academicYearId: s.academicYear.id,
        semesterId: s.semester.id,
      })),
      components: examComponentsList
        .map((c) => ({
          componentId: c.component.id,
          componentKey: c.component.componentKey,
          componentName: c.component.name,
          maxMarks: c.component.maxMarks,
          decimalPrecision: c.component.decimalPrecision,
          deadline: c.component.deadline,
          examinationId: c.exam.id,
          examTitle: c.exam.title,
          examType: c.exam.examType,
          examLocked: c.exam.isLocked,
          subjectId: c.subject.id,
          subjectCode: c.subject.code,
          cycleId: c.cycle.id,
          cycleName: c.cycle.name,
          cycleStatus: c.cycle.status,
          academicYearId: c.cycle.academicYearId,
          semesterId: c.cycle.semesterId,
        }))
        .sort((a, b) => {
          const order: Record<string, number> = {
            ia_1: 1,
            ia_2: 2,
            ia_3: 3,
            practical: 4,
            assignment: 5,
            assignments: 5,
            consolidated_ia: 6,
            ese: 7,
          };
          return (order[a.componentKey] ?? 99) - (order[b.componentKey] ?? 99);
        }),
      marks: existingMarks,
      studentRequests: pendingRequests.map((r) => ({
        ...r.request,
        studentUsn: r.student.usn,
        studentName: r.studentUser.fullName,
        subjectCode: r.subject.code,
        subjectName: r.subject.name,
        componentName: r.component.name,
      })),
      recommendations: myRecommendations.map((r) => ({
        ...r.rec,
        studentUsn: r.student.usn,
        studentName: r.studentUser.fullName,
      })),
      attemptsByMarksId,
      policy: activePolicy || null,
    });
  } catch (error) {
    console.error('Teacher overview error:', error);
    res.status(500).json({ error: 'Unable to load teacher dashboard.' });
  }
});

const draftMarksSchema = z.object({
  academicYearId: z.string().uuid(),
  semesterId: z.string().uuid(),
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid(),
  componentId: z.string().uuid(),
  entries: z
    .array(
      z.object({
        studentId: z.string().uuid(),
        marksObtained: z.number().min(0),
        attendanceStatus: z.enum(['present', 'absent', 'malpractice', 'withheld']),
        remarks: z.string().trim().max(300).optional(),
      })
    )
    .min(1),
});

async function verifyTeacherAssignment(
  teacherId: string,
  subjectId: string,
  sectionId: string,
  academicYearId: string,
  semesterId: string
) {
  const [assign] = await db
    .select()
    .from(teacherAssignments)
    .where(
      and(
        eq(teacherAssignments.teacherId, teacherId),
        eq(teacherAssignments.subjectId, subjectId),
        eq(teacherAssignments.sectionId, sectionId),
        eq(teacherAssignments.academicYearId, academicYearId),
        eq(teacherAssignments.semesterId, semesterId),
        eq(teacherAssignments.isActive, true)
      )
    )
    .limit(1);
  return Boolean(assign);
}

router.post('/marks/save-draft', async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const ctx = await getTeacherContext(authUser.id);
    if (!ctx) return res.status(404).json({ error: 'Teacher profile not found.' });

    const parsed = draftMarksSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid marks payload.', issues: parsed.error.issues });
    }
    const { academicYearId, semesterId, sectionId, subjectId, componentId, entries } = parsed.data;

    // 1. Validate teacher assignment strictly on backend
    const assigned = await verifyTeacherAssignment(ctx.teacher.id, subjectId, sectionId, academicYearId, semesterId);
    if (!assigned) {
      await recordSecurityEvent({
        eventType: 'TEACHER_UNASSIGNED_MARKS_WRITE',
        severity: 'critical',
        userId: authUser.id,
        actorIdentifier: ctx.teacher.teacherCode,
        ipAddress: getClientIp(req),
        description: `Teacher ${ctx.teacher.teacherCode} attempted marks entry for unassigned subject ${subjectId} / section ${sectionId}.`,
      });
      return res.status(403).json({ error: 'Forbidden: You are not assigned to this subject, section, and semester.' });
    }

    // 2. Validate component, deadline, and cycle lock
    const [compRow] = await db
      .select({
        component: examinationComponents,
        exam: examinations,
        cycle: examinationCycles,
      })
      .from(examinationComponents)
      .innerJoin(examinations, eq(examinationComponents.examinationId, examinations.id))
      .innerJoin(examinationCycles, eq(examinations.examinationCycleId, examinationCycles.id))
      .where(and(eq(examinationComponents.id, componentId), eq(examinations.subjectId, subjectId)))
      .limit(1);

    if (!compRow) return res.status(404).json({ error: 'Examination component not found for this subject.' });
    if (compRow.exam.isLocked || compRow.cycle.status !== 'open') {
      return res.status(409).json({ error: 'Examination cycle or component is locked against draft entry.' });
    }
    if (new Date() > compRow.component.deadline) {
      return res.status(409).json({ error: 'Marks entry deadline for this component has passed.' });
    }

    // 3. Validate decimal precision and max bounds + student section membership
    const precisionFactor = Math.pow(10, compRow.component.decimalPrecision);
    const eligibleStudents = await db
      .select()
      .from(students)
      .where(and(eq(students.sectionId, sectionId), eq(students.academicYearId, academicYearId)));
    const eligibleIds = new Set(eligibleStudents.map((s) => s.id));

    for (const entry of entries) {
      if (!eligibleIds.has(entry.studentId)) {
        return res.status(403).json({
          error: `Student ${entry.studentId} does not belong to the assigned section and academic year.`,
        });
      }
      if (entry.marksObtained < 0 || entry.marksObtained > compRow.component.maxMarks) {
        return res.status(400).json({
          error: `Marks (${entry.marksObtained}) must be between 0 and ${compRow.component.maxMarks}.`,
        });
      }
      if (Math.abs(Math.round(entry.marksObtained * precisionFactor) - entry.marksObtained * precisionFactor) > 1e-6) {
        return res.status(400).json({
          error: `Marks (${entry.marksObtained}) exceed configured decimal precision (${compRow.component.decimalPrecision} decimal places).`,
        });
      }
    }

    const saved = await db.transaction(async (tx) => {
      const results = [];
      for (const entry of entries) {
        const effectiveMarks = entry.attendanceStatus === 'absent' ? 0 : entry.marksObtained;
        const [existing] = await tx
          .select()
          .from(marks)
          .where(
            and(
              eq(marks.studentId, entry.studentId),
              eq(marks.subjectId, subjectId),
              eq(marks.componentId, componentId),
              eq(marks.academicYearId, academicYearId),
              eq(marks.semesterId, semesterId)
            )
          )
          .limit(1);

        if (existing) {
          if (existing.isLocked || ['finalized', 'corrected', 'published'].includes(existing.approvalState)) {
            throw new Error(
              `LOCKED_RECORD: Marks for student ${entry.studentId} are finalized and locked. Use the correction workflow.`
            );
          }
          const [updated] = await tx
            .update(marks)
            .set({
              marksObtained: effectiveMarks,
              attendanceStatus: entry.attendanceStatus,
              remarks: entry.remarks ?? null,
              enteredByUserId: authUser.id,
              updatedAt: new Date(),
            })
            .where(eq(marks.id, existing.id))
            .returning();
          results.push(updated);
        } else {
          const [inserted] = await tx
            .insert(marks)
            .values({
              studentId: entry.studentId,
              subjectId,
              examinationId: compRow.exam.id,
              componentId,
              academicYearId,
              semesterId,
              enteredByUserId: authUser.id,
              marksObtained: effectiveMarks,
              maxMarks: compRow.component.maxMarks,
              attendanceStatus: entry.attendanceStatus,
              remarks: entry.remarks ?? null,
              approvalState: 'draft',
              currentVersion: 1,
              isLocked: false,
            })
            .returning();
          results.push(inserted);
        }
      }

      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'teacher',
        action: 'MARKS_DRAFT_SAVED',
        subjectId,
        examinationId: compRow.exam.id,
        reason: `Draft saved for ${results.length} student(s) in ${compRow.component.name}`,
        approvalIdentity: ctx.teacher.teacherCode,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: { componentId, sectionId, count: results.length },
      });

      return results;
    });

    res.json({ savedCount: saved.length, marks: saved });
  } catch (error: any) {
    if (String(error?.message).startsWith('LOCKED_RECORD:')) {
      return res.status(409).json({ error: error.message.replace('LOCKED_RECORD: ', '') });
    }
    console.error('Save draft marks error:', error);
    res.status(500).json({ error: 'Unable to save draft marks.' });
  }
});

const finalizeSchema = z.object({
  academicYearId: z.string().uuid(),
  semesterId: z.string().uuid(),
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid(),
  componentId: z.string().uuid(),
  confirmFinalization: z.literal(true),
});

router.post('/marks/finalize', async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const ctx = await getTeacherContext(authUser.id);
    if (!ctx) return res.status(404).json({ error: 'Teacher profile not found.' });

    const parsed = finalizeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Explicit confirmation is required before finalizing marks.' });
    }
    const { academicYearId, semesterId, sectionId, subjectId, componentId } = parsed.data;

    const assigned = await verifyTeacherAssignment(ctx.teacher.id, subjectId, sectionId, academicYearId, semesterId);
    if (!assigned) {
      return res.status(403).json({ error: 'Forbidden: You are not assigned to this class/subject.' });
    }

    const sectionStudents = await db
      .select({ id: students.id, userId: students.userId })
      .from(students)
      .where(and(eq(students.sectionId, sectionId), eq(students.academicYearId, academicYearId)));
    const studentIds = sectionStudents.map((s) => s.id);
    if (studentIds.length === 0) return res.status(400).json({ error: 'No eligible students found in section.' });

    const [subj] = await db.select().from(subjects).where(eq(subjects.id, subjectId)).limit(1);
    const [comp] = await db.select().from(examinationComponents).where(eq(examinationComponents.id, componentId)).limit(1);

    const finalizedResult = await db.transaction(async (tx) => {
      const draftRows = await tx
        .select()
        .from(marks)
        .where(
          and(
            inArray(marks.studentId, studentIds),
            eq(marks.subjectId, subjectId),
            eq(marks.componentId, componentId),
            eq(marks.academicYearId, academicYearId),
            eq(marks.semesterId, semesterId),
            eq(marks.approvalState, 'draft')
          )
        );

      if (draftRows.length === 0) {
        throw new Error('NO_DRAFTS: No unfinalized draft marks found for this component and section.');
      }

      const finalizedAt = new Date();
      const batchItems: Array<{ marksId: string; hash: string }> = [];

      for (const m of draftRows) {
        const hash = computeMarksIntegrityHash({
          studentId: m.studentId,
          subjectId: m.subjectId,
          examinationId: m.examinationId,
          componentId: m.componentId,
          marksObtained: m.marksObtained,
          maxMarks: m.maxMarks,
          recordVersion: 1,
          academicYearId: m.academicYearId,
          semesterId: m.semesterId,
          enteredByUserId: m.enteredByUserId,
          approvalState: 'finalized',
          finalizedAtIso: finalizedAt.toISOString(),
        });

        await tx
          .update(marks)
          .set({
            approvalState: 'finalized',
            integrityHash: hash,
            isLocked: true,
            finalizedAt,
            updatedAt: finalizedAt,
          })
          .where(eq(marks.id, m.id));

        await tx.insert(marksVersions).values({
          marksId: m.id,
          versionNumber: 1,
          studentId: m.studentId,
          subjectId: m.subjectId,
          examinationId: m.examinationId,
          componentId: m.componentId,
          marksObtained: m.marksObtained,
          maxMarks: m.maxMarks,
          attendanceStatus: m.attendanceStatus,
          approvalState: 'finalized',
          enteredByUserId: m.enteredByUserId,
          approvedByUserId: authUser.id,
          changeReason: 'Faculty marks finalization',
          integrityHash: hash,
          finalizedAt,
        });

        batchItems.push({ marksId: m.id, hash });

        await appendAuditLog(tx, {
          userId: authUser.id,
          userRole: 'teacher',
          action: 'MARKS_FINALIZED',
          studentId: m.studentId,
          subjectId: m.subjectId,
          examinationId: m.examinationId,
          oldMarks: m.marksObtained,
          newMarks: m.marksObtained,
          reason: `Finalized ${comp?.name || 'component'} marks`,
          approvalIdentity: ctx.teacher.teacherCode,
          newRecordHash: hash,
          requestId: req.requestId || crypto.randomUUID(),
          ipOrSessionRef: getClientIp(req),
        });
      }

      // Sign finalized batch with Ed25519
      const batchId = crypto.randomUUID();
      const batchHash = sha256Hex(canonicalize({ batchId, finalizedAt: finalizedAt.toISOString(), items: batchItems }));
      const sigData = signPayloadHash(batchHash);
      const [sig] = await tx
        .insert(digitalSignatures)
        .values({
          entityType: 'marks_batch',
          entityId: batchId,
          algorithm: sigData.algorithm,
          keyId: sigData.keyId,
          publicKeyPem: sigData.publicKeyPem,
          payloadHash: batchHash,
          signatureBase64: sigData.signatureBase64,
          signedByUserId: authUser.id,
        })
        .returning();

      for (const item of batchItems) {
        await tx.update(marks).set({ batchSignatureId: sig.id }).where(eq(marks.id, item.marksId));
      }

      // Notify affected students (only if internal assessment, never expose unpublished ESE prematurely)
      if (comp?.componentKey !== 'ese') {
        for (const s of sectionStudents) {
          if (draftRows.some((d) => d.studentId === s.id)) {
            await notifyUser(tx, {
              userId: s.userId,
              title: 'Assessment Marks Finalized',
              message: `${subj?.code} (${comp?.name}) marks have been finalized and verified.`,
              category: 'marks',
            });
          }
        }
      }

      return { count: batchItems.length, signatureId: sig.id, batchHash };
    });

    res.json({ finalized: true, ...finalizedResult });
  } catch (error: any) {
    if (String(error?.message).startsWith('NO_DRAFTS:')) {
      return res.status(400).json({ error: error.message.replace('NO_DRAFTS: ', '') });
    }
    console.error('Finalize marks error:', error);
    res.status(500).json({ error: 'Unable to finalize marks.' });
  }
});

const reviewStudentReqSchema = z.object({
  status: z.enum(['under_teacher_review', 'returned_for_info', 'rejected']),
  reviewerComment: z.string().trim().min(5).max(1000),
});

router.post('/correction-requests/:id/review', async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const ctx = await getTeacherContext(authUser.id);
    if (!ctx) return res.status(404).json({ error: 'Teacher profile not found.' });

    const reqId = String(req.params.id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reqId)) {
      return res.status(400).json({ error: 'Invalid correction request ID.' });
    }
    const parsed = reviewStudentReqSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid status and reviewer comment (min 5 chars) are required.' });
    }

    const [stuReq] = await db
      .select()
      .from(studentCorrectionRequests)
      .where(and(eq(studentCorrectionRequests.id, reqId), eq(studentCorrectionRequests.assignedTeacherId, ctx.teacher.id)))
      .limit(1);

    if (!stuReq) return res.status(404).json({ error: 'Student correction request not found or not assigned to you.' });

    const [stu] = await db.select().from(students).where(eq(students.id, stuReq.studentId)).limit(1);

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(studentCorrectionRequests)
        .set({
          status: parsed.data.status,
          reviewerComment: parsed.data.reviewerComment,
          updatedAt: new Date(),
        })
        .where(eq(studentCorrectionRequests.id, reqId))
        .returning();

      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'teacher',
        action: `STUDENT_REQUEST_${parsed.data.status.toUpperCase()}`,
        studentId: stuReq.studentId,
        subjectId: stuReq.subjectId,
        reason: parsed.data.reviewerComment,
        approvalIdentity: ctx.teacher.teacherCode,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
      });

      if (stu) {
        await notifyUser(tx, {
          userId: stu.userId,
          title: 'Correction Request Updated',
          message: `Faculty ${ctx.user.fullName} updated your request status to "${parsed.data.status.replace(/_/g, ' ')}": ${parsed.data.reviewerComment}`,
          category: 'correction',
          relatedEntityType: 'student_correction_request',
          relatedEntityId: reqId,
        });
      }

      return row;
    });

    res.json({ request: updated });
  } catch (error) {
    console.error('Review student request error:', error);
    res.status(500).json({ error: 'Unable to update student correction request.' });
  }
});

const recommendationSchema = z.object({
  marksId: z.string().uuid(),
  studentRequestId: z.string().uuid().optional(),
  proposedMarks: z.number().min(0),
  reasonCode: z.string().trim().min(2).max(100),
  explanation: z.string().trim().min(10).max(1500),
  recommendationNote: z.string().trim().min(5).max(1000),
  attachmentId: z.string().uuid().optional(),
});

router.post('/correction-recommendations', recLimiter, async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    const ctx = await getTeacherContext(authUser.id);
    if (!ctx) return res.status(404).json({ error: 'Teacher profile not found.' });

    const parsed = recommendationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid correction recommendation fields. Mandatory explanation (10+ chars) and note are required.',
        issues: parsed.error.issues,
      });
    }

    const { marksId, studentRequestId, proposedMarks, reasonCode, explanation, recommendationNote, attachmentId } =
      parsed.data;

    const outcome = await db.transaction(async (tx) => {
      // Row-level lock on marks record prevents concurrent attempt-limit bypass
      await tx.execute(sql`SELECT id FROM marks WHERE id = ${marksId} FOR UPDATE`);

      const [mark] = await tx.select().from(marks).where(eq(marks.id, marksId)).limit(1);
      if (!mark) throw new Error('HTTP_404: Marks record not found.');

      const [stu] = await tx.select().from(students).where(eq(students.id, mark.studentId)).limit(1);
      if (!stu) throw new Error('HTTP_404: Student record not found.');

      const [stuSection] = await tx.select().from(sections).where(eq(sections.id, stu.sectionId)).limit(1);

      // Verify teacher assignment for this subject, academic year, semester, and student's section
      const matchingAssigns = await tx
        .select({
          assignment: teacherAssignments,
          section: sections,
        })
        .from(teacherAssignments)
        .innerJoin(sections, eq(teacherAssignments.sectionId, sections.id))
        .where(
          and(
            eq(teacherAssignments.teacherId, ctx.teacher.id),
            eq(teacherAssignments.subjectId, mark.subjectId),
            eq(teacherAssignments.academicYearId, mark.academicYearId),
            eq(teacherAssignments.semesterId, mark.semesterId),
            eq(teacherAssignments.isActive, true)
          )
        );

      const assign = matchingAssigns.find(
        (a) =>
          a.assignment.sectionId === stu.sectionId ||
          (stu.currentSemesterId !== mark.semesterId &&
            stuSection &&
            a.section.programId === stuSection.programId &&
            a.section.name === stuSection.name)
      );

      if (!assign) {
        throw new Error('HTTP_403: Forbidden — you are not assigned to this student, subject, and section.');
      }

      if (!['finalized', 'corrected', 'published'].includes(mark.approvalState)) {
        throw new Error('HTTP_400: Only finalized or published marks require correction recommendations.');
      }

      if (proposedMarks < 0 || proposedMarks > mark.maxMarks) {
        throw new Error(`HTTP_400: Proposed marks (${proposedMarks}) must be between 0 and ${mark.maxMarks}.`);
      }

      const [activePolicy] = await tx
        .select()
        .from(correctionPolicies)
        .where(eq(correctionPolicies.status, 'active'))
        .orderBy(desc(correctionPolicies.createdAt))
        .limit(1);

      const allowedReasons = activePolicy?.allowedReasons || [];
      if (allowedReasons.length > 0 && !allowedReasons.includes(reasonCode)) {
        throw new Error('HTTP_400: Reason must be chosen from the institutional predefined options.');
      }

      // Block duplicate active recommendation BEFORE consuming an attempt
      const existingRecs = await tx
        .select()
        .from(teacherCorrectionRecommendations)
        .where(eq(teacherCorrectionRecommendations.marksId, mark.id));

      const activeDuplicate = existingRecs.find((r) =>
        ['pending_admin', 'returned_for_info', 'escalated_to_coe'].includes(r.status)
      );
      if (activeDuplicate) {
        throw new Error(
          'HTTP_409: An active correction recommendation already exists for this marks record. Duplicate blocked without consuming an attempt.'
        );
      }

      const consumedAttempts = existingRecs.filter((r) => r.status !== 'blocked_limit').length;
      const maxAttempts = activePolicy?.maxTeacherAttempts ?? 2;

      if (consumedAttempts >= maxAttempts) {
        // Record blocked attempt in audit log & notify admin
        await appendAuditLog(tx, {
          userId: authUser.id,
          userRole: 'teacher',
          action: 'TEACHER_CORRECTION_LIMIT_EXCEEDED',
          studentId: stu.id,
          subjectId: mark.subjectId,
          examinationId: mark.examinationId,
          oldMarks: mark.marksObtained,
          newMarks: proposedMarks,
          reason: `Blocked attempt #${consumedAttempts + 1} (limit ${maxAttempts}): ${reasonCode}`,
          approvalIdentity: ctx.teacher.teacherCode,
          requestId: req.requestId || crypto.randomUUID(),
          ipOrSessionRef: getClientIp(req),
        });

        await notifyRole(tx, 'admin', {
          title: 'Correction Attempt Limit Exceeded',
          message: `Teacher ${ctx.teacher.teacherCode} reached the ${maxAttempts}-attempt limit for USN ${stu.usn}. Exceptional escalation to COE is required.`,
          category: 'security',
        });

        return {
          blockedByLimit: true as const,
          error: `Maximum teacher correction attempts (${maxAttempts}) reached for this record. Exceptional cases must be escalated to COE.`,
        };
      }

      const isPostPub = mark.approvalState === 'published';
      if (isPostPub && activePolicy?.requireAttachmentForPostPub && !attachmentId) {
        throw new Error('HTTP_400: Supporting evidence document attachment is mandatory for post-publication corrections.');
      }

      const flagged = reasonCode === 'Other' && (activePolicy?.requireAdditionalReviewForOther ?? true);
      const nextAttempt = consumedAttempts + 1;

      const [inserted] = await tx
        .insert(teacherCorrectionRecommendations)
        .values({
          teacherId: ctx.teacher.id,
          studentId: stu.id,
          marksId: mark.id,
          studentRequestId: studentRequestId ?? null,
          existingMarks: mark.marksObtained, // Always authoritative DB value
          proposedMarks,
          maxMarks: mark.maxMarks,
          reasonCode,
          explanation,
          recommendationNote,
          attachmentId: attachmentId ?? null,
          attemptNumber: nextAttempt,
          flaggedForAdditionalReview: flagged,
          isPostPublication: isPostPub,
          status: isPostPub ? 'escalated_to_coe' : 'pending_admin',
        })
        .returning();

      if (studentRequestId) {
        await tx
          .update(studentCorrectionRequests)
          .set({
            status: isPostPub ? 'escalated_to_coe' : 'forwarded_to_admin',
            reviewerComment: recommendationNote,
            updatedAt: new Date(),
          })
          .where(eq(studentCorrectionRequests.id, studentRequestId));
      }

      await appendAuditLog(tx, {
        userId: authUser.id,
        userRole: 'teacher',
        action: 'TEACHER_CORRECTION_RECOMMENDATION_SUBMITTED',
        studentId: stu.id,
        subjectId: mark.subjectId,
        examinationId: mark.examinationId,
        oldMarks: mark.marksObtained,
        newMarks: proposedMarks,
        reason: `${reasonCode}: ${explanation}`,
        approvalIdentity: ctx.teacher.teacherCode,
        previousRecordHash: mark.integrityHash,
        requestId: req.requestId || crypto.randomUUID(),
        ipOrSessionRef: getClientIp(req),
        details: {
          recommendationId: inserted.id,
          attemptNumber: nextAttempt,
          maxAttempts,
          isPostPublication: isPostPub,
          flaggedForAdditionalReview: flagged,
        },
      });

      if (isPostPub) {
        await notifyRole(tx, 'coe', {
          title: 'Post-Publication Correction Escalated',
          message: `Faculty ${ctx.teacher.teacherCode} submitted post-publication correction recommendation for USN ${stu.usn}.`,
          category: 'correction',
          relatedEntityType: 'teacher_correction_recommendation',
          relatedEntityId: inserted.id,
        });
      } else {
        await notifyRole(tx, 'admin', {
          title: 'New Teacher Correction Recommendation',
          message: `Faculty ${ctx.teacher.teacherCode} recommended marks update (${mark.marksObtained} -> ${proposedMarks}) for USN ${stu.usn} (Attempt ${nextAttempt}/${maxAttempts}).`,
          category: 'correction',
          relatedEntityType: 'teacher_correction_recommendation',
          relatedEntityId: inserted.id,
        });
      }

      return {
        blockedByLimit: false as const,
        recommendation: inserted,
        attemptsUsed: nextAttempt,
        attemptsRemaining: maxAttempts - nextAttempt,
      };
    });

    if (outcome.blockedByLimit) {
      return res.status(409).json({ error: outcome.error });
    }

    res.status(201).json({
      recommendation: outcome.recommendation,
      attemptsUsed: outcome.attemptsUsed,
      attemptsRemaining: outcome.attemptsRemaining,
    });
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.startsWith('HTTP_')) {
      const code = Number(msg.slice(5, 8));
      return res.status(code).json({ error: msg.slice(10) });
    }
    console.error('Correction recommendation error:', error);
    res.status(500).json({ error: 'Unable to submit correction recommendation.' });
  }
});

export default router;
