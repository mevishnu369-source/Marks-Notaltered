import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { examinationComponents, examinations } from '../../db/schema.ts';

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function provisionSubjectExamsInCycle(
  tx: DbOrTx,
  params: {
    cycleId: string;
    subjectId: string;
    subjectCode: string;
    iaDeadline: Date;
    eseDeadline: Date;
    isLocked?: boolean;
  }
) {
  const isLocked = params.isLocked ?? false;
  const iaExamDate = params.iaDeadline.toISOString().slice(0, 10);
  const eseExamDate = params.eseDeadline.toISOString().slice(0, 10);

  let [exIa] = await tx
    .select()
    .from(examinations)
    .where(
      and(
        eq(examinations.examinationCycleId, params.cycleId),
        eq(examinations.subjectId, params.subjectId),
        eq(examinations.examType, 'internal')
      )
    )
    .limit(1);

  if (!exIa) {
    [exIa] = await tx
      .insert(examinations)
      .values({
        examinationCycleId: params.cycleId,
        subjectId: params.subjectId,
        examType: 'internal',
        title: `${params.subjectCode} Internal Assessments`,
        examDate: iaExamDate,
        isLocked,
      })
      .returning();
  }

  const defaultIaComponents = [
    {
      componentKey: 'ia_1',
      name: 'Internal Assessment Test 1',
      maxMarks: 25,
      minPassMarks: 10,
      weightagePercent: 25,
      decimalPrecision: 1,
      deadline: params.iaDeadline,
    },
    {
      componentKey: 'ia_2',
      name: 'Internal Assessment Test 2',
      maxMarks: 25,
      minPassMarks: 10,
      weightagePercent: 25,
      decimalPrecision: 1,
      deadline: params.iaDeadline,
    },
    {
      componentKey: 'ia_3',
      name: 'Internal Assessment Test 3',
      maxMarks: 25,
      minPassMarks: 10,
      weightagePercent: 25,
      decimalPrecision: 1,
      deadline: params.iaDeadline,
    },
    {
      componentKey: 'assignment',
      name: 'Assignments & Quiz',
      maxMarks: 15,
      minPassMarks: 6,
      weightagePercent: 15,
      decimalPrecision: 1,
      deadline: params.iaDeadline,
    },
    {
      componentKey: 'practical',
      name: 'Practical / Lab Assessment',
      maxMarks: 25,
      minPassMarks: 10,
      weightagePercent: 10,
      decimalPrecision: 1,
      deadline: params.iaDeadline,
    },
  ];

  for (const comp of defaultIaComponents) {
    await tx
      .insert(examinationComponents)
      .values({
        examinationId: exIa.id,
        ...comp,
      })
      .onConflictDoNothing();
  }

  let [exEse] = await tx
    .select()
    .from(examinations)
    .where(
      and(
        eq(examinations.examinationCycleId, params.cycleId),
        eq(examinations.subjectId, params.subjectId),
        eq(examinations.examType, 'end_semester')
      )
    )
    .limit(1);

  if (!exEse) {
    [exEse] = await tx
      .insert(examinations)
      .values({
        examinationCycleId: params.cycleId,
        subjectId: params.subjectId,
        examType: 'end_semester',
        title: `${params.subjectCode} End-Semester Examination`,
        examDate: eseExamDate,
        isLocked,
      })
      .returning();
  }

  await tx
    .insert(examinationComponents)
    .values({
      examinationId: exEse.id,
      componentKey: 'ese',
      name: 'End-Semester Examination',
      maxMarks: 100,
      minPassMarks: 40,
      weightagePercent: 60,
      decimalPrecision: 1,
      deadline: params.eseDeadline,
    })
    .onConflictDoNothing();
}
