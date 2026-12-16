import { asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditChainCheckpoints,
  auditLogs,
  digitalSignatures,
  marks,
  marksVersions,
  notifications,
  securityEvents,
  users,
} from '../../db/schema.ts';
import {
  canonicalize,
  computeMarksIntegrityHash,
  sha256Hex,
  signPayloadHash,
  verifyPayloadSignature,
} from './cryptoService.ts';

export const GENESIS_AUDIT_HASH = sha256Hex('BMS_AUDIT_GENESIS_V1');

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface AppendAuditParams {
  userId?: string | null;
  userRole: string;
  action: string;
  studentId?: string | null;
  subjectId?: string | null;
  examinationId?: string | null;
  oldMarks?: number | null;
  newMarks?: number | null;
  reason?: string | null;
  approvalIdentity?: string | null;
  previousRecordHash?: string | null;
  newRecordHash?: string | null;
  requestId: string;
  ipOrSessionRef: string;
  details?: Record<string, unknown>;
}

export async function appendAuditLog(tx: DbOrTx, params: AppendAuditParams) {
  // Advisory transaction lock ensures strictly linear hash chain across concurrent requests
  await tx.execute(sql`SELECT pg_advisory_xact_lock(72839101)`);

  const lastRows = await tx
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.sequenceNumber))
    .limit(1);

  const previousAuditHash = lastRows.length > 0 ? lastRows[0].currentAuditHash : GENESIS_AUDIT_HASH;
  const nextSeqEstimate = lastRows.length > 0 ? lastRows[0].sequenceNumber + 1 : 1;
  const createdAt = new Date();

  const payload = canonicalize({
    schema: 'BMS_AUDIT_CHAIN_V1',
    sequenceHint: nextSeqEstimate,
    userId: params.userId ?? null,
    userRole: params.userRole,
    action: params.action,
    studentId: params.studentId ?? null,
    subjectId: params.subjectId ?? null,
    examinationId: params.examinationId ?? null,
    oldMarks: params.oldMarks ?? null,
    newMarks: params.newMarks ?? null,
    reason: params.reason ?? null,
    approvalIdentity: params.approvalIdentity ?? null,
    previousRecordHash: params.previousRecordHash ?? null,
    newRecordHash: params.newRecordHash ?? null,
    previousAuditHash,
    requestId: params.requestId,
    ipOrSessionRef: params.ipOrSessionRef,
    details: params.details ?? {},
    createdAtIso: createdAt.toISOString(),
  });

  const currentAuditHash = sha256Hex(payload);

  const [inserted] = await tx
    .insert(auditLogs)
    .values({
      sequenceNumber: nextSeqEstimate,
      userId: params.userId ?? null,
      userRole: params.userRole,
      action: params.action,
      studentId: params.studentId ?? null,
      subjectId: params.subjectId ?? null,
      examinationId: params.examinationId ?? null,
      oldMarks: params.oldMarks ?? null,
      newMarks: params.newMarks ?? null,
      reason: params.reason ?? null,
      approvalIdentity: params.approvalIdentity ?? null,
      previousRecordHash: params.previousRecordHash ?? null,
      newRecordHash: params.newRecordHash ?? null,
      previousAuditHash,
      currentAuditHash,
      requestId: params.requestId,
      ipOrSessionRef: params.ipOrSessionRef,
      details: {
        ...(params.details ?? {}),
        _hashCanonicalTimestamp: createdAt.toISOString(),
        _hashSequenceHint: nextSeqEstimate,
      },
      createdAt,
    })
    .returning();

  return inserted;
}

export async function recordSecurityEvent(params: {
  eventType: string;
  severity: 'info' | 'warning' | 'critical';
  userId?: string | null;
  actorIdentifier: string;
  ipAddress: string;
  description: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    const [event] = await db
      .insert(securityEvents)
      .values({
        eventType: params.eventType,
        severity: params.severity,
        userId: params.userId ?? null,
        actorIdentifier: params.actorIdentifier,
        ipAddress: params.ipAddress,
        description: params.description,
        metadata: params.metadata ?? {},
      })
      .returning();

    if (params.severity === 'critical' || params.severity === 'warning') {
      const privilegedUsers = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`${users.role} IN ('admin', 'coe') AND ${users.isActive} = true`);
      if (privilegedUsers.length > 0) {
        await db.insert(notifications).values(
          privilegedUsers.map((u) => ({
            userId: u.id,
            title: `Security Alert: ${params.eventType}`,
            message: params.description,
            category: 'security',
            relatedEntityType: 'security_event',
            relatedEntityId: event.id,
          }))
        );
      }
    }
    return event;
  } catch (error) {
    console.error('Failed to log security event:', error);
    return null;
  }
}

export async function verifyFullIntegrity() {
  const logs = await db.select().from(auditLogs).orderBy(asc(auditLogs.sequenceNumber));
  const auditIssues: Array<{ sequenceNumber: number; id: string; issue: string }> = [];

  let expectedPrevHash = GENESIS_AUDIT_HASH;
  let expectedSeq = logs.length > 0 ? logs[0].sequenceNumber : 1;

  for (let i = 0; i < logs.length; i++) {
    const entry = logs[i];
    if (i > 0 && entry.sequenceNumber !== expectedSeq) {
      auditIssues.push({
        sequenceNumber: entry.sequenceNumber,
        id: entry.id,
        issue: `Sequence gap detected (expected ${expectedSeq}, found ${entry.sequenceNumber}) — possible deleted audit record.`,
      });
    }
    expectedSeq = entry.sequenceNumber + 1;

    if (entry.previousAuditHash !== expectedPrevHash) {
      auditIssues.push({
        sequenceNumber: entry.sequenceNumber,
        id: entry.id,
        issue: 'Broken audit chain link: previousAuditHash does not match preceding entry.',
      });
    }

    const detailsObj = { ...(entry.details ?? {}) };
    const canonicalTs =
      typeof detailsObj._hashCanonicalTimestamp === 'string'
        ? detailsObj._hashCanonicalTimestamp
        : entry.createdAt.toISOString();
    const seqHint =
      typeof detailsObj._hashSequenceHint === 'number'
        ? detailsObj._hashSequenceHint
        : entry.sequenceNumber;
    delete detailsObj._hashCanonicalTimestamp;
    delete detailsObj._hashSequenceHint;

    const recomputedPayload = canonicalize({
      schema: 'BMS_AUDIT_CHAIN_V1',
      sequenceHint: seqHint,
      userId: entry.userId ?? null,
      userRole: entry.userRole,
      action: entry.action,
      studentId: entry.studentId ?? null,
      subjectId: entry.subjectId ?? null,
      examinationId: entry.examinationId ?? null,
      oldMarks: entry.oldMarks ?? null,
      newMarks: entry.newMarks ?? null,
      reason: entry.reason ?? null,
      approvalIdentity: entry.approvalIdentity ?? null,
      previousRecordHash: entry.previousRecordHash ?? null,
      newRecordHash: entry.newRecordHash ?? null,
      previousAuditHash: entry.previousAuditHash,
      requestId: entry.requestId,
      ipOrSessionRef: entry.ipOrSessionRef,
      details: detailsObj,
      createdAtIso: canonicalTs,
    });

    const recomputedHash = sha256Hex(recomputedPayload);
    if (recomputedHash !== entry.currentAuditHash) {
      auditIssues.push({
        sequenceNumber: entry.sequenceNumber,
        id: entry.id,
        issue: 'Modified audit entry detected: recomputed SHA-256 hash does not match stored currentAuditHash.',
      });
    }

    expectedPrevHash = entry.currentAuditHash;
  }

  // Verify finalized/published marks records against stored SHA-256 hashes
  const allMarks = await db.select().from(marks);
  const marksIssues: Array<{ marksId: string; issue: string }> = [];

  for (const m of allMarks) {
    if (['finalized', 'corrected', 'published'].includes(m.approvalState)) {
      if (!m.integrityHash || !m.finalizedAt) {
        marksIssues.push({
          marksId: m.id,
          issue: 'Finalized marks record is missing cryptographic integrityHash or finalizedAt timestamp.',
        });
        continue;
      }
      const recomputed = computeMarksIntegrityHash({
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
        approvalState: m.approvalState,
        finalizedAtIso: m.finalizedAt.toISOString(),
      });
      if (recomputed !== m.integrityHash) {
        marksIssues.push({
          marksId: m.id,
          issue: 'Unauthorized marks modification detected: stored integrityHash does not match marks fields.',
        });
      }
    }
  }

  // Verify marks versions consistency
  const versions = await db.select().from(marksVersions);
  for (const v of versions) {
    const matchingMark = allMarks.find((m) => m.id === v.marksId);
    if (!matchingMark) {
      marksIssues.push({ marksId: v.marksId, issue: 'Orphaned marks version without parent record.' });
    }
  }

  // Verify digital signatures
  const sigs = await db.select().from(digitalSignatures);
  const signatureIssues: Array<{ signatureId: string; entityType: string; issue: string }> = [];
  for (const s of sigs) {
    const ok = verifyPayloadSignature(s.payloadHash, s.signatureBase64, s.publicKeyPem);
    if (!ok) {
      signatureIssues.push({
        signatureId: s.id,
        entityType: s.entityType,
        issue: 'Digital signature verification failed (Ed25519 signature mismatch).',
      });
    }
  }

  // Verify audit checkpoints
  const checkpoints = await db
    .select()
    .from(auditChainCheckpoints)
    .orderBy(asc(auditChainCheckpoints.checkpointNumber));
  const checkpointIssues: Array<{ checkpointNumber: number; issue: string }> = [];
  for (const cp of checkpoints) {
    const targetLog = logs.find((l) => l.sequenceNumber === cp.toSequence);
    if (!targetLog || targetLog.currentAuditHash !== cp.chainHeadHash) {
      checkpointIssues.push({
        checkpointNumber: cp.checkpointNumber,
        issue: `Checkpoint #${cp.checkpointNumber} head hash mismatch or missing audit sequence ${cp.toSequence}.`,
      });
    }
  }

  const allPassed =
    auditIssues.length === 0 &&
    marksIssues.length === 0 &&
    signatureIssues.length === 0 &&
    checkpointIssues.length === 0;

  return {
    verifiedAt: new Date().toISOString(),
    overallStatus: allPassed ? 'VERIFIED' : 'INTEGRITY_ALERT',
    summary: {
      totalAuditEntries: logs.length,
      auditIssuesCount: auditIssues.length,
      totalFinalizedMarksChecked: allMarks.filter((m) =>
        ['finalized', 'corrected', 'published'].includes(m.approvalState)
      ).length,
      marksIssuesCount: marksIssues.length,
      totalSignaturesChecked: sigs.length,
      signatureIssuesCount: signatureIssues.length,
      totalCheckpointsChecked: checkpoints.length,
      checkpointIssuesCount: checkpointIssues.length,
    },
    auditIssues,
    marksIssues,
    signatureIssues,
    checkpointIssues,
    latestAuditHash: logs.length > 0 ? logs[logs.length - 1].currentAuditHash : GENESIS_AUDIT_HASH,
  };
}

export async function createSignedCheckpoint(tx: DbOrTx, coeUserId: string) {
  const logs = await tx.select().from(auditLogs).orderBy(asc(auditLogs.sequenceNumber));
  if (logs.length === 0) return null;

  const existing = await tx
    .select()
    .from(auditChainCheckpoints)
    .orderBy(desc(auditChainCheckpoints.checkpointNumber))
    .limit(1);

  const nextCpNumber = existing.length > 0 ? existing[0].checkpointNumber + 1 : 1;
  const fromSeq = existing.length > 0 ? existing[0].toSequence + 1 : logs[0].sequenceNumber;
  const toSeq = logs[logs.length - 1].sequenceNumber;
  const chainHeadHash = logs[logs.length - 1].currentAuditHash;

  const sigData = signPayloadHash(chainHeadHash);
  const [cp] = await tx
    .insert(auditChainCheckpoints)
    .values({
      checkpointNumber: nextCpNumber,
      fromSequence: Math.min(fromSeq, toSeq),
      toSequence: toSeq,
      chainHeadHash,
      createdByUserId: coeUserId,
      verifiedStatus: 'verified',
    })
    .returning();

  const [sig] = await tx
    .insert(digitalSignatures)
    .values({
      entityType: 'audit_checkpoint',
      entityId: cp.id,
      algorithm: sigData.algorithm,
      keyId: sigData.keyId,
      publicKeyPem: sigData.publicKeyPem,
      payloadHash: chainHeadHash,
      signatureBase64: sigData.signatureBase64,
      signedByUserId: coeUserId,
    })
    .returning();

  const [updated] = await tx
    .update(auditChainCheckpoints)
    .set({ signatureId: sig.id })
    .where(eq(auditChainCheckpoints.id, cp.id))
    .returning();

  return { checkpoint: updated, signature: sig };
}
