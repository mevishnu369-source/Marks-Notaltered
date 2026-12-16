import crypto from 'crypto';
import { count, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  academicYears,
  administrators,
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
  notifications,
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
import { appendAuditLog, createSignedCheckpoint } from './auditService.ts';
import {
  canonicalize,
  computeMarksIntegrityHash,
  hashPassword,
  sha256Hex,
  signPayloadHash,
} from './cryptoService.ts';

let seedPromise: Promise<void> | null = null;

// Deterministic development-only TOTP secrets so evaluators can test real RFC-6238 TOTP MFA
export const DEV_ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
export const DEV_COE_TOTP_SECRET = 'GEZDGNBVGY3TQOJQ';

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    try {
      const [{ value }] = await db.select({ value: count() }).from(institutions);
      if (value > 0) return;

      await db.transaction(async (tx) => {
        const [{ value: insideCount }] = await tx.select({ value: count() }).from(institutions);
        if (insideCount > 0) return;

        // 1. Institution
        await tx.insert(institutions).values({
          name: 'BMS College of Engineering',
          shortCode: 'BMSCE',
          tagline: 'Transparency | Integrity | Security',
          address: 'Academic Block A, Bull Temple Road, Bengaluru 560019',
          contactEmail: 'coe.office@bms.edu',
          contactPhone: '+91 80 2662 2130',
          privacyNotice:
            'Academic records and marks data are restricted to authorized institutional personnel and verified students. Unauthorized access attempts and tampering are logged.',
          copyrightText: '© 2026 BMS College of Engineering. All rights reserved.',
          logoUrl: '/src/assets/images/university_crest_seal_1796285531596.jpg',
          optionalCoordinatorEnabled: false,
        });

        // 2. Departments
        const [deptCse] = await tx
          .insert(departments)
          .values({ code: 'CSE', name: 'Computer Science & Engineering', headName: 'Dr. Kavitha Rao' })
          .returning();
        const [deptEce] = await tx
          .insert(departments)
          .values({ code: 'ECE', name: 'Electronics & Communication Engineering', headName: 'Dr. Mahesh Deshmukh' })
          .returning();

        // 3. Programs
        const [progCse] = await tx
          .insert(programs)
          .values({
            departmentId: deptCse.id,
            code: 'BECSE',
            name: 'B.E. Computer Science & Engineering',
            durationSemesters: 8,
          })
          .returning();
        const [progEce] = await tx
          .insert(programs)
          .values({
            departmentId: deptEce.id,
            code: 'BEECE',
            name: 'B.E. Electronics & Communication',
            durationSemesters: 8,
          })
          .returning();

        // 4. Academic Years & Semesters
        const [ay2425] = await tx
          .insert(academicYears)
          .values({ label: '2024-2025', startDate: '2024-08-01', endDate: '2025-05-31', isCurrent: false })
          .returning();
        const [ay2526] = await tx
          .insert(academicYears)
          .values({ label: '2025-2026', startDate: '2025-08-01', endDate: '2026-05-31', isCurrent: true })
          .returning();

        const [, , , sem4] = await tx
          .insert(semesters)
          .values([
            { academicYearId: ay2425.id, number: 1, label: 'Semester 1', isActive: false },
            { academicYearId: ay2425.id, number: 2, label: 'Semester 2', isActive: false },
            { academicYearId: ay2425.id, number: 3, label: 'Semester 3', isActive: false },
            { academicYearId: ay2425.id, number: 4, label: 'Semester 4', isActive: false },
          ])
          .returning();
        const [sem5] = await tx
          .insert(semesters)
          .values([
            { academicYearId: ay2526.id, number: 5, label: 'Semester 5', isActive: true },
            { academicYearId: ay2526.id, number: 6, label: 'Semester 6', isActive: false },
            { academicYearId: ay2526.id, number: 7, label: 'Semester 7', isActive: false },
            { academicYearId: ay2526.id, number: 8, label: 'Semester 8', isActive: false },
          ])
          .returning();

        // 5. Sections
        const [secCseA4] = await tx
          .insert(sections)
          .values({ departmentId: deptCse.id, programId: progCse.id, semesterId: sem4.id, name: 'Section A' })
          .returning();
        const [secCseA5] = await tx
          .insert(sections)
          .values({ departmentId: deptCse.id, programId: progCse.id, semesterId: sem5.id, name: 'Section A' })
          .returning();
        const [secCseB5] = await tx
          .insert(sections)
          .values({ departmentId: deptCse.id, programId: progCse.id, semesterId: sem5.id, name: 'Section B' })
          .returning();
        const [secEceA5] = await tx
          .insert(sections)
          .values({ departmentId: deptEce.id, programId: progEce.id, semesterId: sem5.id, name: 'Section A' })
          .returning();

        // 6. Subjects
        const [cs401] = await tx
          .insert(subjects)
          .values({
            departmentId: deptCse.id,
            programId: progCse.id,
            code: 'CS401',
            name: 'Design & Analysis of Algorithms',
            credits: 4,
            semesterNumber: 4,
            internalWeightage: 40,
            externalWeightage: 60,
          })
          .returning();
        const [cs402] = await tx
          .insert(subjects)
          .values({
            departmentId: deptCse.id,
            programId: progCse.id,
            code: 'CS402',
            name: 'Discrete Mathematical Structures',
            credits: 4,
            semesterNumber: 4,
            internalWeightage: 40,
            externalWeightage: 60,
          })
          .returning();

        const [cs501] = await tx
          .insert(subjects)
          .values({
            departmentId: deptCse.id,
            programId: progCse.id,
            code: 'CS501',
            name: 'Database Management Systems',
            credits: 4,
            semesterNumber: 5,
            internalWeightage: 40,
            externalWeightage: 60,
          })
          .returning();
        const [cs502] = await tx
          .insert(subjects)
          .values({
            departmentId: deptCse.id,
            programId: progCse.id,
            code: 'CS502',
            name: 'Operating Systems & Kernel Design',
            credits: 4,
            semesterNumber: 5,
            internalWeightage: 40,
            externalWeightage: 60,
          })
          .returning();
        const [cs503] = await tx
          .insert(subjects)
          .values({
            departmentId: deptCse.id,
            programId: progCse.id,
            code: 'CS503',
            name: 'Computer Networks & Cryptography',
            credits: 4,
            semesterNumber: 5,
            internalWeightage: 40,
            externalWeightage: 60,
          })
          .returning();
        const [ec501] = await tx
          .insert(subjects)
          .values({
            departmentId: deptEce.id,
            programId: progEce.id,
            code: 'EC501',
            name: 'Digital Signal Processing',
            credits: 4,
            semesterNumber: 5,
            internalWeightage: 40,
            externalWeightage: 60,
          })
          .returning();

        // 7. Users across all 4 roles
        const [coeHash, adminHash, teacherHash, studentHash] = await Promise.all([
          hashPassword('Coe@Bms2026!'),
          hashPassword('Admin@Bms2026!'),
          hashPassword('Teacher@Bms2026!'),
          hashPassword('Student@Bms2026!'),
        ]);

        const [coeUser] = await tx
          .insert(users)
          .values({
            role: 'coe',
            institutionCode: 'COE001',
            email: 'coe@bms.edu',
            fullName: 'Dr. Raghavendra Kulkarni',
            phone: '+91 98450 11001',
            passwordHash: coeHash,
            mfaEnabled: true,
            mfaSecret: DEV_COE_TOTP_SECRET,
            permissions: { fullExaminationAuthority: true },
          })
          .returning();
        await tx.insert(controllersOfExaminations).values({
          userId: coeUser.id,
          coeCode: 'COE001',
          officeTitle: 'Controller of Examinations',
        });

        const [adminUser] = await tx
          .insert(users)
          .values({
            role: 'admin',
            institutionCode: 'ADM001',
            email: 'admin@bms.edu',
            fullName: 'Meera Sundaram',
            phone: '+91 98450 22001',
            passwordHash: adminHash,
            mfaEnabled: true,
            mfaSecret: DEV_ADMIN_TOTP_SECRET,
            permissions: {
              manageAccounts: true,
              manageAcademics: true,
              verifyRoutineCorrections: true,
              generateReports: true,
            },
          })
          .returning();
        await tx.insert(administrators).values({
          userId: adminUser.id,
          adminCode: 'ADM001',
          departmentScope: 'All Departments',
          canPublishResults: false, // Disabled by default per spec
          createdByCoeUserId: coeUser.id,
        });

        const [tea1User] = await tx
          .insert(users)
          .values({
            role: 'teacher',
            institutionCode: 'FAC101',
            email: 'ananya.sharma@bms.edu',
            fullName: 'Prof. Ananya Sharma',
            phone: '+91 98450 33001',
            passwordHash: teacherHash,
            mfaEnabled: false,
          })
          .returning();
        const [tea1] = await tx
          .insert(teachers)
          .values({
            userId: tea1User.id,
            teacherCode: 'FAC101',
            departmentId: deptCse.id,
            designation: 'Associate Professor',
          })
          .returning();

        const [tea2User] = await tx
          .insert(users)
          .values({
            role: 'teacher',
            institutionCode: 'FAC102',
            email: 'rajesh.kumar@bms.edu',
            fullName: 'Prof. Rajesh Kumar',
            phone: '+91 98450 33002',
            passwordHash: teacherHash,
            mfaEnabled: false,
          })
          .returning();
        const [tea2] = await tx
          .insert(teachers)
          .values({
            userId: tea2User.id,
            teacherCode: 'FAC102',
            departmentId: deptCse.id,
            designation: 'Assistant Professor',
          })
          .returning();

        const [stu1User] = await tx
          .insert(users)
          .values({
            role: 'student',
            institutionCode: '1BM23CS001',
            email: 'aarav.patel@bms.edu',
            fullName: 'Aarav Patel',
            phone: '+91 98801 44001',
            passwordHash: studentHash,
          })
          .returning();
        const [stu1] = await tx
          .insert(students)
          .values({
            userId: stu1User.id,
            usn: '1BM23CS001',
            departmentId: deptCse.id,
            programId: progCse.id,
            academicYearId: ay2526.id,
            currentSemesterId: sem5.id,
            sectionId: secCseA5.id,
          })
          .returning();

        const [stu2User] = await tx
          .insert(users)
          .values({
            role: 'student',
            institutionCode: '1BM23CS002',
            email: 'priya.nair@bms.edu',
            fullName: 'Priya Nair',
            phone: '+91 98801 44002',
            passwordHash: studentHash,
          })
          .returning();
        const [stu2] = await tx
          .insert(students)
          .values({
            userId: stu2User.id,
            usn: '1BM23CS002',
            departmentId: deptCse.id,
            programId: progCse.id,
            academicYearId: ay2526.id,
            currentSemesterId: sem5.id,
            sectionId: secCseA5.id,
          })
          .returning();

        const [stu3User] = await tx
          .insert(users)
          .values({
            role: 'student',
            institutionCode: '1BM23CS003',
            email: 'rohan.verma@bms.edu',
            fullName: 'Rohan Verma',
            phone: '+91 98801 44003',
            passwordHash: studentHash,
          })
          .returning();
        const [stu3] = await tx
          .insert(students)
          .values({
            userId: stu3User.id,
            usn: '1BM23CS003',
            departmentId: deptCse.id,
            programId: progCse.id,
            academicYearId: ay2526.id,
            currentSemesterId: sem5.id,
            sectionId: secCseB5.id,
          })
          .returning();

        const [stu4User] = await tx
          .insert(users)
          .values({
            role: 'student',
            institutionCode: '1BM23EC001',
            email: 'sneha.iyer@bms.edu',
            fullName: 'Sneha Iyer',
            phone: '+91 98801 44004',
            passwordHash: studentHash,
          })
          .returning();
        await tx.insert(students).values({
          userId: stu4User.id,
          usn: '1BM23EC001',
          departmentId: deptEce.id,
          programId: progEce.id,
          academicYearId: ay2526.id,
          currentSemesterId: sem5.id,
          sectionId: secEceA5.id,
        });

        // 8. Teacher Assignments (strictly scoped)
        await tx.insert(teacherAssignments).values([
          {
            teacherId: tea1.id,
            subjectId: cs401.id,
            sectionId: secCseA4.id,
            academicYearId: ay2425.id,
            semesterId: sem4.id,
          },
          {
            teacherId: tea1.id,
            subjectId: cs402.id,
            sectionId: secCseA4.id,
            academicYearId: ay2425.id,
            semesterId: sem4.id,
          },
          {
            teacherId: tea1.id,
            subjectId: cs501.id,
            sectionId: secCseA5.id,
            academicYearId: ay2526.id,
            semesterId: sem5.id,
          },
          {
            teacherId: tea1.id,
            subjectId: cs502.id,
            sectionId: secCseA5.id,
            academicYearId: ay2526.id,
            semesterId: sem5.id,
          },
          {
            teacherId: tea2.id,
            subjectId: cs503.id,
            sectionId: secCseA5.id,
            academicYearId: ay2526.id,
            semesterId: sem5.id,
          },
          {
            teacherId: tea2.id,
            subjectId: cs501.id,
            sectionId: secCseB5.id,
            academicYearId: ay2526.id,
            semesterId: sem5.id,
          },
        ]);

        // 9. Policies & Grading Rules
        await tx.insert(correctionPolicies).values({
          maxTeacherAttempts: 2,
          maxStudentRequestsPerComponent: 1,
          requireAttachmentForPostPub: true,
          requireAdditionalReviewForOther: true,
          allowAdminRoutinePrePubApproval: true,
          allowedReasons: [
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
          approvedByCoeId: coeUser.id,
          status: 'active',
          changeReason: 'Initial institutional correction policy established by COE',
        });

        await tx.insert(gradingRules).values({
          name: 'University Standard 10-Point Grade Scale (40/60 Split)',
          iaWeightagePercent: 40,
          eseWeightagePercent: 60,
          passThresholdPercent: 40,
          gradeScale: [
            { minPercent: 90, maxPercent: 100, grade: 'O', gradePoint: 10 },
            { minPercent: 80, maxPercent: 89.99, grade: 'A+', gradePoint: 9 },
            { minPercent: 70, maxPercent: 79.99, grade: 'A', gradePoint: 8 },
            { minPercent: 60, maxPercent: 69.99, grade: 'B+', gradePoint: 7 },
            { minPercent: 55, maxPercent: 59.99, grade: 'B', gradePoint: 6 },
            { minPercent: 50, maxPercent: 54.99, grade: 'C', gradePoint: 5 },
            { minPercent: 40, maxPercent: 49.99, grade: 'P', gradePoint: 4 },
            { minPercent: 0, maxPercent: 39.99, grade: 'F', gradePoint: 0 },
          ],
          isActive: true,
          approvedByCoeId: coeUser.id,
        });

        // 10. Examination Cycles
        const now = new Date();
        const pastDate = new Date(now.getTime() - 120 * 24 * 3600 * 1000);
        const future30 = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
        const future45 = new Date(now.getTime() + 45 * 24 * 3600 * 1000);

        const [cycle4] = await tx
          .insert(examinationCycles)
          .values({
            name: 'Even Semester 2024-2025 Regular',
            academicYearId: ay2425.id,
            semesterId: sem4.id,
            cycleType: 'regular',
            status: 'published',
            iaDeadline: pastDate,
            eseDeadline: pastDate,
            revaluationOpenAt: pastDate,
            revaluationCloseAt: future30,
            moderationRuleNote: 'Standard 40% IA / 60% ESE consolidation approved.',
            createdByUserId: coeUser.id,
          })
          .returning();

        const [cycle5] = await tx
          .insert(examinationCycles)
          .values({
            name: 'Odd Semester 2025-2026 Regular',
            academicYearId: ay2526.id,
            semesterId: sem5.id,
            cycleType: 'regular',
            status: 'open',
            iaDeadline: future30,
            eseDeadline: future45,
            revaluationOpenAt: new Date(now.getTime() - 2 * 24 * 3600 * 1000),
            revaluationCloseAt: future45,
            moderationRuleNote: 'Active semester assessment cycle.',
            createdByUserId: coeUser.id,
          })
          .returning();

        // 11. Semester 4 Published Examinations, Marks, Versions, and Signed Marksheets
        const sem4Subjects = [
          { sub: cs401, stu1Ia: 36, stu1Ese: 52, stu2Ia: 34, stu2Ese: 48 },
          { sub: cs402, stu1Ia: 38, stu1Ese: 54, stu2Ia: 32, stu2Ese: 46 },
        ];

        const sem4StudentSubjectsMap: Record<string, Array<any>> = {
          [stu1.id]: [],
          [stu2.id]: [],
        };

        for (const item of sem4Subjects) {
          const [exIa] = await tx
            .insert(examinations)
            .values({
              examinationCycleId: cycle4.id,
              subjectId: item.sub.id,
              examType: 'internal',
              title: `${item.sub.code} Internal Assessment`,
              examDate: '2025-04-10',
              isLocked: true,
            })
            .returning();
          const [compIa] = await tx
            .insert(examinationComponents)
            .values({
              examinationId: exIa.id,
              componentKey: 'ia_1',
              name: 'Consolidated Internal Assessment',
              maxMarks: 40,
              minPassMarks: 16,
              weightagePercent: 40,
              decimalPrecision: 1,
              deadline: pastDate,
            })
            .returning();

          const [exEse] = await tx
            .insert(examinations)
            .values({
              examinationCycleId: cycle4.id,
              subjectId: item.sub.id,
              examType: 'end_semester',
              title: `${item.sub.code} End-Semester Examination`,
              examDate: '2025-05-12',
              isLocked: true,
            })
            .returning();
          const [compEse] = await tx
            .insert(examinationComponents)
            .values({
              examinationId: exEse.id,
              componentKey: 'ese',
              name: 'End-Semester Examination',
              maxMarks: 60,
              minPassMarks: 24,
              weightagePercent: 60,
              decimalPrecision: 1,
              deadline: pastDate,
            })
            .returning();

          const pairs = [
            { stu: stu1, ia: item.stu1Ia, ese: item.stu1Ese },
            { stu: stu2, ia: item.stu2Ia, ese: item.stu2Ese },
          ];

          for (const p of pairs) {
            const finalizedAt = new Date('2025-05-25T10:00:00.000Z');
            const iaHash = computeMarksIntegrityHash({
              studentId: p.stu.id,
              subjectId: item.sub.id,
              examinationId: exIa.id,
              componentId: compIa.id,
              marksObtained: p.ia,
              maxMarks: 40,
              recordVersion: 1,
              academicYearId: ay2425.id,
              semesterId: sem4.id,
              enteredByUserId: tea1User.id,
              approvalState: 'published',
              finalizedAtIso: finalizedAt.toISOString(),
            });
            const [mIa] = await tx
              .insert(marks)
              .values({
                studentId: p.stu.id,
                subjectId: item.sub.id,
                examinationId: exIa.id,
                componentId: compIa.id,
                academicYearId: ay2425.id,
                semesterId: sem4.id,
                enteredByUserId: tea1User.id,
                marksObtained: p.ia,
                maxMarks: 40,
                attendanceStatus: 'present',
                approvalState: 'published',
                currentVersion: 1,
                integrityHash: iaHash,
                isLocked: true,
                finalizedAt,
              })
              .returning();
            await tx.insert(marksVersions).values({
              marksId: mIa.id,
              versionNumber: 1,
              studentId: p.stu.id,
              subjectId: item.sub.id,
              examinationId: exIa.id,
              componentId: compIa.id,
              marksObtained: p.ia,
              maxMarks: 40,
              attendanceStatus: 'present',
              approvalState: 'published',
              enteredByUserId: tea1User.id,
              approvedByUserId: coeUser.id,
              changeReason: 'Initial Semester 4 published internal assessment',
              integrityHash: iaHash,
              finalizedAt,
            });

            const eseHash = computeMarksIntegrityHash({
              studentId: p.stu.id,
              subjectId: item.sub.id,
              examinationId: exEse.id,
              componentId: compEse.id,
              marksObtained: p.ese,
              maxMarks: 60,
              recordVersion: 1,
              academicYearId: ay2425.id,
              semesterId: sem4.id,
              enteredByUserId: tea1User.id,
              approvalState: 'published',
              finalizedAtIso: finalizedAt.toISOString(),
            });
            const [mEse] = await tx
              .insert(marks)
              .values({
                studentId: p.stu.id,
                subjectId: item.sub.id,
                examinationId: exEse.id,
                componentId: compEse.id,
                academicYearId: ay2425.id,
                semesterId: sem4.id,
                enteredByUserId: tea1User.id,
                marksObtained: p.ese,
                maxMarks: 60,
                attendanceStatus: 'present',
                approvalState: 'published',
                currentVersion: 1,
                integrityHash: eseHash,
                isLocked: true,
                finalizedAt,
              })
              .returning();
            await tx.insert(marksVersions).values({
              marksId: mEse.id,
              versionNumber: 1,
              studentId: p.stu.id,
              subjectId: item.sub.id,
              examinationId: exEse.id,
              componentId: compEse.id,
              marksObtained: p.ese,
              maxMarks: 60,
              attendanceStatus: 'present',
              approvalState: 'published',
              enteredByUserId: tea1User.id,
              approvedByUserId: coeUser.id,
              changeReason: 'Initial Semester 4 published end-semester marks',
              integrityHash: eseHash,
              finalizedAt,
            });

            const total = p.ia + p.ese;
            const grade = total >= 90 ? 'O' : total >= 80 ? 'A+' : total >= 70 ? 'A' : 'B+';
            const gp = total >= 90 ? 10 : total >= 80 ? 9 : total >= 70 ? 8 : 7;
            sem4StudentSubjectsMap[p.stu.id].push({
              subjectId: item.sub.id,
              subjectCode: item.sub.code,
              subjectName: item.sub.name,
              credits: item.sub.credits,
              internalObtained: p.ia,
              internalMax: 40,
              externalObtained: p.ese,
              externalMax: 60,
              totalObtained: total,
              totalMax: 100,
              grade,
              gradePoint: gp,
              status: 'PASS',
            });
          }
        }

        // Publish official Semester 4 Marksheets for stu1 and stu2
        for (const [idx, stu] of [stu1, stu2].entries()) {
          const subs = sem4StudentSubjectsMap[stu.id];
          const totalObt = subs.reduce((acc, s) => acc + s.totalObtained, 0);
          const totalMax = subs.reduce((acc, s) => acc + s.totalMax, 0);
          const pct = (totalObt / totalMax) * 100;
          const totalCred = subs.reduce((acc, s) => acc + s.credits, 0);
          const sgpa = subs.reduce((acc, s) => acc + s.gradePoint * s.credits, 0) / totalCred;

          const marksheetCode = `BMS-MS-2025-00${idx + 1}`;
          const snapshot = {
            marksheetCode,
            studentId: stu.id,
            usn: stu.usn,
            academicYear: '2024-2025',
            semester: 'Semester 4',
            subjects: subs,
            totalMarksObtained: totalObt,
            totalMaxMarks: totalMax,
            percentage: Number(pct.toFixed(2)),
            sgpa: Number(sgpa.toFixed(2)),
            cgpa: Number(sgpa.toFixed(2)),
          };
          const snapshotHash = sha256Hex(canonicalize(snapshot));
          const sigData = signPayloadHash(snapshotHash);
          const pubId = crypto.randomUUID();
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
              signedByUserId: coeUser.id,
            })
            .returning();

          await tx.insert(resultPublications).values({
            id: pubId,
            marksheetCode,
            studentId: stu.id,
            examinationCycleId: cycle4.id,
            academicYearId: ay2425.id,
            semesterId: sem4.id,
            totalMarksObtained: totalObt,
            totalMaxMarks: totalMax,
            percentage: Number(pct.toFixed(2)),
            sgpa: Number(sgpa.toFixed(2)),
            cgpa: Number(sgpa.toFixed(2)),
            overallResultStatus: 'official_published',
            version: 1,
            consolidatedSnapshot: snapshot,
            snapshotHash,
            signatureId: sig.id,
            publishedByUserId: coeUser.id,
            publishedAt: new Date('2025-05-30T09:00:00.000Z'),
          });
        }

        // 12. Semester 5 Open Examination Components & Marks
        const sem5Subjects = [cs501, cs502, cs503, ec501];
        const compRegistry: Record<string, { examId: string; ia1Id: string; ia2Id: string; ia3Id: string; assignId: string; pracId: string; eseId: string }> = {};

        for (const sub of sem5Subjects) {
          const [exIa] = await tx
            .insert(examinations)
            .values({
              examinationCycleId: cycle5.id,
              subjectId: sub.id,
              examType: 'internal',
              title: `${sub.code} Internal Assessments`,
              examDate: '2025-11-10',
              isLocked: false,
            })
            .returning();

          const [ia1] = await tx
            .insert(examinationComponents)
            .values({
              examinationId: exIa.id,
              componentKey: 'ia_1',
              name: 'Internal Assessment Test 1',
              maxMarks: 25,
              minPassMarks: 10,
              weightagePercent: 25,
              decimalPrecision: 1,
              deadline: future30,
            })
            .returning();
          const [ia2] = await tx
            .insert(examinationComponents)
            .values({
              examinationId: exIa.id,
              componentKey: 'ia_2',
              name: 'Internal Assessment Test 2',
              maxMarks: 25,
              minPassMarks: 10,
              weightagePercent: 25,
              decimalPrecision: 1,
              deadline: future30,
            })
            .returning();
          const [ia3] = await tx
            .insert(examinationComponents)
            .values({
              examinationId: exIa.id,
              componentKey: 'ia_3',
              name: 'Internal Assessment Test 3',
              maxMarks: 25,
              minPassMarks: 10,
              weightagePercent: 25,
              decimalPrecision: 1,
              deadline: future30,
            })
            .returning();
          const [assign] = await tx
            .insert(examinationComponents)
            .values({
              examinationId: exIa.id,
              componentKey: 'assignment',
              name: 'Assignments & Quiz',
              maxMarks: 15,
              minPassMarks: 6,
              weightagePercent: 15,
              decimalPrecision: 1,
              deadline: future30,
            })
            .returning();
          const [prac] = await tx
            .insert(examinationComponents)
            .values({
              examinationId: exIa.id,
              componentKey: 'practical',
              name: 'Practical / Lab Assessment',
              maxMarks: 25,
              minPassMarks: 10,
              weightagePercent: 10,
              decimalPrecision: 1,
              deadline: future30,
            })
            .returning();

          const [exEse] = await tx
            .insert(examinations)
            .values({
              examinationCycleId: cycle5.id,
              subjectId: sub.id,
              examType: 'end_semester',
              title: `${sub.code} End-Semester Examination`,
              examDate: '2026-01-12',
              isLocked: false,
            })
            .returning();
          const [ese] = await tx
            .insert(examinationComponents)
            .values({
              examinationId: exEse.id,
              componentKey: 'ese',
              name: 'End-Semester Examination',
              maxMarks: 100,
              minPassMarks: 40,
              weightagePercent: 60,
              decimalPrecision: 1,
              deadline: future45,
            })
            .returning();

          compRegistry[sub.id] = {
            examId: exIa.id,
            ia1Id: ia1.id,
            ia2Id: ia2.id,
            ia3Id: ia3.id,
            assignId: assign.id,
            pracId: prac.id,
            eseId: ese.id,
          };
        }

        // Seed finalized Sem 5 IA1 marks for CS501 & CS502 (stu1, stu2) so corrections can be tested right away
        const cs501Reg = compRegistry[cs501.id];
        const cs502Reg = compRegistry[cs502.id];
        const sem5FinalizedAt = new Date('2025-11-20T14:30:00.000Z');

        const seedSem5Marks = [
          { stu: stu1, sub: cs501, compId: cs501Reg.ia1Id, examId: cs501Reg.examId, val: 21, max: 25, state: 'finalized', locked: true, by: tea1User.id },
          { stu: stu1, sub: cs501, compId: cs501Reg.ia2Id, examId: cs501Reg.examId, val: 23, max: 25, state: 'finalized', locked: true, by: tea1User.id },
          { stu: stu1, sub: cs501, compId: cs501Reg.assignId, examId: cs501Reg.examId, val: 14, max: 15, state: 'finalized', locked: true, by: tea1User.id },
          { stu: stu1, sub: cs502, compId: cs502Reg.ia1Id, examId: cs502Reg.examId, val: 19, max: 25, state: 'finalized', locked: true, by: tea1User.id },
          { stu: stu2, sub: cs501, compId: cs501Reg.ia1Id, examId: cs501Reg.examId, val: 22, max: 25, state: 'finalized', locked: true, by: tea1User.id },
          { stu: stu2, sub: cs502, compId: cs502Reg.ia1Id, examId: cs502Reg.examId, val: 20, max: 25, state: 'finalized', locked: true, by: tea1User.id },
          // Draft marks for stu3 in CS501 (teacher tea2)
          { stu: stu3, sub: cs501, compId: cs501Reg.ia1Id, examId: cs501Reg.examId, val: 18, max: 25, state: 'draft', locked: false, by: tea2User.id },
        ];

        let stu1Cs501Ia1MarkId = '';

        for (const sm of seedSem5Marks) {
          const hash =
            sm.state === 'finalized'
              ? computeMarksIntegrityHash({
                  studentId: sm.stu.id,
                  subjectId: sm.sub.id,
                  examinationId: sm.examId,
                  componentId: sm.compId,
                  marksObtained: sm.val,
                  maxMarks: sm.max,
                  recordVersion: 1,
                  academicYearId: ay2526.id,
                  semesterId: sem5.id,
                  enteredByUserId: sm.by,
                  approvalState: 'finalized',
                  finalizedAtIso: sem5FinalizedAt.toISOString(),
                })
              : null;

          const [insertedMark] = await tx
            .insert(marks)
            .values({
              studentId: sm.stu.id,
              subjectId: sm.sub.id,
              examinationId: sm.examId,
              componentId: sm.compId,
              academicYearId: ay2526.id,
              semesterId: sem5.id,
              enteredByUserId: sm.by,
              marksObtained: sm.val,
              maxMarks: sm.max,
              attendanceStatus: 'present',
              approvalState: sm.state,
              currentVersion: 1,
              integrityHash: hash,
              isLocked: sm.locked,
              finalizedAt: sm.state === 'finalized' ? sem5FinalizedAt : null,
            })
            .returning();

          if (sm.stu.id === stu1.id && sm.sub.id === cs501.id && sm.compId === cs501Reg.ia1Id) {
            stu1Cs501Ia1MarkId = insertedMark.id;
          }

          if (sm.state === 'finalized' && hash) {
            await tx.insert(marksVersions).values({
              marksId: insertedMark.id,
              versionNumber: 1,
              studentId: sm.stu.id,
              subjectId: sm.sub.id,
              examinationId: sm.examId,
              componentId: sm.compId,
              marksObtained: sm.val,
              maxMarks: sm.max,
              attendanceStatus: 'present',
              approvalState: 'finalized',
              enteredByUserId: sm.by,
              approvedByUserId: sm.by,
              changeReason: 'Initial faculty finalization',
              integrityHash: hash,
              finalizedAt: sem5FinalizedAt,
            });
          }
        }

        // 13. Seed 1 Student Correction Request for stu1 on CS502 IA1 (open for teacher review)
        const [cs502MarkForStu1] = await tx
          .select()
          .from(marks)
          .where(eq(marks.studentId, stu1.id))
          .limit(10)
          .then((rows) => rows.filter((r) => r.subjectId === cs502.id));

        if (cs502MarkForStu1) {
          await tx.insert(studentCorrectionRequests).values({
            studentId: stu1.id,
            marksId: cs502MarkForStu1.id,
            subjectId: cs502.id,
            componentId: cs502Reg.ia1Id,
            assignedTeacherId: tea1.id,
            existingMarks: cs502MarkForStu1.marksObtained,
            claimedMarks: 22,
            reasonCode: 'Calculation Error',
            explanation: 'Question 3b (3 marks) was graded on answer booklet page 4 but omitted in the cover total.',
            status: 'submitted',
          });
        }

        // 14. Notifications
        await tx.insert(notifications).values([
          {
            userId: stu1User.id,
            title: 'Semester 4 Official Marksheet Ready',
            message: 'Your official signed marksheet BMS-MS-2025-001 is available for download and QR verification.',
            category: 'result',
          },
          {
            userId: tea1User.id,
            title: 'New Student Correction Request',
            message: 'Aarav Patel (1BM23CS001) submitted a correction request for CS502 Internal Assessment Test 1.',
            category: 'correction',
          },
          {
            userId: coeUser.id,
            title: 'Audit Chain Initialized',
            message: 'Cryptographic hash-chained audit trail initialized and signed by COE office.',
            category: 'security',
          },
        ]);

        // 15. Initial Hash-Chained Audit Entries + Signed Checkpoint
        const audit1 = await appendAuditLog(tx, {
          userId: coeUser.id,
          userRole: 'coe',
          action: 'INSTITUTION_INITIALIZED',
          reason: 'Initial BMS database bootstrap and policy configuration',
          approvalIdentity: 'COE001',
          requestId: 'seed-init-001',
          ipOrSessionRef: 'system-bootstrap',
          details: { institution: 'BMS College of Engineering' },
        });

        await appendAuditLog(tx, {
          userId: tea1User.id,
          userRole: 'teacher',
          action: 'MARKS_BATCH_FINALIZED',
          studentId: stu1.id,
          subjectId: cs501.id,
          examinationId: cs501Reg.examId,
          oldMarks: null,
          newMarks: 21,
          reason: 'Initial Semester 5 IA-1 marks finalization',
          approvalIdentity: 'FAC101',
          newRecordHash: stu1Cs501Ia1MarkId ? sha256Hex(stu1Cs501Ia1MarkId) : audit1.currentAuditHash,
          requestId: 'seed-init-002',
          ipOrSessionRef: 'system-bootstrap',
        });

        await createSignedCheckpoint(tx, coeUser.id);
      });
    } catch (err) {
      seedPromise = null;
      console.error('Seed error:', err);
      throw err;
    }
  })();

  return seedPromise;
}
