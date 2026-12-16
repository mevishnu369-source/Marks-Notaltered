import crypto from 'crypto';
import firebaseConfig from '../../../firebase-applet-config.json' with { type: 'json' };

const SECRET_SEED =
  process.env.SESSION_SECRET ||
  crypto
    .createHash('sha256')
    .update(`bms-dev-seed-${firebaseConfig.projectId}-${process.env.SQL_DB_NAME || 'local'}`)
    .digest('hex');

const SESSION_HMAC_KEY = crypto.createHash('sha256').update(`session:${SECRET_SEED}`).digest();
const CAPTCHA_HMAC_KEY = crypto.createHash('sha256').update(`captcha:${SECRET_SEED}`).digest();

// In-memory single-use captcha nonces (with expiry cleanup)
const usedCaptchaNonces = new Map<string, number>();

// Asymmetric Ed25519 keypair for digital signatures (private key never leaves server)
let cachedKeyPair: { privateKey: crypto.KeyObject; publicKeyPem: string; keyId: string } | null = null;

function getSigningKeyPair() {
  if (cachedKeyPair) return cachedKeyPair;

  if (process.env.BMS_SIGNING_PRIVATE_KEY) {
    const privateKey = crypto.createPrivateKey(process.env.BMS_SIGNING_PRIVATE_KEY);
    const publicKey = crypto.createPublicKey(privateKey);
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const keyId = crypto.createHash('sha256').update(publicKeyPem).digest('hex').slice(0, 16);
    cachedKeyPair = { privateKey, publicKeyPem, keyId };
    return cachedKeyPair;
  }

  // Deterministic Ed25519 seed derived from server-only secret so dev restarts preserve verifiability,
  // while keeping private key strictly in server memory.
  const edSeed = crypto.createHash('sha256').update(`ed25519:${SECRET_SEED}`).digest();
  // Build PKCS8 DER wrapper for 32-byte Ed25519 seed (RFC 8410)
  const pkcs8Prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  const pkcs8Der = Buffer.concat([pkcs8Prefix, edSeed]);
  const privateKey = crypto.createPrivateKey({ key: pkcs8Der, format: 'der', type: 'pkcs8' });
  const publicKey = crypto.createPublicKey(privateKey);
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const keyId = crypto.createHash('sha256').update(publicKeyPem).digest('hex').slice(0, 16);

  cachedKeyPair = { privateKey, publicKeyPem, keyId };
  return cachedKeyPair;
}

export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    const parts = keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`);
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(String(value));
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export interface MarksHashPayload {
  studentId: string;
  subjectId: string;
  examinationId: string;
  componentId: string;
  marksObtained: number;
  maxMarks: number;
  recordVersion: number;
  academicYearId: string;
  semesterId: string;
  enteredByUserId: string;
  approvalState: string;
  finalizedAtIso: string;
}

export function computeMarksIntegrityHash(payload: MarksHashPayload): string {
  const canonical = canonicalize({
    schema: 'BMS_MARKS_HASH_V1',
    studentId: payload.studentId,
    subjectId: payload.subjectId,
    examinationId: payload.examinationId,
    componentId: payload.componentId,
    marksObtained: Number(payload.marksObtained.toFixed(4)),
    maxMarks: Number(payload.maxMarks.toFixed(4)),
    recordVersion: payload.recordVersion,
    academicYearId: payload.academicYearId,
    semesterId: payload.semesterId,
    enteredByUserId: payload.enteredByUserId,
    approvalState: payload.approvalState,
    finalizedAtIso: payload.finalizedAtIso,
  });
  return sha256Hex(canonical);
}

export function signPayloadHash(payloadHash: string): {
  algorithm: string;
  keyId: string;
  publicKeyPem: string;
  signatureBase64: string;
} {
  const { privateKey, publicKeyPem, keyId } = getSigningKeyPair();
  const signature = crypto.sign(null, Buffer.from(payloadHash, 'utf8'), privateKey);
  return {
    algorithm: 'Ed25519',
    keyId,
    publicKeyPem,
    signatureBase64: signature.toString('base64'),
  };
}

export function verifyPayloadSignature(
  payloadHash: string,
  signatureBase64: string,
  publicKeyPem: string
): boolean {
  try {
    const publicKey = crypto.createPublicKey(publicKeyPem);
    return crypto.verify(null, Buffer.from(payloadHash, 'utf8'), publicKey, Buffer.from(signatureBase64, 'base64'));
  } catch {
    return false;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(`scrypt$${salt}$${derivedKey.toString('hex')}`);
    });
  });
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  return new Promise((resolve) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
      if (err) return resolve(false);
      const expected = Buffer.from(hashHex, 'hex');
      if (expected.length !== derivedKey.length) return resolve(false);
      resolve(crypto.timingSafeEqual(expected, derivedKey));
    });
  });
}

export function hashToken(token: string): string {
  return crypto.createHmac('sha256', SESSION_HMAC_KEY).update(token).digest('hex');
}

export function generateRandomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

// Base32 RFC 4648 decode for TOTP MFA
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(length = 20): string {
  const bytes = crypto.randomBytes(length);
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    output += BASE32_ALPHABET[bytes[i] % 32];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secret: string, timestampMs = Date.now()): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(timestampMs / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1000000;
  return code.toString().padStart(6, '0');
}

export function verifyTotpCode(secret: string, submittedCode: string): boolean {
  const normalized = submittedCode.trim();
  if (!/^\d{6}$/.test(normalized)) return false;
  const now = Date.now();
  // Allow +/- 1 step (30s) clock drift
  for (const offsetSteps of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, now + offsetSteps * 30000);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(normalized))) {
      return true;
    }
  }
  return false;
}

// HMAC-signed single-use challenge CAPTCHA (with rendered SVG)
export function createCaptchaChallenge(): { token: string; svg: string; promptText: string } {
  const now = Date.now();
  for (const [nonce, exp] of usedCaptchaNonces.entries()) {
    if (exp < now) usedCaptchaNonces.delete(nonce);
  }

  const a = crypto.randomInt(11, 49);
  const b = crypto.randomInt(3, 19);
  const op = crypto.randomInt(0, 2) === 0 ? '+' : '-';
  const answer = op === '+' ? a + b : a - b;
  const nonce = crypto.randomBytes(12).toString('hex');
  const exp = now + 5 * 60 * 1000;

  const payload = `${nonce}.${exp}.${answer}`;
  const sig = crypto.createHmac('sha256', CAPTCHA_HMAC_KEY).update(payload).digest('hex');
  const token = Buffer.from(`${nonce}.${exp}.${sig}`).toString('base64url');

  const promptText = `${a} ${op} ${b} = ?`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="170" height="44" viewBox="0 0 170 44" role="img" aria-label="Security verification challenge">
    <rect width="170" height="44" rx="6" fill="#f1f5f9" stroke="#cbd5e1"/>
    <path d="M8 ${crypto.randomInt(10, 34)} Q 85 ${crypto.randomInt(4, 40)}, 162 ${crypto.randomInt(10, 34)}" stroke="#94a3b8" stroke-width="1.2" fill="none" opacity="0.6"/>
    <path d="M12 ${crypto.randomInt(10, 34)} L 158 ${crypto.randomInt(10, 34)}" stroke="#cbd5e1" stroke-width="1" opacity="0.8"/>
    <text x="85" y="28" text-anchor="middle" font-family="monospace" font-size="18" font-weight="700" fill="#0f2142" letter-spacing="2">${a} ${op} ${b} = ?</text>
  </svg>`;

  return { token, svg, promptText };
}

export function verifyCaptchaChallenge(token: string, userAnswer: string): boolean {
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const [nonce, expStr, sig] = decoded.split('.');
    if (!nonce || !expStr || !sig) return false;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) return false;
    if (usedCaptchaNonces.has(nonce)) return false;

    const answerNum = Number(userAnswer.trim());
    if (!Number.isInteger(answerNum)) return false;

    const expectedPayload = `${nonce}.${exp}.${answerNum}`;
    const expectedSig = crypto.createHmac('sha256', CAPTCHA_HMAC_KEY).update(expectedPayload).digest('hex');
    if (expectedSig.length !== sig.length) return false;
    const valid = crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(sig));
    if (valid) {
      usedCaptchaNonces.set(nonce, exp);
    }
    return valid;
  } catch {
    return false;
  }
}

// Single-use HMAC MFA step-2 challenge tokens (10-minute TTL)
const usedMfaChallengeNonces = new Map<string, number>();

export function generateEmailOtpCode(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function createMfaChallengeToken(userId: string, role: string): string {
  const now = Date.now();
  for (const [nonce, exp] of usedMfaChallengeNonces.entries()) {
    if (exp < now) usedMfaChallengeNonces.delete(nonce);
  }
  const nonce = crypto.randomBytes(16).toString('hex');
  const exp = now + 10 * 60 * 1000;
  const payload = `${nonce}.${exp}.${userId}.${role}`;
  const sig = crypto.createHmac('sha256', SESSION_HMAC_KEY).update(payload).digest('hex');
  return Buffer.from(`${nonce}.${exp}.${userId}.${role}.${sig}`).toString('base64url');
}

export function verifyMfaChallengeToken(
  token: string,
  consumeNonce = false
): { userId: string; role: string } | null {
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const parts = decoded.split('.');
    if (parts.length !== 5) return null;
    const [nonce, expStr, userId, role, sig] = parts;
    if (!nonce || !expStr || !userId || !role || !sig) return null;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) return null;
    if (usedMfaChallengeNonces.has(nonce)) return null;

    const expectedPayload = `${nonce}.${exp}.${userId}.${role}`;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_HMAC_KEY)
      .update(expectedPayload)
      .digest('hex');
    if (expectedSig.length !== sig.length) return null;
    const valid = crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(sig));
    if (!valid) return null;

    if (consumeNonce) {
      usedMfaChallengeNonces.set(nonce, exp);
    }
    return { userId, role };
  } catch {
    return null;
  }
}

