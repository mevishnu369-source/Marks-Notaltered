import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  KeyRound,
  LayoutDashboard,
  Lock,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Upload,
  UserCog,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { NotificationItem, PortalShell } from '../components/PortalShell.tsx';
import { StatusLabel } from '../components/StatusLabel.tsx';
import { apiRequest, uploadSupportingFile } from '../lib/api.ts';

interface CoeDashboardProps {
  institution: any;
  user: { fullName: string; institutionCode: string; email?: string };
  onInstitutionUpdated: () => Promise<void>;
  onProfileUpdated?: () => Promise<void>;
  onLogout: () => void;
}

export function CoeDashboard({ institution, user, onInstitutionUpdated, onProfileUpdated, onLogout }: CoeDashboardProps) {
  const [activeTab, setActiveTab] = useState('overview');
  const [overview, setOverview] = useState<any>(null);
  const [coeAccounts, setCoeAccounts] = useState<any[]>([]);
  const [admins, setAdmins] = useState<any[]>([]);
  const [cyclesData, setCyclesData] = useState<any>(null);
  const [corrections, setCorrections] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any[]>([]);
  const [auditData, setAuditData] = useState<any>(null);
  const [securityEvents, setSecurityEvents] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Add COE Account form
  const [newCoeName, setNewCoeName] = useState('');
  const [newCoeCode, setNewCoeCode] = useState('');
  const [newCoeEmail, setNewCoeEmail] = useState('');
  const [newCoeTitle, setNewCoeTitle] = useState('Controller of Examinations');
  const [newCoePwd, setNewCoePwd] = useState('');

  // Update own COE credentials form
  const [selfName, setSelfName] = useState(user.fullName || '');
  const [selfCode, setSelfCode] = useState(user.institutionCode || '');
  const [selfEmail, setSelfEmail] = useState(user.email || '');
  const [selfCurrentPwd, setSelfCurrentPwd] = useState('');
  const [selfNewPwd, setSelfNewPwd] = useState('');

  // Admin provisioning form
  const [admName, setAdmName] = useState('');
  const [admCode, setAdmCode] = useState('');
  const [admEmail, setAdmEmail] = useState('');
  const [admPwd, setAdmPwd] = useState('');

  // Exam cycle creation form
  const [cycleName, setCycleName] = useState('');
  const [cycleYearId, setCycleYearId] = useState('');
  const [cycleSemId, setCycleSemId] = useState('');
  const [cycleType, setCycleType] = useState<'regular' | 'supplementary'>('regular');

  // Consolidation & publication
  const [selectedCycleId, setSelectedCycleId] = useState('');
  const [consolidation, setConsolidation] = useState<any>(null);
  const [publishReason, setPublishReason] = useState('Official semester results verified and approved by COE');

  // COE Correction Decision modal
  const [selectedRec, setSelectedRec] = useState<any>(null);
  const [coeDecision, setCoeDecision] = useState<'approved' | 'rejected'>('approved');
  const [coeReason, setCoeReason] = useState('');
  const [coeFile, setCoeFile] = useState<File | null>(null);

  // Policy decision modal
  const [policyModal, setPolicyModal] = useState<{
    policyId: string;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [policyReason, setPolicyReason] = useState('');

  // Institution editing
  const [instNameEdit, setInstNameEdit] = useState(institution?.name || '');
  const [instEmailEdit, setInstEmailEdit] = useState(institution?.contactEmail || '');
  const [instPhoneEdit, setInstPhoneEdit] = useState(institution?.contactPhone || '');

  async function loadAll() {
    try {
      setLoading(true);
      const [ov, coeRes, admRes, cycRes, corrRes, polRes, audRes, secRes, notifRes] = await Promise.all([
        apiRequest('/api/coe/overview'),
        apiRequest<{ coeAccounts: any[] }>('/api/coe/coe-accounts'),
        apiRequest<{ administrators: any[] }>('/api/coe/administrators'),
        apiRequest('/api/coe/examination-cycles'),
        apiRequest<{ recommendations: any[] }>('/api/coe/corrections'),
        apiRequest<{ policies: any[] }>('/api/coe/policies'),
        apiRequest('/api/coe/audit/logs'),
        apiRequest<{ events: any[] }>('/api/coe/security-events'),
        apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setOverview(ov);
      setCoeAccounts(coeRes.coeAccounts || []);
      setAdmins(admRes.administrators || []);
      setCyclesData(cycRes);
      setCorrections(corrRes.recommendations || []);
      setPolicies(polRes.policies || []);
      setAuditData(audRes);
      setSecurityEvents(secRes.events || []);
      setNotifications(notifRes.notifications || []);

      if (!cycleYearId && cycRes.academicYears?.length > 0) {
        setCycleYearId(cycRes.academicYears[cycRes.academicYears.length - 1].id);
      }
      if (!cycleSemId && cycRes.semesters?.length > 0) {
        const activeSem = cycRes.semesters.find((s: any) => s.isActive) || cycRes.semesters[0];
        setCycleSemId(activeSem.id);
      }
      if (!selectedCycleId && cycRes.cycles?.length > 0) {
        const openCycle = cycRes.cycles.find((c: any) => c.status !== 'published') || cycRes.cycles[0];
        setSelectedCycleId(openCycle.id);
      }
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Unable to load COE portal.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    setSelfName(user.fullName || '');
    setSelfCode(user.institutionCode || '');
    setSelfEmail(user.email || '');
  }, [user.fullName, user.institutionCode, user.email]);

  useEffect(() => {
    if (institution) {
      setInstNameEdit(institution.name || '');
      setInstEmailEdit(institution.contactEmail || '');
      setInstPhoneEdit(institution.contactPhone || '');
    }
  }, [institution]);

  async function handleCreateCoeAccount(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ coeAccount: any }>('/api/coe/coe-accounts', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newCoeName.trim(),
          coeCode: newCoeCode.trim(),
          email: newCoeEmail.trim(),
          officeTitle: newCoeTitle.trim() || 'Controller of Examinations',
          password: newCoePwd,
        }),
      });
      setSuccessMsg(
        `Added COE Account ${res.coeAccount.coeCode} (${res.coeAccount.email}). You can now sign in with this COE ID, email, and password (or Google Sign-In with that Gmail).`
      );
      setNewCoeName('');
      setNewCoeCode('');
      setNewCoeEmail('');
      setNewCoeTitle('Controller of Examinations');
      setNewCoePwd('');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Unable to create COE account.');
    }
  }

  async function handleUpdateOwnCredentials(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ user: any }>('/api/coe/account', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: selfName.trim(),
          coeCode: selfCode.trim(),
          email: selfEmail.trim(),
          currentPassword: selfCurrentPwd,
          newPassword: selfNewPwd || undefined,
        }),
      });
      setSelfCurrentPwd('');
      setSelfNewPwd('');
      setSuccessMsg(
        `Updated your COE credentials (${res.user.institutionCode} · ${res.user.email}). Future login OTPs will be sent to ${res.user.email}.`
      );
      if (onProfileUpdated) {
        await onProfileUpdated();
      }
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Unable to update COE credentials.');
    }
  }

  async function handleCreateAdmin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ administrator: any }>('/api/coe/administrators', {
        method: 'POST',
        body: JSON.stringify({
          fullName: admName.trim(),
          adminCode: admCode.trim(),
          email: admEmail.trim(),
          password: admPwd,
          canPublishResults: false,
        }),
      });
      setSuccessMsg(`Created Administrator ${res.administrator.adminCode}. Login OTPs will be sent to ${res.administrator.email}.`);
      setAdmName('');
      setAdmCode('');
      setAdmEmail('');
      setAdmPwd('');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Unable to create administrator.');
    }
  }

  async function handleToggleAdmin(userId: string, patch: { isActive?: boolean; canPublishResults?: boolean }) {
    try {
      await apiRequest(`/api/coe/administrators/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSuccessMsg('Administrator permissions updated and audited.');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Unable to update administrator.');
    }
  }

  async function handleCreateCycle(e: React.FormEvent) {
    e.preventDefault();
    const now = Date.now();
    try {
      await apiRequest('/api/coe/examination-cycles', {
        method: 'POST',
        body: JSON.stringify({
          name: cycleName.trim(),
          academicYearId: cycleYearId,
          semesterId: cycleSemId,
          cycleType,
          iaDeadline: new Date(now + 20 * 86400000).toISOString(),
          eseDeadline: new Date(now + 40 * 86400000).toISOString(),
          revaluationOpenAt: new Date(now).toISOString(),
          revaluationCloseAt: new Date(now + 50 * 86400000).toISOString(),
        }),
      });
      setCycleName('');
      setSuccessMsg('Examination cycle created.');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Unable to create examination cycle.');
    }
  }

  async function handleToggleCycleLock(cycleId: string, lock: boolean) {
    try {
      await apiRequest(`/api/coe/examination-cycles/${cycleId}/lock`, {
        method: 'PATCH',
        body: JSON.stringify({ lock }),
      });
      setSuccessMsg(`Examination cycle ${lock ? 'locked' : 'reopened'}.`);
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Unable to change cycle lock.');
    }
  }

  async function handleConsolidate() {
    if (!selectedCycleId) return;
    setError(null);
    try {
      const res = await apiRequest('/api/coe/results/consolidate', {
        method: 'POST',
        body: JSON.stringify({ cycleId: selectedCycleId }),
      });
      setConsolidation(res);
      setSuccessMsg('Semester marks consolidation & validation checks completed.');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Consolidation failed.');
    }
  }

  async function handlePublishOfficial(allowPartialIfOnlyMissing = false) {
    if (!selectedCycleId) return;
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ issuedCount: number; marksheetCodes: string[] }>('/api/coe/results/publish', {
        method: 'POST',
        body: JSON.stringify({
          cycleId: selectedCycleId,
          documentedReason: publishReason.trim(),
          allowPartialIfOnlyMissing,
        }),
      });
      setSuccessMsg(
        `Official results published! Issued ${res.issuedCount} Ed25519-signed marksheet(s): ${res.marksheetCodes.join(', ')}.`
      );
      await handleConsolidate();
    } catch (err: any) {
      setError(err.message || 'Publication blocked.');
    }
  }

  async function handleCoeCorrectionDecision(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRec) return;
    setError(null);
    setSuccessMsg(null);
    try {
      let attachmentId: string | undefined;
      if (coeFile) {
        const up = await uploadSupportingFile(coeFile);
        attachmentId = up.id;
      }
      const res = await apiRequest<{ decision: string; reissuedMarksheetCode?: string }>(
        `/api/coe/corrections/${selectedRec.id}/decide`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision: coeDecision,
            documentedReason: coeReason.trim(),
            attachmentId,
          }),
        }
      );
      setSuccessMsg(
        res.reissuedMarksheetCode
          ? `Post-publication correction approved. New marksheet ${res.reissuedMarksheetCode} issued and previous version marked superseded.`
          : `COE correction decision (${res.decision}) recorded.`
      );
      setSelectedRec(null);
      setCoeReason('');
      setCoeFile(null);
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Unable to process COE correction decision.');
    }
  }

  async function handleVerifyAuditChain() {
    try {
      const res = await apiRequest('/api/coe/audit/verify', { method: 'POST' });
      setOverview((prev: any) => ({ ...prev, integrityReport: res }));
      setSuccessMsg(`Cryptographic integrity verification completed: ${res.overallStatus}`);
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Verification failed.');
    }
  }

  async function handleCreateCheckpoint() {
    try {
      await apiRequest('/api/coe/audit/checkpoint', { method: 'POST' });
      setSuccessMsg('Signed Ed25519 audit-chain checkpoint created.');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Checkpoint creation failed.');
    }
  }

  async function handlePolicyDecision(e: React.FormEvent) {
    e.preventDefault();
    if (!policyModal) return;
    if (policyReason.trim().length < 5) {
      setError('A documented COE reason of at least 5 characters is required.');
      return;
    }
    try {
      await apiRequest(`/api/coe/policies/${policyModal.policyId}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          decision: policyModal.decision,
          documentedReason: policyReason.trim(),
        }),
      });
      setSuccessMsg(`Policy ${policyModal.decision} and audited.`);
      setPolicyModal(null);
      setPolicyReason('');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Policy decision failed.');
    }
  }

  async function handleUpdateInstitution(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/coe/institution', {
        method: 'PATCH',
        body: JSON.stringify({
          name: instNameEdit.trim(),
          contactEmail: instEmailEdit.trim(),
          contactPhone: instPhoneEdit.trim(),
        }),
      });
      setSuccessMsg('Institution details updated.');
      await onInstitutionUpdated();
    } catch (err: any) {
      setError(err.message || 'Unable to update institution.');
    }
  }

  async function handleResolveSecurityEvent(id: string) {
    try {
      await apiRequest(`/api/coe/security-events/${id}/resolve`, { method: 'PATCH' });
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Unable to resolve security event.');
    }
  }

  const navItems = [
    { id: 'overview', label: 'COE Overview', icon: LayoutDashboard },
    { id: 'coeAccounts', label: 'COE Accounts', icon: KeyRound },
    { id: 'admins', label: 'Administrator Accounts', icon: UserCog },
    { id: 'cycles', label: 'Examination Cycles', icon: CalendarClock },
    { id: 'consolidation', label: 'Result Consolidation', icon: FileCheck2 },
    {
      id: 'corrections',
      label: 'Correction & Post-Pub',
      icon: ClipboardCheck,
      badge: corrections.filter((c) => ['escalated_to_coe', 'pending_admin'].includes(c.status)).length,
    },
    { id: 'audit', label: 'Audit & Integrity', icon: ShieldCheck },
    {
      id: 'security',
      label: 'Security Alerts',
      icon: ShieldAlert,
      badge: securityEvents.filter((e) => !e.isResolved).length,
    },
    { id: 'settings', label: 'Policies & Institution', icon: Settings },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      badge: notifications.filter((n) => !n.isRead).length,
    },
  ];

  const m = overview?.metrics;
  const integrity = overview?.integrityReport;

  return (
    <PortalShell
      institutionName={institution?.name || 'BMS'}
      roleTitle="Controller of Examinations"
      userName={user.fullName}
      userCode={user.institutionCode}
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      notifications={notifications}
      onRefreshNotifications={loadAll}
      onLogout={onLogout}
    >
      {error && (
        <div role="alert" className="mb-5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="mb-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {loading && !overview ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
          Loading COE examination oversight console...
        </div>
      ) : (
        <>
          {activeTab === 'overview' && m && (
            <div className="space-y-6">
              {/* Integrity Banner */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {integrity?.overallStatus === 'VERIFIED' ? (
                    <ShieldCheck className="w-6 h-6 text-emerald-700 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-6 h-6 text-rose-700 shrink-0" />
                  )}
                  <div>
                    <div className="text-sm font-semibold text-navy-950">
                      Cryptographic Integrity Status: {integrity?.overallStatus}
                    </div>
                    <div className="text-xs text-slate-500 font-mono mt-0.5">
                      Audit Entries: {integrity?.summary?.totalAuditEntries} · Marks Checked:{' '}
                      {integrity?.summary?.totalFinalizedMarksChecked} · Ed25519 Signatures:{' '}
                      {integrity?.summary?.totalSignaturesChecked}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleVerifyAuditChain}
                  className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800"
                >
                  Run Full Integrity Verification
                </button>
              </div>

              {/* Comprehensive KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
                {[
                  { label: 'Students', val: m.totalStudents },
                  { label: 'Teachers', val: m.totalTeachers },
                  { label: 'Administrators', val: m.totalAdministrators },
                  { label: 'Depts / Courses', val: `${m.totalDepartments} / ${m.totalCourses}` },
                  { label: 'Subjects / Exams', val: `${m.totalSubjects} / ${m.totalExaminations}` },
                  { label: 'Marks Entries', val: m.totalMarksEntries },
                  { label: 'Pending Corrections', val: m.pendingCorrectionRequests },
                  { label: 'Pending Post-Pub', val: m.pendingPostPublicationCorrections },
                  { label: 'Incomplete Drafts', val: m.incompleteMarksSubmissions },
                  { label: 'Pending Finalizations', val: m.pendingSemesterFinalizations },
                  { label: 'Published Results', val: m.publishedSemesterResults },
                  { label: 'Security Alerts', val: m.securityAlerts },
                ].map((k) => (
                  <div key={k.label} className="bg-white border border-slate-200 rounded-xl p-4">
                    <div className="text-xs text-slate-500">{k.label}</div>
                    <div className="mt-1.5 font-display font-bold text-xl text-navy-950 tabular-nums">
                      {k.val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Charts Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display font-semibold text-sm text-navy-950">
                    Department-Wise Marks Submission Progress
                  </h2>
                  <div className="mt-4 h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.charts.deptSubmissionChart}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="department" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Bar dataKey="finalized" name="Finalized/Published" fill="#0f2142" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="draft" name="Draft" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display font-semibold text-sm text-navy-950">
                    Subject-Wise Performance (%)
                  </h2>
                  <div className="mt-4 h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.charts.subjectPerfChart}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="subject" tick={{ fontSize: 12 }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Bar dataKey="avgPercent" name="Avg Score %" fill="#1e4280" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display font-semibold text-sm text-navy-950">
                    Teacher Submission Progress
                  </h2>
                  <div className="mt-4 h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.charts.teacherProgressChart}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="teacher" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Bar dataKey="finalized" name="Finalized" fill="#16305e" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="draft" name="Draft" fill="#cbd5e1" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display font-semibold text-sm text-navy-950">
                    Correction Request Statistics
                  </h2>
                  <div className="mt-4 h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.charts.correctionStats}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="status" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Bar dataKey="count" name="Requests" fill="#2956a3" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'coeAccounts' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 space-y-6">
                <form onSubmit={handleCreateCoeAccount} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                  <h2 className="font-display font-semibold text-base text-navy-950">
                    Add New COE Account
                  </h2>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Create a new Controller of Examinations login with your preferred COE ID, Gmail address, and password. Login OTPs will be sent to the entered Gmail address.
                  </p>
                  <input
                    required
                    placeholder="Full Name (e.g. Dr. Vishnu Kumar)"
                    value={newCoeName}
                    onChange={(e) => setNewCoeName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    required
                    placeholder="COE ID (e.g. COE002)"
                    value={newCoeCode}
                    onChange={(e) => setNewCoeCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                  <input
                    required
                    type="email"
                    placeholder="Gmail / Official Email"
                    value={newCoeEmail}
                    onChange={(e) => setNewCoeEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    required
                    placeholder="Office Title"
                    value={newCoeTitle}
                    onChange={(e) => setNewCoeTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    required
                    type="password"
                    minLength={8}
                    placeholder="Strong Password (8+ chars)"
                    value={newCoePwd}
                    onChange={(e) => setNewCoePwd(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <button type="submit" className="w-full py-2.5 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800">
                    Add COE Account
                  </button>
                </form>

                <form onSubmit={handleUpdateOwnCredentials} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                  <h2 className="font-display font-semibold text-base text-navy-950">
                    Update My Current COE Credentials
                  </h2>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Change the COE ID, Gmail address, or password for your currently signed-in account ({user.institutionCode}).
                  </p>
                  <input
                    required
                    placeholder="Full Name"
                    value={selfName}
                    onChange={(e) => setSelfName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    required
                    placeholder="COE ID"
                    value={selfCode}
                    onChange={(e) => setSelfCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                  <input
                    required
                    type="email"
                    placeholder="Gmail / Official Email"
                    value={selfEmail}
                    onChange={(e) => setSelfEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    type="password"
                    minLength={8}
                    placeholder="New Password (optional, 8+ chars)"
                    value={selfNewPwd}
                    onChange={(e) => setSelfNewPwd(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <input
                    required
                    type="password"
                    placeholder="Current Password (required to confirm)"
                    value={selfCurrentPwd}
                    onChange={(e) => setSelfCurrentPwd(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <button type="submit" className="w-full py-2.5 rounded-lg border border-navy-900 text-navy-900 text-xs font-semibold hover:bg-slate-50">
                    Save My COE Credentials
                  </button>
                </form>
              </div>

              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden h-fit">
                <div className="px-5 py-4 border-b border-slate-200 font-display font-semibold text-base text-navy-950">
                  Provisioned COE Accounts
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-3 px-4">COE ID</th>
                        <th className="py-3 px-4">Name & Email</th>
                        <th className="py-3 px-4">Title</th>
                        <th className="py-3 px-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {coeAccounts.map((c) => (
                        <tr key={c.userId}>
                          <td className="py-3 px-4 font-mono font-semibold">
                            {c.coeCode}
                            {c.coeCode === user.institutionCode && (
                              <span className="ml-2 text-[10px] font-sans font-semibold text-navy-700 bg-slate-100 px-1.5 py-0.5 rounded">
                                Current
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium">{c.fullName}</div>
                            <div className="text-[11px] text-slate-500">{c.email}</div>
                          </td>
                          <td className="py-3 px-4 text-slate-600">{c.officeTitle}</td>
                          <td className="py-3 px-4">
                            <StatusLabel status={c.isActive ? 'approved' : 'rejected'} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'admins' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form onSubmit={handleCreateAdmin} className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-3 h-fit">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Provision Administrator Account
                </h2>
                <p className="text-xs text-slate-500">
                  Administrators verify every sign-in using a 6-digit One-Time Password (OTP) sent to their official
                  Gmail address. Official publication permission remains disabled by default.
                </p>
                <input
                  required
                  placeholder="Full Name"
                  value={admName}
                  onChange={(e) => setAdmName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
                <input
                  required
                  placeholder="Admin ID (e.g. ADM004)"
                  value={admCode}
                  onChange={(e) => setAdmCode(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
                <input
                  required
                  type="email"
                  placeholder="Official Email"
                  value={admEmail}
                  onChange={(e) => setAdmEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
                <input
                  required
                  type="password"
                  minLength={8}
                  placeholder="Strong Password (8+ chars)"
                  value={admPwd}
                  onChange={(e) => setAdmPwd(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
                <button type="submit" className="w-full py-2.5 rounded-lg bg-navy-900 text-white text-xs font-semibold">
                  Create Administrator
                </button>
              </form>

              <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 font-display font-semibold text-base text-navy-950">
                  Administrator Accounts & Permissions
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-3 px-4">Admin ID</th>
                        <th className="py-3 px-4">Name & Email</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Publish Permission</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {admins.map((a) => (
                        <tr key={a.userId}>
                          <td className="py-3 px-4 font-mono font-semibold">{a.adminCode}</td>
                          <td className="py-3 px-4">
                            <div className="font-medium">{a.fullName}</div>
                            <div className="text-[11px] text-slate-500">{a.email}</div>
                          </td>
                          <td className="py-3 px-4">
                            <StatusLabel status={a.isActive ? 'approved' : 'rejected'} />
                          </td>
                          <td className="py-3 px-4 font-mono">
                            {a.canPublishResults ? 'Granted' : 'Disabled (Default)'}
                          </td>
                          <td className="py-3 px-4 text-right space-x-2">
                            <button
                              type="button"
                              onClick={() => handleToggleAdmin(a.userId, { isActive: !a.isActive })}
                              className="text-navy-700 font-semibold hover:underline"
                            >
                              {a.isActive ? 'Suspend' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleAdmin(a.userId, { canPublishResults: !a.canPublishResults })
                              }
                              className="text-slate-600 hover:underline"
                            >
                              {a.canPublishResults ? 'Revoke Publish' : 'Grant Publish'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'cycles' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form onSubmit={handleCreateCycle} className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-3 h-fit">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Create Examination Cycle
                </h2>
                <input
                  required
                  placeholder="Cycle Name (e.g. Odd Sem 2025-26 Supp)"
                  value={cycleName}
                  onChange={(e) => setCycleName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
                <select
                  value={cycleYearId}
                  onChange={(e) => setCycleYearId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  {(cyclesData?.academicYears || []).map((y: any) => (
                    <option key={y.id} value={y.id}>
                      {y.label}
                    </option>
                  ))}
                </select>
                <select
                  value={cycleSemId}
                  onChange={(e) => setCycleSemId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  {(cyclesData?.semesters || []).map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <select
                  value={cycleType}
                  onChange={(e) => setCycleType(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="regular">Regular Examination</option>
                  <option value="supplementary">Supplementary Examination</option>
                </select>
                <button type="submit" className="w-full py-2.5 rounded-lg bg-navy-900 text-white text-xs font-semibold">
                  Create Cycle
                </button>
              </form>

              <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 font-display font-semibold text-base text-navy-950">
                  Examination Cycles & Deadlines
                </div>
                <div className="divide-y divide-slate-100">
                  {(cyclesData?.cycles || []).map((c: any) => (
                    <div key={c.id} className="p-4 text-xs flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-navy-950">
                          {c.name} ({c.cycleType})
                        </div>
                        <div className="text-slate-500 font-mono mt-0.5">
                          {c.academicYearLabel} · {c.semesterLabel} · IA Deadline:{' '}
                          {new Date(c.iaDeadline).toLocaleDateString()} · Exams: {c.examsCount}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusLabel status={c.status} />
                        {c.status !== 'published' && (
                          <button
                            type="button"
                            onClick={() => handleToggleCycleLock(c.id, c.status === 'open')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-navy-900 hover:bg-slate-50"
                          >
                            {c.status === 'open' ? (
                              <>
                                <Lock className="w-3.5 h-3.5" />
                                <span>Lock Marks</span>
                              </>
                            ) : (
                              <>
                                <Unlock className="w-3.5 h-3.5" />
                                <span>Reopen</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'consolidation' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Semester Result Consolidation & Official Publication
                </h2>
                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex-1 min-w-[240px]">
                    <label htmlFor="cons-cycle" className="block text-xs font-semibold text-slate-700 mb-1">
                      Select Examination Cycle
                    </label>
                    <select
                      id="cons-cycle"
                      value={selectedCycleId}
                      onChange={(e) => setSelectedCycleId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {(cyclesData?.cycles || []).map((c: any) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={handleConsolidate}
                    className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800"
                  >
                    Consolidate & Validate Marks
                  </button>
                </div>

                {consolidation && (
                  <div className="pt-4 border-t border-slate-200 space-y-4">
                    {consolidation.validationErrors.length > 0 && (
                      <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1.5">
                        <div className="font-semibold">Validation Findings:</div>
                        {consolidation.validationErrors.map((ve: any, i: number) => (
                          <div key={i}>
                            • <strong>{ve.type}:</strong> {ve.message}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="py-2.5 px-4">USN</th>
                            <th className="py-2.5 px-4">Student Name</th>
                            <th className="py-2.5 px-4 text-right">Total Marks</th>
                            <th className="py-2.5 px-4 text-right">%</th>
                            <th className="py-2.5 px-4 text-right">SGPA</th>
                            <th className="py-2.5 px-4">Result Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {consolidation.studentResults.map((sr: any) => (
                            <tr key={sr.studentId}>
                              <td className="py-2.5 px-4 font-mono font-semibold">{sr.usn}</td>
                              <td className="py-2.5 px-4">{sr.studentName}</td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                                {sr.totalMarksObtained} / {sr.totalMaxMarks}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">{sr.percentage}%</td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                                {sr.sgpa}
                              </td>
                              <td className="py-2.5 px-4">
                                <StatusLabel status={sr.overallStatus} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {consolidation.cycle.status !== 'published' && (
                      <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                        <label className="block text-xs font-semibold text-slate-700">
                          Official COE Publication Authorization Note
                        </label>
                        <input
                          value={publishReason}
                          onChange={(e) => setPublishReason(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => handlePublishOfficial(false)}
                            className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800"
                          >
                            Publish Official Semester Results (Sign & Lock)
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'corrections' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  COE Escalated & Post-Publication Corrections
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every approved correction creates a preserved new marks version and automatically reissues
                  affected official marksheets while marking prior versions superseded.
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {corrections.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">No correction recommendations.</div>
                ) : (
                  corrections.map((rec: any) => (
                    <div key={rec.id} className="p-5 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-navy-950">
                          {rec.studentUsn} ({rec.studentName}) · {rec.subjectCode} · {rec.componentName}
                        </span>
                        <StatusLabel status={rec.status} />
                      </div>
                      <div className="font-mono text-slate-600">
                        {rec.existingMarks} → {rec.proposedMarks} (Max {rec.maxMarks}) · Faculty: {rec.teacherCode} ·
                        {rec.isPostPublication ? ' POST-PUBLICATION' : ' PRE-PUBLICATION'}
                      </div>
                      <p className="text-slate-700">
                        {rec.reasonCode}: {rec.explanation}
                      </p>
                      {['escalated_to_coe', 'pending_admin', 'returned_for_info'].includes(rec.status) && (
                        <button
                          type="button"
                          onClick={() => setSelectedRec(rec)}
                          className="px-3.5 py-1.5 rounded-lg bg-navy-900 text-white font-semibold"
                        >
                          COE Review & Authorize
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              {selectedRec && (
                <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
                  <form
                    onSubmit={handleCoeCorrectionDecision}
                    className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
                  >
                    <h3 className="font-display font-bold text-base text-navy-950">
                      COE Correction Authorization
                    </h3>
                    <div className="text-xs text-slate-600">
                      {selectedRec.studentUsn} · {selectedRec.subjectCode} ({selectedRec.existingMarks} →{' '}
                      {selectedRec.proposedMarks})
                    </div>
                    <select
                      value={coeDecision}
                      onChange={(e) => setCoeDecision(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      <option value="approved">Approve & Create New Version</option>
                      <option value="rejected">Reject Correction</option>
                    </select>
                    <textarea
                      required
                      minLength={10}
                      rows={3}
                      placeholder="Documented COE reason (min 10 chars)..."
                      value={coeReason}
                      onChange={(e) => setCoeReason(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                    <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-600 cursor-pointer">
                      <Upload className="w-4 h-4 text-navy-700" />
                      <span className="truncate">
                        {coeFile ? coeFile.name : 'Attach supporting evidence (required for post-pub)...'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg"
                        onChange={(e) => setCoeFile(e.target.files?.[0] || null)}
                        className="sr-only"
                      />
                    </label>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedRec(null)}
                        className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold"
                      >
                        Confirm COE Decision
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}

          {activeTab === 'audit' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display font-semibold text-base text-navy-950">
                      Cryptographic Audit Chain & Signature Verification
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Verifies hash-chain continuity, SHA-256 marks digests, and Ed25519 digital signatures.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleVerifyAuditChain}
                      className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold"
                    >
                      Verify Full Chain
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateCheckpoint}
                      className="px-4 py-2 rounded-lg border border-slate-300 text-navy-900 text-xs font-semibold"
                    >
                      Sign Checkpoint
                    </button>
                  </div>
                </div>

                {integrity && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">Audit Chain Issues</div>
                      <div className="font-mono font-bold text-base text-navy-950">
                        {integrity.summary.auditIssuesCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">Marks Hash Mismatches</div>
                      <div className="font-mono font-bold text-base text-navy-950">
                        {integrity.summary.marksIssuesCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">Signature Failures</div>
                      <div className="font-mono font-bold text-base text-navy-950">
                        {integrity.summary.signatureIssuesCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">Checkpoints Verified</div>
                      <div className="font-mono font-bold text-base text-navy-950">
                        {integrity.summary.totalCheckpointsChecked}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 font-display font-semibold text-sm text-navy-950">
                  Append-Only Hash-Chained Audit Log (Latest 150)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2.5 px-3">Seq</th>
                        <th className="py-2.5 px-3">Actor</th>
                        <th className="py-2.5 px-3">Action</th>
                        <th className="py-2.5 px-3">Marks</th>
                        <th className="py-2.5 px-3">Audit Hash (Prev → Curr)</th>
                        <th className="py-2.5 px-3">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(auditData?.logs || []).map((log: any) => (
                        <tr key={log.id}>
                          <td className="py-2.5 px-3 font-mono font-semibold">#{log.sequenceNumber}</td>
                          <td className="py-2.5 px-3">
                            {log.userRole} · {log.approvalIdentity || 'system'}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px]">{log.action}</td>
                          <td className="py-2.5 px-3 font-mono">
                            {log.oldMarks !== null || log.newMarks !== null
                              ? `${log.oldMarks ?? '—'} → ${log.newMarks ?? '—'}`
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[10px] text-slate-500">
                            {log.previousAuditHash.slice(0, 8)} → {log.currentAuditHash.slice(0, 10)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                            {new Date(log.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'security' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 font-display font-semibold text-base text-navy-950">
                Security Alerts & Suspicious Activity Monitor
              </div>
              <div className="divide-y divide-slate-100">
                {securityEvents.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">No security alerts recorded.</div>
                ) : (
                  securityEvents.map((ev: any) => (
                    <div key={ev.id} className="p-4 text-xs flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-navy-950">
                          {ev.eventType} ({ev.severity.toUpperCase()})
                        </div>
                        <div className="text-slate-600 mt-0.5">{ev.description}</div>
                        <div className="text-[11px] font-mono text-slate-400 mt-1">
                          Actor: {ev.actorIdentifier} · IP: {ev.ipAddress} ·{' '}
                          {new Date(ev.createdAt).toLocaleString()}
                        </div>
                      </div>
                      {ev.isResolved ? (
                        <StatusLabel status="resolved" />
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleResolveSecurityEvent(ev.id)}
                          className="px-3 py-1.5 rounded border border-slate-300 font-semibold text-navy-900"
                        >
                          Mark Resolved
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form onSubmit={handleUpdateInstitution} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Editable Institution Branding & Contact Details
                </h2>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Institution Name</label>
                  <input
                    required
                    value={instNameEdit}
                    onChange={(e) => setInstNameEdit(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Contact Email</label>
                  <input
                    required
                    type="email"
                    value={instEmailEdit}
                    onChange={(e) => setInstEmailEdit(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Contact Phone</label>
                  <input
                    required
                    value={instPhoneEdit}
                    onChange={(e) => setInstPhoneEdit(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <button type="submit" className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold">
                  Save Institution Details
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Correction Policy Approvals
                </h2>
                {policies.map((p: any) => (
                  <div key={p.id} className="border border-slate-200 rounded-lg p-4 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold">
                        Teacher Limit: {p.maxTeacherAttempts} · Student Limit: {p.maxStudentRequestsPerComponent}
                      </span>
                      <StatusLabel
                        status={
                          p.status === 'active'
                            ? 'approved'
                            : p.status === 'pending_coe_approval'
                              ? 'escalated_to_coe'
                              : 'superseded'
                        }
                      />
                    </div>
                    <p className="text-slate-600">{p.changeReason}</p>
                    {p.status === 'pending_coe_approval' && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPolicyReason('');
                            setPolicyModal({ policyId: p.id, decision: 'approved' });
                          }}
                          className="px-3 py-1.5 rounded bg-navy-900 text-white font-semibold"
                        >
                          Approve & Activate
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPolicyReason('');
                            setPolicyModal({ policyId: p.id, decision: 'rejected' });
                          }}
                          className="px-3 py-1.5 rounded border border-rose-200 text-rose-700 font-semibold"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'notifications' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="font-display font-semibold text-base text-navy-950">Notifications</h2>
              <div className="mt-4 divide-y divide-slate-100">
                {notifications.map((n) => (
                  <div key={n.id} className="py-3 text-xs">
                    <div className="flex justify-between">
                      <span className="font-semibold text-navy-950">{n.title}</span>
                      <span className="font-mono text-slate-400">{new Date(n.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="mt-1 text-slate-600">{n.message}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {policyModal && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <form
                onSubmit={handlePolicyDecision}
                className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
              >
                <h3 className="font-display font-bold text-base text-navy-950">
                  {policyModal.decision === 'approved'
                    ? 'Approve & Activate Correction Policy'
                    : 'Reject Proposed Correction Policy'}
                </h3>
                <div>
                  <label htmlFor="coe-policy-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                    Documented COE Reason (min 5 characters)
                  </label>
                  <textarea
                    id="coe-policy-reason"
                    required
                    minLength={5}
                    rows={3}
                    value={policyReason}
                    onChange={(e) => setPolicyReason(e.target.value)}
                    placeholder="Record institutional justification for the audit log..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPolicyModal(null);
                      setPolicyReason('');
                    }}
                    className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold"
                  >
                    Confirm Policy Decision
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      )}
    </PortalShell>
  );
}
