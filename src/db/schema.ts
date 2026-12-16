import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// 1. Institution configuration (editable institution name, contact details, notices)
export const institutions = pgTable('institutions', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  shortCode: text('short_code').notNull(),
  tagline: text('tagline').notNull().default('Transparency | Integrity | Security'),
  address: text('address').notNull(),
  contactEmail: text('contact_email').notNull(),
  contactPhone: text('contact_phone').notNull(),
  privacyNotice: text('privacy_notice').notNull(),
  copyrightText: text('copyright_text').notNull(),
  logoUrl: text('logo_url').notNull(),
  optionalCoordinatorEnabled: boolean('optional_coordinator_enabled').notNull().default(false),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 2. Users (central identity across all 4 roles)
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    uid: text('uid').unique(), // Optional Firebase UID when linked with Google Sign-In
    role: text('role').notNull(), // 'student' | 'teacher' | 'admin' | 'coe'
    institutionCode: text('institution_code').notNull().unique(), // USN / Teacher ID / Admin ID / COE ID
    email: text('email').notNull().unique(),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    passwordHash: text('password_hash').notNull(),
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    mfaSecret: text('mfa_secret'), // Base32 TOTP secret
    isActive: boolean('is_active').notNull().default(true),
    permissions: jsonb('permissions').$type<Record<string, boolean>>().notNull().default({}),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    check('users_role_check', sql`${table.role} IN ('student', 'teacher', 'admin', 'coe')`),
    index('users_role_idx').on(table.role),
    index('users_email_idx').on(table.email),
  ]
);

// 3. Sessions (server-side session tracking for HttpOnly session cookies)
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    csrfToken: text('csrf_token').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('sessions_user_idx').on(table.userId),
    index('sessions_expires_idx').on(table.expiresAt),
  ]
);

// 4. PasswordResetTokens (single-use, time-limited password reset tokens)
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    usedAt: timestamp('used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('pwd_reset_user_idx').on(table.userId)]
);

// 4b. MfaEmailOtps (single-use, time-limited 6-digit email MFA OTP codes)
export const mfaEmailOtps = pgTable(
  'mfa_email_otps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at').notNull(),
    usedAt: timestamp('used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('mfa_email_otps_user_idx').on(table.userId),
    index('mfa_email_otps_expires_idx').on(table.expiresAt),
  ]
);

// 5. Departments
export const departments = pgTable('departments', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  headName: text('head_name'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 6. Programs / Courses
export const programs = pgTable(
  'programs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    departmentId: uuid('department_id')
      .references(() => departments.id)
      .notNull(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    durationSemesters: integer('duration_semesters').notNull().default(8),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('programs_dept_idx').on(table.departmentId),
    check('programs_duration_check', sql`${table.durationSemesters} > 0`),
  ]
);

// 7. Subjects
export const subjects = pgTable(
  'subjects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    departmentId: uuid('department_id')
      .references(() => departments.id)
      .notNull(),
    programId: uuid('program_id')
      .references(() => programs.id)
      .notNull(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    credits: integer('credits').notNull().default(4),
    semesterNumber: integer('semester_number').notNull().default(1),
    internalWeightage: integer('internal_weightage').notNull().default(40),
    externalWeightage: integer('external_weightage').notNull().default(60),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('subjects_dept_idx').on(table.departmentId),
    index('subjects_prog_idx').on(table.programId),
    check('subjects_credits_check', sql`${table.credits} > 0`),
    check('subjects_weightage_check', sql`${table.internalWeightage} + ${table.externalWeightage} = 100`),
  ]
);

// 8. AcademicYears
export const academicYears = pgTable('academic_years', {
  id: uuid('id').defaultRandom().primaryKey(),
  label: text('label').notNull().unique(), // e.g. 2025-2026
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  isCurrent: boolean('is_current').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. Semesters
export const semesters = pgTable(
  'semesters',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    academicYearId: uuid('academic_year_id')
      .references(() => academicYears.id)
      .notNull(),
    number: integer('number').notNull(),
    label: text('label').notNull(), // e.g. Semester 5
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('semesters_year_num_uidx').on(table.academicYearId, table.number),
    check('semesters_num_check', sql`${table.number} >= 1 AND ${table.number} <= 12`),
  ]
);

// 10. Sections
export const sections = pgTable(
  'sections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    departmentId: uuid('department_id')
      .references(() => departments.id)
      .notNull(),
    programId: uuid('program_id')
      .references(() => programs.id)
      .notNull(),
    semesterId: uuid('semester_id')
      .references(() => semesters.id)
      .notNull(),
    name: text('name').notNull(), // e.g. Section A
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('sections_prog_sem_name_uidx').on(table.programId, table.semesterId, table.name),
  ]
);

// 11. Students
export const students = pgTable(
  'students',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull()
      .unique(),
    usn: text('usn').notNull().unique(),
    departmentId: uuid('department_id')
      .references(() => departments.id)
      .notNull(),
    programId: uuid('program_id')
      .references(() => programs.id)
      .notNull(),
    academicYearId: uuid('academic_year_id')
      .references(() => academicYears.id)
      .notNull(),
    currentSemesterId: uuid('current_semester_id')
      .references(() => semesters.id)
      .notNull(),
    sectionId: uuid('section_id')
      .references(() => sections.id)
      .notNull(),
    photoUrl: text('photo_url'),
    enrollmentStatus: text('enrollment_status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('students_dept_idx').on(table.departmentId),
    index('students_section_idx').on(table.sectionId),
  ]
);

// 12. Teachers
export const teachers = pgTable(
  'teachers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull()
      .unique(),
    teacherCode: text('teacher_code').notNull().unique(),
    departmentId: uuid('department_id')
      .references(() => departments.id)
      .notNull(),
    designation: text('designation').notNull().default('Assistant Professor'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('teachers_dept_idx').on(table.departmentId)]
);

// 13. Administrators
export const administrators = pgTable('administrators', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .references(() => users.id)
    .notNull()
    .unique(),
  adminCode: text('admin_code').notNull().unique(),
  departmentScope: text('department_scope').notNull().default('All Departments'),
  canPublishResults: boolean('can_publish_results').notNull().default(false), // Disabled by default per spec
  createdByCoeUserId: uuid('created_by_coe_user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 14. ControllersOfExaminations
export const controllersOfExaminations = pgTable('controllers_of_examinations', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .references(() => users.id)
    .notNull()
    .unique(),
  coeCode: text('coe_code').notNull().unique(),
  officeTitle: text('office_title').notNull().default('Controller of Examinations'),
  appointedAt: timestamp('appointed_at').defaultNow().notNull(),
});

// 15. TeacherAssignments
export const teacherAssignments = pgTable(
  'teacher_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    teacherId: uuid('teacher_id')
      .references(() => teachers.id)
      .notNull(),
    subjectId: uuid('subject_id')
      .references(() => subjects.id)
      .notNull(),
    sectionId: uuid('section_id')
      .references(() => sections.id)
      .notNull(),
    academicYearId: uuid('academic_year_id')
      .references(() => academicYears.id)
      .notNull(),
    semesterId: uuid('semester_id')
      .references(() => semesters.id)
      .notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('teacher_assign_uidx').on(
      table.teacherId,
      table.subjectId,
      table.sectionId,
      table.academicYearId,
      table.semesterId
    ),
    index('teacher_assign_teacher_idx').on(table.teacherId),
  ]
);

// 16. ExaminationCycles
export const examinationCycles = pgTable(
  'examination_cycles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    academicYearId: uuid('academic_year_id')
      .references(() => academicYears.id)
      .notNull(),
    semesterId: uuid('semester_id')
      .references(() => semesters.id)
      .notNull(),
    cycleType: text('cycle_type').notNull().default('regular'), // 'regular' | 'supplementary'
    status: text('status').notNull().default('open'), // 'open' | 'marks_locked' | 'consolidated' | 'published' | 'archived'
    iaDeadline: timestamp('ia_deadline').notNull(),
    eseDeadline: timestamp('ese_deadline').notNull(),
    revaluationOpenAt: timestamp('revaluation_open_at').notNull(),
    revaluationCloseAt: timestamp('revaluation_close_at').notNull(),
    moderationRuleNote: text('moderation_rule_note'),
    createdByUserId: uuid('created_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    check('exam_cycle_type_check', sql`${table.cycleType} IN ('regular', 'supplementary')`),
    check(
      'exam_cycle_status_check',
      sql`${table.status} IN ('open', 'marks_locked', 'consolidated', 'published', 'archived')`
    ),
  ]
);

// 17. Examinations
export const examinations = pgTable(
  'examinations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    examinationCycleId: uuid('examination_cycle_id')
      .references(() => examinationCycles.id)
      .notNull(),
    subjectId: uuid('subject_id')
      .references(() => subjects.id)
      .notNull(),
    examType: text('exam_type').notNull(), // 'internal' | 'practical' | 'end_semester' | 'supplementary'
    title: text('title').notNull(),
    examDate: text('exam_date').notNull(),
    isLocked: boolean('is_locked').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('exams_cycle_subj_type_uidx').on(table.examinationCycleId, table.subjectId, table.examType),
    index('exams_cycle_idx').on(table.examinationCycleId),
  ]
);

// 18. ExaminationComponents
export const examinationComponents = pgTable(
  'examination_components',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    examinationId: uuid('examination_id')
      .references(() => examinations.id)
      .notNull(),
    componentKey: text('component_key').notNull(), // 'ia_1' | 'ia_2' | 'ia_3' | 'assignment' | 'practical' | 'ese'
    name: text('name').notNull(),
    maxMarks: doublePrecision('max_marks').notNull(),
    minPassMarks: doublePrecision('min_pass_marks').notNull().default(0),
    weightagePercent: doublePrecision('weightage_percent').notNull().default(100),
    decimalPrecision: integer('decimal_precision').notNull().default(1),
    deadline: timestamp('deadline').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('exam_comp_exam_key_uidx').on(table.examinationId, table.componentKey),
    check('exam_comp_max_check', sql`${table.maxMarks} > 0`),
    check('exam_comp_pass_check', sql`${table.minPassMarks} >= 0 AND ${table.minPassMarks} <= ${table.maxMarks}`),
  ]
);

// 19. Files / Attachments (private server storage metadata)
export const files = pgTable('files', {
  id: uuid('id').defaultRandom().primaryKey(),
  originalName: text('original_name').notNull(),
  storedName: text('stored_name').notNull().unique(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256Checksum: text('sha256_checksum').notNull(),
  uploadedByUserId: uuid('uploaded_by_user_id')
    .references(() => users.id)
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 20. DigitalSignatures (Ed25519 asymmetric cryptographic signatures)
export const digitalSignatures = pgTable(
  'digital_signatures',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    entityType: text('entity_type').notNull(), // 'marks_batch' | 'result_publication' | 'audit_checkpoint' | 'marksheet'
    entityId: uuid('entity_id').notNull(),
    algorithm: text('algorithm').notNull().default('Ed25519'),
    keyId: text('key_id').notNull(),
    publicKeyPem: text('public_key_pem').notNull(),
    payloadHash: text('payload_hash').notNull(),
    signatureBase64: text('signature_base64').notNull(),
    signedByUserId: uuid('signed_by_user_id')
      .references(() => users.id)
      .notNull(),
    signedAt: timestamp('signed_at').defaultNow().notNull(),
  },
  (table) => [index('dig_sig_entity_idx').on(table.entityType, table.entityId)]
);

// 21. Marks (current marks record with unique constraint preventing duplicates)
export const marks = pgTable(
  'marks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    studentId: uuid('student_id')
      .references(() => students.id)
      .notNull(),
    subjectId: uuid('subject_id')
      .references(() => subjects.id)
      .notNull(),
    examinationId: uuid('examination_id')
      .references(() => examinations.id)
      .notNull(),
    componentId: uuid('component_id')
      .references(() => examinationComponents.id)
      .notNull(),
    academicYearId: uuid('academic_year_id')
      .references(() => academicYears.id)
      .notNull(),
    semesterId: uuid('semester_id')
      .references(() => semesters.id)
      .notNull(),
    enteredByUserId: uuid('entered_by_user_id')
      .references(() => users.id)
      .notNull(),
    marksObtained: doublePrecision('marks_obtained').notNull(),
    maxMarks: doublePrecision('max_marks').notNull(),
    attendanceStatus: text('attendance_status').notNull().default('present'), // 'present' | 'absent' | 'malpractice' | 'withheld'
    remarks: text('remarks'),
    approvalState: text('approval_state').notNull().default('draft'), // 'draft' | 'submitted' | 'finalized' | 'corrected' | 'published'
    currentVersion: integer('current_version').notNull().default(1),
    integrityHash: text('integrity_hash'),
    previousHash: text('previous_hash'),
    batchSignatureId: uuid('batch_signature_id').references(() => digitalSignatures.id),
    isLocked: boolean('is_locked').notNull().default(false),
    finalizedAt: timestamp('finalized_at'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('marks_unique_record_uidx').on(
      table.studentId,
      table.subjectId,
      table.componentId,
      table.academicYearId,
      table.semesterId
    ),
    index('marks_student_idx').on(table.studentId),
    index('marks_subject_idx').on(table.subjectId),
    check('marks_non_negative_check', sql`${table.marksObtained} >= 0`),
    check('marks_max_bound_check', sql`${table.marksObtained} <= ${table.maxMarks}`),
    check('marks_att_status_check', sql`${table.attendanceStatus} IN ('present', 'absent', 'malpractice', 'withheld')`),
    check('marks_approval_state_check', sql`${table.approvalState} IN ('draft', 'submitted', 'finalized', 'corrected', 'published')`),
  ]
);

// 22. MarksVersions (append-only version history stored separately from current marks)
export const marksVersions = pgTable(
  'marks_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    marksId: uuid('marks_id')
      .references(() => marks.id)
      .notNull(),
    versionNumber: integer('version_number').notNull(),
    studentId: uuid('student_id')
      .references(() => students.id)
      .notNull(),
    subjectId: uuid('subject_id')
      .references(() => subjects.id)
      .notNull(),
    examinationId: uuid('examination_id')
      .references(() => examinations.id)
      .notNull(),
    componentId: uuid('component_id')
      .references(() => examinationComponents.id)
      .notNull(),
    marksObtained: doublePrecision('marks_obtained').notNull(),
    maxMarks: doublePrecision('max_marks').notNull(),
    attendanceStatus: text('attendance_status').notNull(),
    approvalState: text('approval_state').notNull(),
    enteredByUserId: uuid('entered_by_user_id')
      .references(() => users.id)
      .notNull(),
    approvedByUserId: uuid('approved_by_user_id').references(() => users.id),
    changeReason: text('change_reason').notNull(),
    integrityHash: text('integrity_hash').notNull(),
    previousHash: text('previous_hash'),
    isPostPublication: boolean('is_post_publication').notNull().default(false),
    finalizedAt: timestamp('finalized_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('marks_ver_uidx').on(table.marksId, table.versionNumber),
    index('marks_ver_student_idx').on(table.studentId),
  ]
);

// 23. StudentCorrectionRequests (separate workflow from teacher correction recommendations)
export const studentCorrectionRequests = pgTable(
  'student_correction_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    studentId: uuid('student_id')
      .references(() => students.id)
      .notNull(),
    marksId: uuid('marks_id')
      .references(() => marks.id)
      .notNull(),
    subjectId: uuid('subject_id')
      .references(() => subjects.id)
      .notNull(),
    componentId: uuid('component_id')
      .references(() => examinationComponents.id)
      .notNull(),
    assignedTeacherId: uuid('assigned_teacher_id').references(() => teachers.id),
    existingMarks: doublePrecision('existing_marks').notNull(),
    claimedMarks: doublePrecision('claimed_marks'),
    reasonCode: text('reason_code').notNull(),
    explanation: text('explanation').notNull(),
    attachmentId: uuid('attachment_id').references(() => files.id),
    status: text('status').notNull().default('submitted'),
    reviewerComment: text('reviewer_comment'),
    isPostPublication: boolean('is_post_publication').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('stu_corr_student_idx').on(table.studentId),
    index('stu_corr_teacher_idx').on(table.assignedTeacherId),
    check(
      'stu_corr_status_check',
      sql`${table.status} IN ('submitted', 'under_teacher_review', 'returned_for_info', 'forwarded_to_admin', 'approved', 'rejected', 'escalated_to_coe', 'resolved', 'awaiting_post_publication_review')`
    ),
  ]
);

// 24. TeacherCorrectionRecommendations (enforced atomic attempt limits)
export const teacherCorrectionRecommendations = pgTable(
  'teacher_correction_recommendations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    teacherId: uuid('teacher_id')
      .references(() => teachers.id)
      .notNull(),
    studentId: uuid('student_id')
      .references(() => students.id)
      .notNull(),
    marksId: uuid('marks_id')
      .references(() => marks.id)
      .notNull(),
    studentRequestId: uuid('student_request_id').references(() => studentCorrectionRequests.id),
    existingMarks: doublePrecision('existing_marks').notNull(),
    proposedMarks: doublePrecision('proposed_marks').notNull(),
    maxMarks: doublePrecision('max_marks').notNull(),
    reasonCode: text('reason_code').notNull(),
    explanation: text('explanation').notNull(),
    recommendationNote: text('recommendation_note').notNull(),
    attachmentId: uuid('attachment_id').references(() => files.id),
    attemptNumber: integer('attempt_number').notNull(),
    flaggedForAdditionalReview: boolean('flagged_for_additional_review').notNull().default(false),
    isPostPublication: boolean('is_post_publication').notNull().default(false),
    status: text('status').notNull().default('pending_admin'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('teach_rec_marks_idx').on(table.marksId),
    index('teach_rec_teacher_idx').on(table.teacherId),
    check('teach_rec_proposed_check', sql`${table.proposedMarks} >= 0 AND ${table.proposedMarks} <= ${table.maxMarks}`),
    check(
      'teach_rec_status_check',
      sql`${table.status} IN ('pending_admin', 'returned_for_info', 'approved', 'rejected', 'escalated_to_coe', 'coe_approved', 'coe_rejected', 'blocked_limit')`
    ),
  ]
);

// 25. AdminVerificationRecords
export const adminVerificationRecords = pgTable(
  'admin_verification_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    recommendationId: uuid('recommendation_id')
      .references(() => teacherCorrectionRecommendations.id)
      .notNull(),
    adminUserId: uuid('admin_user_id')
      .references(() => users.id)
      .notNull(),
    decision: text('decision').notNull(), // 'verified' | 'requested_info' | 'approved_routine' | 'rejected' | 'escalated_to_coe'
    remarks: text('remarks').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('admin_verif_rec_idx').on(table.recommendationId)]
);

// 26. COEApprovals
export const coeApprovals = pgTable(
  'coe_approvals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    targetType: text('target_type').notNull(), // 'correction' | 'policy_change' | 'result_consolidation' | 'result_publication' | 'post_publication_correction'
    targetId: uuid('target_id').notNull(),
    coeUserId: uuid('coe_user_id')
      .references(() => users.id)
      .notNull(),
    decision: text('decision').notNull(), // 'approved' | 'rejected' | 'returned'
    documentedReason: text('documented_reason').notNull(),
    attachmentId: uuid('attachment_id').references(() => files.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('coe_approvals_target_idx').on(table.targetType, table.targetId)]
);

// 27. AuditLogs (append-only hash-chained audit trail)
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sequenceNumber: serial('sequence_number').notNull().unique(),
    userId: uuid('user_id').references(() => users.id),
    userRole: text('user_role').notNull(),
    action: text('action').notNull(),
    studentId: uuid('student_id').references(() => students.id),
    subjectId: uuid('subject_id').references(() => subjects.id),
    examinationId: uuid('examination_id').references(() => examinations.id),
    oldMarks: doublePrecision('old_marks'),
    newMarks: doublePrecision('new_marks'),
    reason: text('reason'),
    approvalIdentity: text('approval_identity'),
    previousRecordHash: text('previous_record_hash'),
    newRecordHash: text('new_record_hash'),
    previousAuditHash: text('previous_audit_hash').notNull(),
    currentAuditHash: text('current_audit_hash').notNull().unique(),
    requestId: text('request_id').notNull(),
    ipOrSessionRef: text('ip_or_session_ref').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_seq_idx').on(table.sequenceNumber),
    index('audit_action_idx').on(table.action),
    index('audit_student_idx').on(table.studentId),
  ]
);

// 28. AuditChainCheckpoints
export const auditChainCheckpoints = pgTable('audit_chain_checkpoints', {
  id: uuid('id').defaultRandom().primaryKey(),
  checkpointNumber: integer('checkpoint_number').notNull().unique(),
  fromSequence: integer('from_sequence').notNull(),
  toSequence: integer('to_sequence').notNull(),
  chainHeadHash: text('chain_head_hash').notNull(),
  signatureId: uuid('signature_id').references(() => digitalSignatures.id),
  createdByUserId: uuid('created_by_user_id')
    .references(() => users.id)
    .notNull(),
  verifiedStatus: text('verified_status').notNull().default('verified'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 29. Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    category: text('category').notNull(), // 'marks' | 'correction' | 'result' | 'security' | 'system'
    relatedEntityType: text('related_entity_type'),
    relatedEntityId: uuid('related_entity_id'),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('notif_user_read_idx').on(table.userId, table.isRead)]
);

// 30. CorrectionPolicies
export const correctionPolicies = pgTable(
  'correction_policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    maxTeacherAttempts: integer('max_teacher_attempts').notNull().default(2),
    maxStudentRequestsPerComponent: integer('max_student_requests_per_component').notNull().default(1),
    requireAttachmentForPostPub: boolean('require_attachment_for_post_pub').notNull().default(true),
    requireAdditionalReviewForOther: boolean('require_additional_review_for_other').notNull().default(true),
    allowAdminRoutinePrePubApproval: boolean('allow_admin_routine_pre_pub_approval').notNull().default(true),
    allowedReasons: jsonb('allowed_reasons').$type<string[]>().notNull(),
    proposedByAdminId: uuid('proposed_by_admin_id').references(() => users.id),
    approvedByCoeId: uuid('approved_by_coe_id').references(() => users.id),
    status: text('status').notNull().default('active'), // 'active' | 'pending_coe_approval' | 'superseded'
    changeReason: text('change_reason').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    check('corr_pol_attempts_check', sql`${table.maxTeacherAttempts} >= 1 AND ${table.maxTeacherAttempts} <= 10`),
    check('corr_pol_stu_req_check', sql`${table.maxStudentRequestsPerComponent} >= 1 AND ${table.maxStudentRequestsPerComponent} <= 5`),
  ]
);

// 31. GradingRules
export const gradingRules = pgTable(
  'grading_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    iaWeightagePercent: integer('ia_weightage_percent').notNull().default(40),
    eseWeightagePercent: integer('ese_weightage_percent').notNull().default(60),
    passThresholdPercent: integer('pass_threshold_percent').notNull().default(40),
    gradeScale: jsonb('grade_scale')
      .$type<Array<{ minPercent: number; maxPercent: number; grade: string; gradePoint: number }>>()
      .notNull(),
    isActive: boolean('is_active').notNull().default(true),
    approvedByCoeId: uuid('approved_by_coe_id').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    check('grading_weight_sum_check', sql`${table.iaWeightagePercent} + ${table.eseWeightagePercent} = 100`),
  ]
);

// 32. ResultPublications (consolidated official & versioned marksheets with QR verification)
export const resultPublications = pgTable(
  'result_publications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    marksheetCode: text('marksheet_code').notNull().unique(),
    studentId: uuid('student_id')
      .references(() => students.id)
      .notNull(),
    examinationCycleId: uuid('examination_cycle_id')
      .references(() => examinationCycles.id)
      .notNull(),
    academicYearId: uuid('academic_year_id')
      .references(() => academicYears.id)
      .notNull(),
    semesterId: uuid('semester_id')
      .references(() => semesters.id)
      .notNull(),
    totalMarksObtained: doublePrecision('total_marks_obtained').notNull(),
    totalMaxMarks: doublePrecision('total_max_marks').notNull(),
    percentage: doublePrecision('percentage').notNull(),
    sgpa: doublePrecision('sgpa').notNull(),
    cgpa: doublePrecision('cgpa').notNull(),
    overallResultStatus: text('overall_result_status').notNull(), // 'official_published' | 'provisional' | 'withheld' | 'absent' | 'malpractice_review' | 'supplementary' | 'superseded'
    version: integer('version').notNull().default(1),
    supersededById: uuid('superseded_by_id'),
    consolidatedSnapshot: jsonb('consolidated_snapshot').$type<Record<string, unknown>>().notNull(),
    snapshotHash: text('snapshot_hash').notNull(),
    signatureId: uuid('signature_id').references(() => digitalSignatures.id),
    publishedByUserId: uuid('published_by_user_id')
      .references(() => users.id)
      .notNull(),
    publishedAt: timestamp('published_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('res_pub_student_idx').on(table.studentId),
    index('res_pub_cycle_idx').on(table.examinationCycleId),
  ]
);

// 33. SecurityEvents (failed logins, brute force, unauthorized API attempts, tampering detections)
export const securityEvents = pgTable(
  'security_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventType: text('event_type').notNull(),
    severity: text('severity').notNull().default('warning'), // 'info' | 'warning' | 'critical'
    userId: uuid('user_id').references(() => users.id),
    actorIdentifier: text('actor_identifier').notNull(),
    ipAddress: text('ip_address').notNull(),
    description: text('description').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    isResolved: boolean('is_resolved').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('sec_events_severity_idx').on(table.severity),
    check('sec_events_sev_check', sql`${table.severity} IN ('info', 'warning', 'critical')`),
  ]
);

// Relations
export const usersRelations = relations(users, ({ one }) => ({
  studentProfile: one(students, { fields: [users.id], references: [students.userId] }),
  teacherProfile: one(teachers, { fields: [users.id], references: [teachers.userId] }),
  adminProfile: one(administrators, { fields: [users.id], references: [administrators.userId] }),
  coeProfile: one(controllersOfExaminations, {
    fields: [users.id],
    references: [controllersOfExaminations.userId],
  }),
}));

export const studentsRelations = relations(students, ({ one }) => ({
  user: one(users, { fields: [students.userId], references: [users.id] }),
  department: one(departments, { fields: [students.departmentId], references: [departments.id] }),
  program: one(programs, { fields: [students.programId], references: [programs.id] }),
  academicYear: one(academicYears, { fields: [students.academicYearId], references: [academicYears.id] }),
  semester: one(semesters, { fields: [students.currentSemesterId], references: [semesters.id] }),
  section: one(sections, { fields: [students.sectionId], references: [sections.id] }),
}));

export const teachersRelations = relations(teachers, ({ one }) => ({
  user: one(users, { fields: [teachers.userId], references: [users.id] }),
  department: one(departments, { fields: [teachers.departmentId], references: [departments.id] }),
}));
