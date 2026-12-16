import { sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { notifications, users } from '../../db/schema.ts';

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function notifyUser(
  tx: DbOrTx,
  params: {
    userId: string;
    title: string;
    message: string;
    category: 'marks' | 'correction' | 'result' | 'security' | 'system';
    relatedEntityType?: string;
    relatedEntityId?: string;
  }
) {
  await tx.insert(notifications).values({
    userId: params.userId,
    title: params.title,
    message: params.message,
    category: params.category,
    relatedEntityType: params.relatedEntityType,
    relatedEntityId: params.relatedEntityId,
  });
}

export async function notifyRole(
  tx: DbOrTx,
  role: 'student' | 'teacher' | 'admin' | 'coe',
  params: {
    title: string;
    message: string;
    category: 'marks' | 'correction' | 'result' | 'security' | 'system';
    relatedEntityType?: string;
    relatedEntityId?: string;
  }
) {
  const targets = await tx
    .select({ id: users.id })
    .from(users)
    .where(sql`${users.role} = ${role} AND ${users.isActive} = true`);
  if (targets.length === 0) return;

  await tx.insert(notifications).values(
    targets.map((t) => ({
      userId: t.id,
      title: params.title,
      message: params.message,
      category: params.category,
      relatedEntityType: params.relatedEntityType,
      relatedEntityId: params.relatedEntityId,
    }))
  );
}
