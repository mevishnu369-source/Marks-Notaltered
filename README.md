# BMS – Secure Student Marks Management System

**Tagline:** *"Every Mark Matters. Every Change Is Verified. Every Result Is Trusted."*

A **tamper-evident and cryptographically verifiable** academic records, internal assessment, semester examination, correction governance, and official result publication platform designed for colleges and universities.

> **Integrity Clarification:** BMS does **not** claim blockchain storage or mathematical/absolute immutability. Instead, BMS establishes **strong tamper-evidence and cryptographic verifiability** by combining canonical SHA-256 record hashing, append-only hash-chained audit logs, Ed25519 asymmetric digital signatures, database foreign/unique/check constraints, transactional locking, and strict server-side Role-Based Access Control (RBAC).

---

## 1. Project Overview

Once official semester results are published, marks must never be silently altered. Every authorized change must be justified, approved, versioned, and cryptographically verifiable.

BMS separates academic examination workflows across four dedicated portals:
1. **Student** — View personal academic profile, internal & end-semester marks, SGPA/CGPA, correction request status, notifications, and download Ed25519-verified PDF marksheets. Submit revaluation/correction requests within COE-configured windows and request limits.
2. **Teacher / Faculty** — Enter draft marks for assigned subjects/sections only, review marks, finalize and lock marks (generating canonical SHA-256 hashes + Ed25519 signatures), review student correction requests, and submit correction recommendations subject to atomic backend attempt limits.
3. **Administrator** — Provision Student and Teacher accounts, manage departments/programs/subjects/semesters/sections and teacher assignments, review routine pre-publication corrections, propose correction policy updates (requiring COE approval), and export authorized CSV reports. Official result publication permission is **disabled by default**.
4. **Controller of Examinations (COE)** — Highest examination authority. Provisions and manages Administrator accounts (with mandatory TOTP MFA), manages examination cycles and deadlines, monitors marks completeness, consolidates semester results, runs pre-publication validation checks, publishes official results, authorizes post-publication corrections (which preserve history and reissue marksheets marked with `superseded` lineage), audits cryptographic integrity, and monitors security events.

*(An optional 5th role flag, `optionalCoordinatorEnabled`, exists at the institution configuration layer for future Department Exam Coordinator workflows without complicating the 4-role architecture.)*

---

## 2. Technology Stack

### Frontend
- **React 19 + TypeScript** (`vite` SPA)
- **Tailwind CSS v4** (`@tailwindcss/vite`)
- **React Router** (`react-router-dom`)
- **Lucide React** icons & **Recharts** dashboard charts

### Backend
- **Node.js + Express.js + TypeScript** (`server.ts`, running Vite middleware in dev and static `dist/` in production)
- **Zod** schema validation on API endpoints
- **Express Rate Limit** on login, password reset, correction submissions, and file uploads
- **PDFKit & QRCode** for server-side PDF marksheets and verification QR codes
- **Multer** for validated private attachment uploads (`private_uploads/`)

### Database
- **Managed Cloud SQL for PostgreSQL** (provisioned via AI Studio Cloud SQL integration)
- **Drizzle ORM** (`drizzle-orm/node-postgres` + `pg`) — *Note: Drizzle ORM is used in place of Prisma to align with the managed Cloud SQL PostgreSQL runtime and schema push tooling.*
- **33 Normalized PostgreSQL Tables** with UUID primary keys, foreign keys, indexes, unique constraints (`marks_unique_record_uidx` prevents duplicate marks), and check constraints (`marks_non_negative_check`, `marks_max_bound_check`, etc.)

---

## 3. Installation Instructions

```bash
# Install dependencies
npm install

# Run database schema push (managed via Drizzle Kit / Cloud SQL)
npx drizzle-kit push --config=src/db/drizzle.config.ts

# Start development server (Express + Vite on port 3000)
npm run dev
```

---

## 4. Environment Variable Configuration

See `.env.example` for all supported variables. Never commit secrets or `.env` files to source control.

| Variable | Purpose |
| --- | --- |
| `SQL_HOST` | PostgreSQL / Cloud SQL host address |
| `SQL_DB_NAME` | Target PostgreSQL database name |
| `SQL_USER` / `SQL_PASSWORD` | Application database runtime credentials |
| `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` | Schema migration / Drizzle Kit credentials |
| `SESSION_SECRET` | Server-side secret for HMAC signing of CAPTCHA challenges and cryptographic key derivation |
| `BMS_SIGNING_PRIVATE_KEY` | Optional PEM-encoded Ed25519 private signing key (stored strictly in server environment, never in DB or frontend) |
| `APP_URL` | Public URL used inside generated marksheet QR verification links |

---

## 5. Database Setup & Migrations

1. Database schema definitions live in `src/db/schema.ts` (33 tables covering institutions, users, role profiles, academic hierarchy, examinations, marks, separate `marks_versions` history, multi-stage correction tables, `audit_logs`, `audit_chain_checkpoints`, `digital_signatures`, `security_events`, `correction_policies`, `grading_rules`, `result_publications`, `marksheets`, `files`, and `notifications`).
2. Drizzle configuration is located at `src/db/drizzle.config.ts`.
3. Push schema updates with:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
4. **Least-privilege recommendation for production:** Run `server.ts` with a PostgreSQL role (`SQL_USER`) that has `SELECT, INSERT` (no `UPDATE` or `DELETE`) on `audit_logs`, `marks_versions`, `audit_chain_checkpoints`, and `digital_signatures`, while reserving DDL permissions exclusively for `SQL_ADMIN_USER`.

---

## 6. Seed-Data Instructions

BMS performs **lazy, idempotent seeding** on the first database request via `ensureSeeded()` (`src/server/services/seedService.ts`). When the `institutions` table is empty, a single ACID transaction populates:
- 1 Demonstration Institution (`BMS College of Engineering`)
- 2 Departments (`CSE`, `ECE`), 2 Programs, 2 Academic Years (`2024-2025`, `2025-2026`), Semesters 4 & 5, Sections, Subjects
- Demo accounts for all 4 roles (`Student`, `Teacher`, `Administrator`, `COE`)
- Teacher-subject-section assignments, Examination Cycles & Components
- Semester 4 officially published & Ed25519-signed marksheets (`BMS-MS-2025-001`, `BMS-MS-2025-002`)
- Semester 5 active cycle with finalized SHA-256 hashed marks, draft marks, and sample correction requests
- Default `CorrectionPolicies`, `GradingRules`, hash-chained `AuditLogs`, and Checkpoint `#1`

---

## 7. Development-Only Demo Login Instructions

> **Security Warning:** Demo accounts are **strictly development-only**. The `/api/auth/dev-demo-info` endpoint automatically returns `404` when `NODE_ENV=production`. Rotate all credentials and remove/disable demo accounts before any production deployment.

Each role uses its dedicated login portal (`/login/student`, `/login/teacher`, `/login/admin`, `/login/coe`) with role-specific institutional ID, official email, password, single-use SVG CAPTCHA, and (for Admin & COE) a live RFC 6238 6-digit TOTP MFA code. In development mode (`NODE_ENV !== 'production'`), each login card provides a **Dev Demo Auto-Fill** helper that fetches current development credentials and live TOTP codes from `/api/auth/dev-demo-info`.

Default development accounts:
- **Student:** `1BM23CS001` / `aarav.patel@bms.edu` / `Student@Bms2026!`
- **Teacher:** `FAC101` / `ananya.sharma@bms.edu` / `Teacher@Bms2026!`
- **Administrator (MFA required):** `ADM001` / `admin@bms.edu` / `Admin@Bms2026!`
- **Controller of Examinations (MFA required):** `COE001` / `coe@bms.edu` / `Coe@Bms2026!`

---

## 8. Application Architecture

- **Frontend (`src/pages/*`, `src/components/*`):**
  - `LandingPage.tsx`: University portal home with crest, institution details, and 4 role login entry cards.
  - `LoginPage.tsx`: Role-gated authentication with SVG CAPTCHA, mandatory TOTP MFA for Admin/COE, optional Google SSO (provisioned accounts only), and single-use password reset flow.
  - `StudentDashboard.tsx`, `TeacherDashboard.tsx`, `AdminDashboard.tsx`, `CoeDashboard.tsx`: Dedicated role workspaces with responsive sidebar navigation, Recharts analytics, notifications center, and confirmation modals.
  - `VerifyMarksheetPage.tsx`: Public QR authenticity checker (`/verify/:marksheetCode`) that verifies Ed25519 signatures and `superseded` status without exposing private student PII unless authenticated as the owning Student, Admin, or COE.
- **Backend (`server.ts`, `src/server/*`):**
  - `middleware/auth.ts`: Unified `HttpOnly` cookie session verification (`scrypt` password hashes, SHA-256 hashed session tokens in DB, CSRF origin/`X-Requested-With` protection, and `requireRole` guards).
  - `services/cryptoService.ts`: Deterministic JSON canonicalization, SHA-256 marks hashing, Ed25519 signing/verification, `scrypt` hashing, TOTP MFA, HMAC CAPTCHA.
  - `services/auditService.ts`: `pg_advisory_xact_lock` serialized append-only hash chaining, full-database verification scanner, Ed25519 checkpointing, and `security_events` logger.
  - `services/pdfService.ts`: Server-side `pdfkit` marksheet generator embedding QR codes and cryptographic metadata.
  - `routes/*`: Isolated per-role API routers (`/api/student`, `/api/teacher`, `/api/admin`, `/api/coe`, `/api/auth`, `/api/public`, `/api`).

---

## 9. Security & Cryptographic Integrity Details

1. **No Public Self-Registration:** Only Admins can provision Students/Teachers (cannot create Admin/COE); only COE can provision Administrators.
2. **Authentication & Session Hygiene:** `scrypt` per-user salted password hashing, `HttpOnly` session cookies (`SameSite=None; Secure; Partitioned` over HTTPS; `SameSite=Lax` over localhost HTTP), CSRF enforcement on state-changing routes, single-use HMAC CAPTCHA, rate limiting, and mandatory TOTP MFA on Admin/COE logins.
3. **Canonical SHA-256 Marks Hashing:** Every finalized mark computes a deterministic canonical JSON payload (`studentId`, `subjectId`, `examinationId`, `componentId`, `marksObtained`, `maxMarks`, `recordVersion`, `academicYearId`, `semesterId`, `enteredByUserId`, `approvalState`, `finalizedAt`) hashed with SHA-256.
4. **Hash-Chained Audit Logs:** Every critical mutation acquires a transaction advisory lock (`pg_advisory_xact_lock`) and links `currentAuditHash = SHA256(canonicalPayload + previousAuditHash)` across sequential `sequenceNumber` rows.
5. **Ed25519 Digital Signatures:** Finalized marks batches, official result publications, audit checkpoints, and marksheets are signed with the server-side Ed25519 private key. Public verification uses only the stored `publicKeyPem`.
6. **Atomic Correction Attempt Limits:** Teacher correction recommendations lock the target `marks` row (`SELECT ... FOR UPDATE`) inside a PostgreSQL transaction before counting valid prior recommendations, blocking concurrent limit bypasses and duplicate submissions without consuming attempts on pre-creation duplicates.
7. **Privacy-Preserving QR Verification & CSV Injection Guard:** Public QR scans expose verification state and cryptographic digests without student PII unless authenticated; Admin/COE CSV exports sanitize formula prefixes (`=`, `+`, `-`, `@`, tab, CR).

---

## 10. Known Limitations & Optional Integrations

- **Email Delivery (SMTP):** Password reset and notification workflows log events in-database and return secure one-time tokens in development mode because no external SMTP provider credentials are configured by default. Configure an SMTP/transactional email provider before production launch to dispatch reset links and email alerts externally.
- **External Hash Anchoring:** Audit checkpoints are signed with Ed25519 and stored in `audit_chain_checkpoints`. Optional external anchoring (e.g., periodic export of checkpoint `merkleOrChainHash` to an independent WORM bucket or external timestamping authority) is supported at the architecture level via `externalAnchorRef` and should be enabled for institutional deployments.
- **File Storage:** Supporting evidence files are stored on local server disk under `private_uploads/` with MIME/extension/size checks and server-side authorization checks; for multi-instance production scaling, back `private_uploads/` with private object storage (e.g., Cloud Storage / S3 with signed URLs).

---

## 11. Backup & Recovery Guidance

1. **Automated PostgreSQL Point-in-Time Recovery (PITR):** Enable daily snapshots and WAL archiving on Cloud SQL PostgreSQL.
2. **Independent Audit Log Export:** Periodically export `audit_logs`, `audit_chain_checkpoints`, and `digital_signatures` to an append-only off-site archive (WORM storage). Retaining signed checkpoint hashes outside the primary database prevents an attacker with DB access from rewriting historical chains undetected.
3. **Recovery Verification:** After restoring a database snapshot, log in as COE and run **Audit & Integrity -> Verify Full Chain** (`/api/coe/audit/verify`) to confirm zero sequence gaps, hash mismatches, or signature failures.

---

## 12. Deployment Instructions

```bash
# 1. Build frontend assets
npm run build

# 2. Push database schema
npx drizzle-kit push --config=src/db/drizzle.config.ts

# 3. Run in production mode on port 3000
NODE_ENV=production npm start
```

Ensure `SESSION_SECRET`, `BMS_SIGNING_PRIVATE_KEY`, `APP_URL`, and `SQL_*` production credentials are injected via your secret manager or runtime environment behind HTTPS TLS termination.
