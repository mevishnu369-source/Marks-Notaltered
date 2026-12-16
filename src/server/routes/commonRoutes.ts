import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { files, notifications } from '../../db/schema.ts';
import { type AuthRequest, requireAuth } from '../middleware/auth.ts';
import { sha256Hex } from '../services/cryptoService.ts';

const router = Router();

const PRIVATE_UPLOAD_DIR = path.resolve(process.cwd(), 'private_uploads');

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: { error: 'Too many file uploads. Please wait before uploading again.' },
});

const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB max
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      return cb(new Error('Only PDF, PNG, and JPEG supporting documents are allowed.'));
    }
    cb(null, true);
  },
});

router.param('id', (_req, res, next, val) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val))) {
    return res.status(400).json({ error: 'Invalid resource UUID identifier.' });
  }
  next();
});

router.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.authUser!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    const unreadCount = rows.filter((n) => !n.isRead).length;
    res.json({ notifications: rows, unreadCount });
  } catch (error) {
    console.error('Fetch notifications error:', error);
    res.status(500).json({ error: 'Unable to fetch notifications.' });
  }
});

router.patch('/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const [updated] = await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, id), eq(notifications.userId, req.authUser!.id)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ notification: updated });
  } catch (error) {
    console.error('Mark notification read error:', error);
    res.status(500).json({ error: 'Unable to update notification.' });
  }
});

router.post('/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.userId, req.authUser!.id));
    res.json({ success: true });
  } catch (error) {
    console.error('Mark all notifications read error:', error);
    res.status(500).json({ error: 'Unable to mark notifications as read.' });
  }
});

router.post('/files/upload', requireAuth, uploadLimiter, upload.single('document'), async (req: AuthRequest, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please attach a valid PDF, PNG, or JPEG file (max 5 MB).' });
    }

    if (!fs.existsSync(PRIVATE_UPLOAD_DIR)) {
      fs.mkdirSync(PRIVATE_UPLOAD_DIR, { recursive: true });
    }

    const ext =
      req.file.mimetype === 'application/pdf'
        ? '.pdf'
        : req.file.mimetype === 'image/png'
          ? '.png'
          : '.jpg';
    const storedName = `${crypto.randomUUID()}${ext}`;
    const resolvedPath = path.resolve(PRIVATE_UPLOAD_DIR, storedName);
    if (!resolvedPath.startsWith(PRIVATE_UPLOAD_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid upload path.' });
    }

    fs.writeFileSync(resolvedPath, req.file.buffer);
    const checksum = sha256Hex(req.file.buffer);

    const [fileRow] = await db
      .insert(files)
      .values({
        originalName: req.file.originalname.slice(0, 120),
        storedName,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
        sha256Checksum: checksum,
        uploadedByUserId: req.authUser!.id,
      })
      .returning();

    res.status(201).json({ file: fileRow });
  } catch (error: any) {
    console.error('File upload error:', error);
    res.status(400).json({ error: error.message || 'File upload failed.' });
  }
});

router.get('/files/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const fileId = String(req.params.id);
    const [fileRow] = await db.select().from(files).where(eq(files.id, fileId)).limit(1);
    if (!fileRow) {
      return res.status(404).json({ error: 'Supporting document not found.' });
    }

    // Only owner, teacher, admin, or COE may download private attachments
    const allowed =
      fileRow.uploadedByUserId === req.authUser!.id ||
      ['teacher', 'admin', 'coe'].includes(req.authUser!.role);

    if (!allowed) {
      return res.status(403).json({ error: 'Forbidden: You do not have access to this private file.' });
    }

    const resolvedPath = path.resolve(PRIVATE_UPLOAD_DIR, fileRow.storedName);
    if (!resolvedPath.startsWith(PRIVATE_UPLOAD_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      return res.status(404).json({ error: 'File contents unavailable on storage.' });
    }

    res.setHeader('Content-Type', fileRow.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileRow.originalName)}"`);
    res.sendFile(resolvedPath);
  } catch (error) {
    console.error('File download error:', error);
    res.status(500).json({ error: 'Unable to retrieve supporting document.' });
  }
});

export default router;
