import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  BookOpen,
  Building2,
  FileCheck2,
  GraduationCap,
  Lock,
  Mail,
  Phone,
  Search,
  ShieldCheck,
  UserCog,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';

interface InstitutionInfo {
  name: string;
  shortCode: string;
  tagline: string;
  address: string;
  contactEmail: string;
  contactPhone: string;
  privacyNotice: string;
  copyrightText: string;
  logoUrl: string;
  optionalCoordinatorEnabled: boolean;
}

export function LandingPage() {
  const [institution, setInstitution] = useState<InstitutionInfo | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    apiRequest<{ institution: InstitutionInfo }>('/api/public/institution')
      .then((res) => setInstitution(res.institution))
      .catch(() => {});
  }, []);

  function handleVerifySubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = verifyCode.trim();
    if (!trimmed) return;
    navigate(`/verify/${encodeURIComponent(trimmed)}`);
  }

  const instName = institution?.name || 'BMS College of Engineering';

  const roleCards = [
    {
      role: 'student',
      title: 'Student Login',
      description:
        'View verified internal assessments, published semester results, download QR-signed PDF marksheets, and track correction requests.',
      icon: GraduationCap,
      cta: 'Student Portal',
    },
    {
      role: 'teacher',
      title: 'Teacher Login',
      description:
        'Enter and finalize marks for assigned courses and sections, review student requests, and submit audited correction recommendations.',
      icon: BookOpen,
      cta: 'Faculty Portal',
    },
    {
      role: 'admin',
      title: 'Administrator Login',
      description:
        'Manage student and teacher accounts, departments, subjects, teacher assignments, and verify routine pre-publication corrections.',
      icon: UserCog,
      cta: 'Admin Portal',
    },
    {
      role: 'coe',
      title: 'Controller of Examinations Login',
      description:
        'Supervise examination cycles, verify cryptographic hashes and audit chains, consolidate results, and authorize official publication.',
      icon: Award,
      cta: 'COE Portal',
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Strict 3-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="font-display font-bold text-lg tracking-tight text-navy-950 whitespace-nowrap shrink-0"
          >
            BMS Academic Portal
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#portals" className="hover:text-navy-900 transition-colors whitespace-nowrap shrink-0">
              Role Portals
            </a>
            <a href="#integrity" className="hover:text-navy-900 transition-colors whitespace-nowrap shrink-0">
              Integrity Model
            </a>
            <a href="#verify" className="hover:text-navy-900 transition-colors whitespace-nowrap shrink-0">
              Verify Record
            </a>
            <a href="#contact" className="hover:text-navy-900 transition-colors whitespace-nowrap shrink-0">
              Contact
            </a>
          </nav>

          <div className="shrink-0">
            <Link
              to="/verify/BMS-MS-2025-001"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-navy-900 text-white hover:bg-navy-800 transition-colors whitespace-nowrap shrink-0"
            >
              <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Verify Marksheet</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Split */}
        <section className="bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
              <div className="lg:col-span-7 flex flex-col justify-center">
                <div className="flex items-center gap-3.5 mb-5">
                  <div className="w-11 h-11 rounded-lg bg-navy-900 text-white flex items-center justify-center shrink-0">
                    <Building2 className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="text-sm font-medium text-slate-600">{instName}</div>
                </div>

                <h1 className="font-display font-bold text-3xl sm:text-4xl lg:text-5xl text-navy-950 tracking-tight leading-tight max-w-2xl">
                  WELCOME TO BMS
                </h1>
                <p className="mt-3 font-display font-semibold text-lg sm:text-xl text-navy-800">
                  Secure Student Marks Management System
                </p>
                <p className="mt-2 text-sm font-medium text-slate-500">
                  {institution?.tagline || 'Transparency | Integrity | Security'}
                </p>
                <p className="mt-5 text-base text-slate-600 leading-relaxed max-w-2xl">
                  A tamper-evident academic records and examination platform. Once official semester results
                  are published, marks cannot be silently altered—every authorized change is justified,
                  approved, versioned, and cryptographically verifiable.
                </p>
                <p className="mt-3 text-sm font-medium text-navy-700">
                  Every Mark Matters. Every Change Is Verified. Every Result Is Trusted.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <a
                    href="#portals"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-navy-900 text-white text-sm font-semibold hover:bg-navy-800 transition-colors whitespace-nowrap"
                  >
                    <span>Select Login Portal</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </a>
                  <a
                    href="#verify"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 bg-white text-navy-900 text-sm font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    <span>Check Official Marksheet</span>
                  </a>
                </div>
              </div>

              <div className="lg:col-span-5">
                <div className="h-full min-h-[260px] rounded-xl border border-slate-200 bg-navy-950 text-white p-8 flex flex-col justify-between">
                  <ShieldCheck className="w-10 h-10 text-sky-300" aria-hidden="true" />
                  <div>
                    <h2 className="font-display font-semibold text-xl">Office of Examinations</h2>
                    <p className="mt-2 text-sm text-slate-300 leading-relaxed">
                      Role-enforced access, SHA-256 marks hashing, append-only hash-chained audit logs, and
                      Ed25519 official result signatures.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Four Role Login Cards */}
        <section id="portals" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <div className="max-w-2xl">
            <h2 className="font-display font-bold text-2xl text-navy-950">
              Institutional Role Portals
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Separate authenticated access for each academic responsibility. Public self-registration is disabled;
              accounts are provisioned exclusively by authorized institutional offices.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {roleCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.role}
                  className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between hover:border-navy-700/40 transition-colors"
                >
                  <div>
                    <div className="w-10 h-10 rounded-lg bg-slate-100 text-navy-900 flex items-center justify-center">
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <h3 className="mt-4 font-display font-semibold text-base text-navy-950">
                      {card.title}
                    </h3>
                    <p className="mt-2 text-sm text-slate-600 leading-relaxed">{card.description}</p>
                  </div>

                  <Link
                    to={`/login/${card.role}`}
                    className="mt-6 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-navy-900 text-white text-sm font-semibold hover:bg-navy-800 transition-colors whitespace-nowrap"
                  >
                    <span>{card.cta}</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                </div>
              );
            })}
          </div>
        </section>

        {/* Tamper-Evident Architecture Explanation + QR Verification Lookup */}
        <section id="integrity" className="bg-white border-y border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-7">
              <h2 className="font-display font-bold text-2xl text-navy-950">
                Tamper-Evident Verification vs. Absolute Immutability
              </h2>
              <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                BMS does not rely on vague immutability claims or simulated ledgers. Instead, it implements
                verifiable cryptographic tamper-evidence across relational PostgreSQL records:
              </p>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div>
                  <h3 className="text-sm font-semibold text-navy-950 flex items-center gap-2">
                    <Lock className="w-4 h-4 text-navy-700" aria-hidden="true" />
                    <span>01. SHA-256 Record Hashing</span>
                  </h3>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Every finalized mark produces a deterministic canonical SHA-256 digest binding student,
                    subject, marks, version, and author. Any direct database tampering invalidates the hash.
                  </p>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-navy-950 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-navy-700" aria-hidden="true" />
                    <span>02. Hash-Chained Audit Trail</span>
                  </h3>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Each audit entry cryptographically references the previous entry hash in sequence. Missing
                    records or altered fields break the chain during COE integrity checks.
                  </p>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-navy-950 flex items-center gap-2">
                    <FileCheck2 className="w-4 h-4 text-navy-700" aria-hidden="true" />
                    <span>03. Ed25519 Digital Signatures</span>
                  </h3>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Finalized marks batches, official result publications, and audit checkpoints are signed
                    with server-protected asymmetric Ed25519 keys.
                  </p>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-navy-950 flex items-center gap-2">
                    <Award className="w-4 h-4 text-navy-700" aria-hidden="true" />
                    <span>04. Preserved Version History</span>
                  </h3>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Authorized corrections never overwrite prior marks—they append a new versioned record and
                    mark superseded marksheets accordingly.
                  </p>
                </div>
              </div>
            </div>

            <div id="verify" className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
              <div>
                <h2 className="font-display font-bold text-lg text-navy-950">
                  Official Marksheet Verification
                </h2>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Enter a unique Marksheet ID or scan a student transcript QR code to verify cryptographic
                  signature authenticity and publication status without exposing private student records.
                </p>

                <form onSubmit={handleVerifySubmit} className="mt-5 space-y-3">
                  <div>
                    <label htmlFor="verify-code-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Marksheet Verification ID
                    </label>
                    <input
                      id="verify-code-input"
                      type="text"
                      value={verifyCode}
                      onChange={(e) => setVerifyCode(e.target.value)}
                      placeholder="e.g. BMS-MS-2025-001"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm font-mono text-navy-950 focus:border-navy-700"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-navy-900 text-white text-sm font-semibold hover:bg-navy-800 transition-colors"
                  >
                    <Search className="w-4 h-4" aria-hidden="true" />
                    <span>Verify Authenticity</span>
                  </button>
                </form>
              </div>

              <div className="mt-5 pt-4 border-t border-slate-200 text-xs text-slate-500 flex items-center justify-between gap-2">
                <span>Sample verification code:</span>
                <button
                  type="button"
                  onClick={() => setVerifyCode('BMS-MS-2025-001')}
                  className="font-mono font-semibold text-navy-700 hover:underline"
                >
                  BMS-MS-2025-001
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* University Footer */}
      <footer id="contact" className="bg-navy-950 text-slate-300 border-t border-navy-900">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 grid grid-cols-1 md:grid-cols-3 gap-8 text-xs">
          <div>
            <div className="font-display font-bold text-sm text-white">{instName}</div>
            <p className="mt-2 text-slate-400 leading-relaxed">
              {institution?.address || 'Academic Block A, Bull Temple Road, Bengaluru 560019'}
            </p>
          </div>

          <div className="space-y-2">
            <div className="font-semibold text-white">Examination Office Contact</div>
            <div className="flex items-center gap-2 text-slate-300">
              <Mail className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" />
              <span>{institution?.contactEmail || 'coe.office@bms.edu'}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-300">
              <Phone className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" />
              <span>{institution?.contactPhone || '+91 80 2662 2130'}</span>
            </div>
          </div>

          <div>
            <div className="font-semibold text-white">Privacy & Security Notice</div>
            <p className="mt-2 text-slate-400 leading-relaxed">
              {institution?.privacyNotice ||
                'Academic records are restricted to authorized institutional personnel and verified students.'}
            </p>
          </div>
        </div>
        <div className="border-t border-white/10 py-4 px-4 text-center text-xs text-slate-400">
          {institution?.copyrightText || '© 2026 BMS College of Engineering. All rights reserved.'}
        </div>
      </footer>
    </div>
  );
}
