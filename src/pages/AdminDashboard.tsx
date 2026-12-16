import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  Shield,
  Sliders,
  UserPlus,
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
import { apiRequest } from '../lib/api.ts';

interface AdminDashboardProps {
  institutionName: string;
  user: { fullName: string; institutionCode: string; canPublishResults?: boolean };
  onLogout: () => void;
}

export function AdminDashboard({ institutionName, user, onLogout }: AdminDashboardProps) {
  const [activeTab, setActiveTab] = useState('overview');
  const [overview, setOverview] = useState<any>(null);
  const [usersData, setUsersData] = useState<any>(null);
  const [academics, setAcademics] = useState<any>(null);
  const [corrections, setCorrections] = useState<any>(null);
  const [policies, setPolicies] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Account creation form
  const [accRole, setAccRole] = useState<'student' | 'teacher'>('student');
  const [accName, setAccName] = useState('');
  const [accCode, setAccCode] = useState('');
  const [accEmail, setAccEmail] = useState('');
  const [accPhone, setAccPhone] = useState('');
  const [accPassword, setAccPassword] = useState('');
  const [accDeptId, setAccDeptId] = useState('');
  const [accProgId, setAccProgId] = useState('');
  const [accYearId, setAccYearId] = useState('');
  const [accSemId, setAccSemId] = useState('');
  const [accSecId, setAccSecId] = useState('');
  const [accDesignation, setAccDesignation] = useState('Assistant Professor');

  // Academic creation forms
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [subCode, setSubCode] = useState('');
  const [subName, setSubName] = useState('');
  const [subCredits, setSubCredits] = useState('4');
  const [subSemesterNumber, setSubSemesterNumber] = useState('5');
  const [subDeptId, setSubDeptId] = useState('');
  const [subProgId, setSubProgId] = useState('');
  const [assignTeacherId, setAssignTeacherId] = useState('');
  const [assignSubjectId, setAssignSubjectId] = useState('');
  const [assignSectionId, setAssignSectionId] = useState('');
  const [assignYearId, setAssignYearId] = useState('');
  const [assignSemId, setAssignSemId] = useState('');

  // Correction review state
  const [selectedRecId, setSelectedRecId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<'verify' | 'request_info' | 'approve_routine' | 'reject' | 'escalate_to_coe'>('approve_routine');
  const [actionRemarks, setActionRemarks] = useState('');

  // Policy proposal form
  const [maxTeacherAttempts, setMaxTeacherAttempts] = useState('2');
  const [maxStudentReqs, setMaxStudentReqs] = useState('1');
  const [policyReason, setPolicyReason] = useState('');

  async function loadAll() {
    try {
      setLoading(true);
      const [ov, usr, acad, corr, pol, notif] = await Promise.all([
        apiRequest('/api/admin/overview'),
        apiRequest('/api/admin/users'),
        apiRequest('/api/admin/academics'),
        apiRequest('/api/admin/corrections'),
        apiRequest<{ policies: any[] }>('/api/admin/policies'),
        apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setOverview(ov);
      setUsersData(usr);
      setAcademics(acad);
      setCorrections(corr);
      setPolicies(pol.policies || []);
      setNotifications(notif.notifications || []);

      if (!accDeptId && acad.departments?.length > 0) setAccDeptId(acad.departments[0].id);
      if (!accProgId && acad.programs?.length > 0) setAccProgId(acad.programs[0].id);
      if (!accYearId && acad.academicYears?.length > 0) setAccYearId(acad.academicYears[acad.academicYears.length - 1].id);
      if (!accSemId && acad.semesters?.length > 0) {
        const activeSem = acad.semesters.find((s: any) => s.isActive) || acad.semesters[0];
        setAccSemId(activeSem.id);
      }
      if (!accSecId && acad.sections?.length > 0) {
        const activeSem = acad.semesters?.find((s: any) => s.isActive) || acad.semesters?.[0];
        const firstDept = acad.departments?.[0];
        const matchedSec =
          acad.sections.find(
            (sec: any) =>
              (!activeSem || sec.semesterId === activeSem.id) &&
              (!firstDept || sec.departmentId === firstDept.id)
          ) || acad.sections[0];
        setAccSecId(matchedSec.id);
      }

      if (!subDeptId && acad.departments?.length > 0) setSubDeptId(acad.departments[0].id);
      if (!subProgId && acad.programs?.length > 0) setSubProgId(acad.programs[0].id);
      if (!assignTeacherId && usr.teachers?.length > 0) setAssignTeacherId(usr.teachers[0].teacherId);
      if (!assignSubjectId && acad.subjects?.length > 0) setAssignSubjectId(acad.subjects[0].id);
      if (!assignYearId && acad.academicYears?.length > 0) setAssignYearId(acad.academicYears[acad.academicYears.length - 1].id);
      if (!assignSemId && acad.semesters?.length > 0) {
        const activeSem = acad.semesters.find((s: any) => s.isActive) || acad.semesters[0];
        setAssignSemId(activeSem.id);
      }
      if (!assignSectionId && acad.sections?.length > 0) {
        const activeSem = acad.semesters?.find((s: any) => s.isActive) || acad.semesters?.[0];
        const matchedSec =
          acad.sections.find((sec: any) => !activeSem || sec.semesterId === activeSem.id) || acad.sections[0];
        setAssignSectionId(matchedSec.id);
      }
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Unable to load administrator portal.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (!academics?.sections?.length) return;
    const match =
      academics.sections.find(
        (sec: any) => sec.departmentId === accDeptId && sec.semesterId === accSemId
      ) ||
      academics.sections.find((sec: any) => sec.departmentId === accDeptId) ||
      academics.sections.find((sec: any) => sec.semesterId === accSemId);
    if (match && match.id !== accSecId) {
      setAccSecId(match.id);
    }
  }, [accDeptId, accSemId]);

  useEffect(() => {
    if (!academics?.sections?.length) return;
    const match = academics.sections.find((sec: any) => sec.semesterId === assignSemId);
    if (match && match.id !== assignSectionId) {
      setAssignSectionId(match.id);
    }
  }, [assignSemId]);

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          role: accRole,
          fullName: accName.trim(),
          institutionCode: accCode.trim(),
          email: accEmail.trim(),
          phone: accPhone.trim() || undefined,
          password: accPassword,
          departmentId: accDeptId,
          ...(accRole === 'student'
            ? {
                programId: accProgId,
                academicYearId: accYearId,
                semesterId: accSemId,
                sectionId: accSecId,
              }
            : { designation: accDesignation }),
        }),
      });
      setSuccessMsg(`Created ${accRole} account ${accCode.trim()} successfully.`);
      setAccName('');
      setAccCode('');
      setAccEmail('');
      setAccPhone('');
      setAccPassword('');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to create account.');
    }
  }

  async function handleToggleUserStatus(userId: string, nextActive: boolean) {
    try {
      await apiRequest(`/api/admin/users/${userId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: nextActive }),
      });
      setSuccessMsg(`Account status updated.`);
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to update account status.');
    }
  }

  async function handleTriggerReset(userId: string) {
    try {
      const res = await apiRequest<{ message: string; devPreviewResetToken?: string }>(
        `/api/admin/users/${userId}/trigger-reset`,
        { method: 'POST' }
      );
      setSuccessMsg(
        res.devPreviewResetToken
          ? `${res.message} Dev Token: ${res.devPreviewResetToken}`
          : res.message
      );
    } catch (err: any) {
      setError(err.message || 'Failed to trigger password reset.');
    }
  }

  async function handleCreateDepartment(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/academics/departments', {
        method: 'POST',
        body: JSON.stringify({ code: deptCode, name: deptName }),
      });
      setDeptCode('');
      setDeptName('');
      setSuccessMsg('Department created and audited.');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to create department.');
    }
  }

  async function handleCreateSubject(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/academics/subjects', {
        method: 'POST',
        body: JSON.stringify({
          departmentId: subDeptId,
          programId: subProgId,
          code: subCode,
          name: subName,
          credits: Number(subCredits),
          semesterNumber: Number(subSemesterNumber),
          internalWeightage: 40,
          externalWeightage: 60,
        }),
      });
      setSubCode('');
      setSubName('');
      setSuccessMsg('Subject created and audited.');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to create subject.');
    }
  }

  async function handleCreateAssignment(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/academics/assignments', {
        method: 'POST',
        body: JSON.stringify({
          teacherId: assignTeacherId,
          subjectId: assignSubjectId,
          sectionId: assignSectionId,
          academicYearId: assignYearId,
          semesterId: assignSemId,
        }),
      });
      setSuccessMsg('Teacher assigned to subject and section.');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to assign teacher.');
    }
  }

  async function handleCorrectionAction(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRecId) return;
    setError(null);
    setSuccessMsg(null);
    try {
      await apiRequest(`/api/admin/corrections/${selectedRecId}/action`, {
        method: 'POST',
        body: JSON.stringify({ action: actionType, remarks: actionRemarks.trim() }),
      });
      setSuccessMsg(`Correction decision "${actionType.replace(/_/g, ' ')}" recorded and audited.`);
      setSelectedRecId(null);
      setActionRemarks('');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to process correction decision.');
    }
  }

  async function handleProposePolicy(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/policies/propose', {
        method: 'POST',
        body: JSON.stringify({
          maxTeacherAttempts: Number(maxTeacherAttempts),
          maxStudentRequestsPerComponent: Number(maxStudentReqs),
          requireAttachmentForPostPub: true,
          requireAdditionalReviewForOther: true,
          allowAdminRoutinePrePubApproval: true,
          changeReason: policyReason.trim(),
        }),
      });
      setPolicyReason('');
      setSuccessMsg('Policy change proposed. Pending COE approval before activation.');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to propose policy change.');
    }
  }

  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'accounts', label: 'Account Management', icon: UserPlus },
    { id: 'academics', label: 'Academic Management', icon: BookOpen },
    {
      id: 'corrections',
      label: 'Correction Management',
      icon: ClipboardCheck,
      badge: (corrections?.recommendations || []).filter((r: any) =>
        ['pending_admin', 'returned_for_info'].includes(r.status)
      ).length,
    },
    { id: 'policies', label: 'Policy Proposals', icon: Sliders },
    { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      badge: notifications.filter((n) => !n.isRead).length,
    },
  ];

  const m = overview?.metrics;

  return (
    <PortalShell
      institutionName={institutionName}
      roleTitle="Administrator"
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
          Loading administrative workspace...
        </div>
      ) : (
        <>
          {activeTab === 'overview' && m && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                {[
                  { label: 'Total Students', val: m.totalStudents },
                  { label: 'Total Teachers', val: m.totalTeachers },
                  { label: 'Departments / Courses', val: `${m.totalDepartments} / ${m.totalCourses}` },
                  { label: 'Subjects', val: m.totalSubjects },
                  { label: 'Total Marks Records', val: m.totalMarksRecords },
                  { label: 'Pending Corrections', val: m.pendingCorrectionRequests },
                  { label: 'Approved / Rejected', val: `${m.approvedCorrections} / ${m.rejectedCorrections}` },
                  { label: 'Incomplete Drafts', val: m.incompleteMarksSubmissions },
                  { label: 'Active Cycles / Awaiting COE', val: `${m.activeExaminationCycles} / ${m.resultsAwaitingCoeApproval}` },
                  { label: 'Published / Security Alerts', val: `${m.publishedSemesterResults} / ${m.securityAlerts}` },
                ].map((card) => (
                  <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-4">
                    <div className="text-xs text-slate-500">{card.label}</div>
                    <div className="mt-1.5 font-display font-bold text-xl text-navy-950 tabular-nums">
                      {card.val}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display font-semibold text-base text-navy-950">
                    Marks Records by Verification State
                  </h2>
                  <div className="mt-4 h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.charts.marksByState}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="state" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Bar dataKey="count" name="Records" fill="#0f2142" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display font-semibold text-base text-navy-950">
                    Department Population Overview
                  </h2>
                  <div className="mt-4 h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.charts.departmentBreakdown}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="department" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Bar dataKey="students" name="Students" fill="#16305e" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="subjects" name="Subjects" fill="#64748b" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between flex-wrap gap-3 text-xs">
                <div className="flex items-center gap-2 text-slate-700">
                  <Shield className="w-4 h-4 text-navy-800" />
                  <span>
                    Official Result Publication Permission:{' '}
                    <strong>{user.canPublishResults ? 'Explicitly Granted by COE' : 'Disabled by Institutional Default'}</strong>
                  </span>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'accounts' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 h-fit">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Provision Student / Teacher Account
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Administrators may provision Student and Teacher accounts only. COE and Administrator
                  accounts are strictly restricted to COE provisioning.
                </p>

                <form onSubmit={handleCreateAccount} className="mt-4 space-y-3">
                  <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setAccRole('student')}
                      className={`flex-1 py-1.5 rounded-md text-xs font-semibold ${
                        accRole === 'student' ? 'bg-white text-navy-950 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      Student
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccRole('teacher')}
                      className={`flex-1 py-1.5 rounded-md text-xs font-semibold ${
                        accRole === 'teacher' ? 'bg-white text-navy-950 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      Teacher
                    </button>
                  </div>

                  <div>
                    <label htmlFor="acc-name" className="block text-xs font-semibold text-slate-700 mb-1">
                      Full Name
                    </label>
                    <input
                      id="acc-name"
                      required
                      value={accName}
                      onChange={(e) => setAccName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="acc-code" className="block text-xs font-semibold text-slate-700 mb-1">
                      {accRole === 'student' ? 'USN / Registration No.' : 'Teacher ID'}
                    </label>
                    <input
                      id="acc-code"
                      required
                      value={accCode}
                      onChange={(e) => setAccCode(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="acc-email" className="block text-xs font-semibold text-slate-700 mb-1">
                      Official Email
                    </label>
                    <input
                      id="acc-email"
                      type="email"
                      required
                      value={accEmail}
                      onChange={(e) => setAccEmail(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="acc-pwd" className="block text-xs font-semibold text-slate-700 mb-1">
                      Initial Password (min 8 chars)
                    </label>
                    <input
                      id="acc-pwd"
                      type="password"
                      required
                      minLength={8}
                      value={accPassword}
                      onChange={(e) => setAccPassword(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="acc-dept" className="block text-xs font-semibold text-slate-700 mb-1">
                      Department
                    </label>
                    <select
                      id="acc-dept"
                      value={accDeptId}
                      onChange={(e) => setAccDeptId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {(academics?.departments || []).map((d: any) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {accRole === 'student' ? (
                    <>
                      <div>
                        <label htmlFor="acc-prog" className="block text-xs font-semibold text-slate-700 mb-1">
                          Program / Course
                        </label>
                        <select
                          id="acc-prog"
                          value={accProgId}
                          onChange={(e) => setAccProgId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                        >
                          {(academics?.programs || []).map((p: any) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <select
                          value={accYearId}
                          onChange={(e) => setAccYearId(e.target.value)}
                          className="px-2 py-2 rounded-lg border border-slate-300 text-[11px] bg-white"
                        >
                          {(academics?.academicYears || []).map((y: any) => (
                            <option key={y.id} value={y.id}>
                              {y.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={accSemId}
                          onChange={(e) => setAccSemId(e.target.value)}
                          className="px-2 py-2 rounded-lg border border-slate-300 text-[11px] bg-white"
                        >
                          {(academics?.semesters || []).map((s: any) => (
                            <option key={s.id} value={s.id}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Section"
                          value={accSecId}
                          onChange={(e) => setAccSecId(e.target.value)}
                          className="px-2 py-2 rounded-lg border border-slate-300 text-[11px] bg-white"
                        >
                          {(academics?.sections || []).map((sec: any) => (
                            <option key={sec.id} value={sec.id}>
                              {sec.name}
                              {sec.departmentCode ? ` · ${sec.departmentCode}` : ''}
                              {sec.semesterLabel ? ` · ${sec.semesterLabel}` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  ) : (
                    <div>
                      <label htmlFor="acc-desig" className="block text-xs font-semibold text-slate-700 mb-1">
                        Designation
                      </label>
                      <input
                        id="acc-desig"
                        value={accDesignation}
                        onChange={(e) => setAccDesignation(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    className="w-full py-2.5 px-4 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800"
                  >
                    Create {accRole === 'student' ? 'Student' : 'Teacher'} Account
                  </button>
                </form>
              </div>

              <div className="lg:col-span-8 space-y-5">
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 font-display font-semibold text-sm text-navy-950">
                    Student Accounts ({usersData?.students?.length || 0})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2.5 px-4">USN</th>
                          <th className="py-2.5 px-4">Name</th>
                          <th className="py-2.5 px-4">Dept / Sem / Sec</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(usersData?.students || []).map((s: any) => (
                          <tr key={s.userId}>
                            <td className="py-2.5 px-4 font-mono font-semibold">{s.usn}</td>
                            <td className="py-2.5 px-4">
                              <div>{s.fullName}</div>
                              <div className="text-[11px] text-slate-500">{s.email}</div>
                            </td>
                            <td className="py-2.5 px-4">
                              {s.departmentName} · {s.semester} · {s.section}
                            </td>
                            <td className="py-2.5 px-4">
                              <StatusLabel status={s.isActive ? 'approved' : 'rejected'} />
                            </td>
                            <td className="py-2.5 px-4 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() => handleToggleUserStatus(s.userId, !s.isActive)}
                                className="text-navy-700 font-semibold hover:underline"
                              >
                                {s.isActive ? 'Deactivate' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTriggerReset(s.userId)}
                                className="text-slate-600 hover:underline"
                              >
                                Reset
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 font-display font-semibold text-sm text-navy-950">
                    Teacher Accounts ({usersData?.teachers?.length || 0})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2.5 px-4">Teacher ID</th>
                          <th className="py-2.5 px-4">Name</th>
                          <th className="py-2.5 px-4">Department</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(usersData?.teachers || []).map((t: any) => (
                          <tr key={t.userId}>
                            <td className="py-2.5 px-4 font-mono font-semibold">{t.teacherCode}</td>
                            <td className="py-2.5 px-4">
                              <div>{t.fullName}</div>
                              <div className="text-[11px] text-slate-500">{t.email}</div>
                            </td>
                            <td className="py-2.5 px-4">{t.departmentName}</td>
                            <td className="py-2.5 px-4">
                              <StatusLabel status={t.isActive ? 'approved' : 'rejected'} />
                            </td>
                            <td className="py-2.5 px-4 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() => handleToggleUserStatus(t.userId, !t.isActive)}
                                className="text-navy-700 font-semibold hover:underline"
                              >
                                {t.isActive ? 'Deactivate' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTriggerReset(t.userId)}
                                className="text-slate-600 hover:underline"
                              >
                                Reset
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'academics' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <form onSubmit={handleCreateDepartment} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h3 className="font-display font-semibold text-sm text-navy-950">Add Department</h3>
                  <input
                    required
                    placeholder="Code (e.g. MECH)"
                    value={deptCode}
                    onChange={(e) => setDeptCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                  <input
                    required
                    placeholder="Department Name"
                    value={deptName}
                    onChange={(e) => setDeptName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <button type="submit" className="w-full py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold">
                    Create Department
                  </button>
                </form>

                <form onSubmit={handleCreateSubject} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h3 className="font-display font-semibold text-sm text-navy-950">Add Subject (40/60 Split)</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      placeholder="Code (e.g. CS504)"
                      value={subCode}
                      onChange={(e) => setSubCode(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                    />
                    <input
                      required
                      type="number"
                      min="1"
                      max="10"
                      placeholder="Credits"
                      value={subCredits}
                      onChange={(e) => setSubCredits(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                    />
                  </div>
                  <input
                    required
                    placeholder="Subject Title"
                    value={subName}
                    onChange={(e) => setSubName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      aria-label="Subject Department"
                      value={subDeptId}
                      onChange={(e) => setSubDeptId(e.target.value)}
                      className="px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {(academics?.departments || []).map((d: any) => (
                        <option key={d.id} value={d.id}>
                          {d.code}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Subject Program"
                      value={subProgId}
                      onChange={(e) => setSubProgId(e.target.value)}
                      className="px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {(academics?.programs || []).map((p: any) => (
                        <option key={p.id} value={p.id}>
                          {p.code}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Subject Semester"
                      value={subSemesterNumber}
                      onChange={(e) => setSubSemesterNumber(e.target.value)}
                      className="px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                        <option key={n} value={String(n)}>
                          Sem {n}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button type="submit" className="w-full py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold">
                    Create Subject
                  </button>
                </form>

                <form onSubmit={handleCreateAssignment} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h3 className="font-display font-semibold text-sm text-navy-950">Assign Teacher to Class</h3>
                  <select
                    value={assignTeacherId}
                    onChange={(e) => setAssignTeacherId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    {(usersData?.teachers || []).map((t: any) => (
                      <option key={t.teacherId} value={t.teacherId}>
                        {t.teacherCode} · {t.fullName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={assignSubjectId}
                    onChange={(e) => setAssignSubjectId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    {(academics?.subjects || []).map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.code} · {s.name}
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={assignYearId}
                      onChange={(e) => setAssignYearId(e.target.value)}
                      className="px-2 py-2 rounded-lg border border-slate-300 text-[11px] bg-white"
                    >
                      {(academics?.academicYears || []).map((y: any) => (
                        <option key={y.id} value={y.id}>
                          {y.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={assignSemId}
                      onChange={(e) => setAssignSemId(e.target.value)}
                      className="px-2 py-2 rounded-lg border border-slate-300 text-[11px] bg-white"
                    >
                      {(academics?.semesters || []).map((s: any) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Assignment Section"
                      value={assignSectionId}
                      onChange={(e) => setAssignSectionId(e.target.value)}
                      className="px-2 py-2 rounded-lg border border-slate-300 text-[11px] bg-white"
                    >
                      {(academics?.sections || []).map((sec: any) => (
                        <option key={sec.id} value={sec.id}>
                          {sec.name}
                          {sec.departmentCode ? ` · ${sec.departmentCode}` : ''}
                          {sec.semesterLabel ? ` · ${sec.semesterLabel}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button type="submit" className="w-full py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold">
                    Assign Faculty
                  </button>
                </form>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 font-display font-semibold text-sm text-navy-950">
                  Active Teacher Assignments
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2.5 px-4">Teacher</th>
                        <th className="py-2.5 px-4">Subject</th>
                        <th className="py-2.5 px-4">Academic Year · Semester · Section</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(academics?.teacherAssignments || []).map((a: any) => (
                        <tr key={a.id}>
                          <td className="py-2.5 px-4 font-medium">
                            <span className="font-mono">{a.teacherCode}</span> · {a.teacherName}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="font-mono font-semibold">{a.subjectCode}</span> · {a.subjectName}
                          </td>
                          <td className="py-2.5 px-4">
                            {a.academicYearLabel} · {a.semesterLabel} · {a.sectionName}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'corrections' && (
            <div className="space-y-5">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="font-display font-semibold text-base text-navy-950">
                    Correction Recommendations Queue
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Routine pre-publication corrections may be approved according to institutional policy;
                    post-publication or flagged corrections must be escalated to COE.
                  </p>
                </div>

                <div className="divide-y divide-slate-100">
                  {(corrections?.recommendations || []).length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No teacher correction recommendations recorded.
                    </div>
                  ) : (
                    (corrections?.recommendations || []).map((rec: any) => (
                      <div key={rec.id} className="p-5 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-semibold text-navy-950">
                            {rec.studentUsn} ({rec.studentName}) · {rec.subjectCode} · {rec.componentName}
                          </div>
                          <StatusLabel status={rec.status} />
                        </div>
                        <div className="text-slate-600 flex flex-wrap gap-3 font-mono">
                          <span>Faculty: {rec.teacherCode} ({rec.teacherName})</span>
                          <span>Original: {rec.existingMarks}</span>
                          <span>Proposed: {rec.proposedMarks} / {rec.maxMarks}</span>
                          <span>Attempts: {rec.attemptsUsed} used · {rec.attemptsRemaining} left</span>
                        </div>
                        <div className="text-slate-700">
                          <strong>Reason:</strong> {rec.reasonCode} — {rec.explanation}
                          {rec.flaggedForAdditionalReview && (
                            <span className="ml-2 text-amber-800 font-semibold">(Flagged for Additional Review)</span>
                          )}
                          {rec.isPostPublication && (
                            <span className="ml-2 text-navy-800 font-semibold">(Post-Publication · COE Only)</span>
                          )}
                        </div>
                        {rec.attachmentId && (
                          <a
                            href={`/api/files/${rec.attachmentId}`}
                            className="inline-block text-navy-700 font-semibold hover:underline"
                          >
                            Download Supporting Document
                          </a>
                        )}
                        {['pending_admin', 'returned_for_info'].includes(rec.status) && (
                          <div className="pt-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedRecId(rec.id);
                                setActionType(rec.isPostPublication || rec.flaggedForAdditionalReview ? 'escalate_to_coe' : 'approve_routine');
                              }}
                              className="px-3.5 py-1.5 rounded-lg bg-navy-900 text-white font-semibold"
                            >
                              Review & Decide
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {selectedRecId && (
                <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
                  <form
                    onSubmit={handleCorrectionAction}
                    className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
                  >
                    <h3 className="font-display font-bold text-base text-navy-950">
                      Administrative Correction Action
                    </h3>
                    <div>
                      <label htmlFor="adm-action" className="block text-xs font-semibold text-slate-700 mb-1">
                        Decision
                      </label>
                      <select
                        id="adm-action"
                        value={actionType}
                        onChange={(e) => setActionType(e.target.value as any)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="approve_routine">Approve Routine Pre-Publication Correction</option>
                        <option value="verify">Verify & Hold</option>
                        <option value="request_info">Request More Information</option>
                        <option value="escalate_to_coe">Escalate to COE</option>
                        <option value="reject">Reject with Reason</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="adm-rem" className="block text-xs font-semibold text-slate-700 mb-1">
                        Mandatory Administrative Remarks
                      </label>
                      <textarea
                        id="adm-rem"
                        required
                        minLength={5}
                        rows={3}
                        value={actionRemarks}
                        onChange={(e) => setActionRemarks(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedRecId(null)}
                        className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold"
                      >
                        Record Decision
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}

          {activeTab === 'policies' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form onSubmit={handleProposePolicy} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Propose Correction Policy Update
                </h2>
                <p className="text-xs text-slate-500">
                  Policy updates proposed by Administrators require explicit COE approval before becoming active.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Teacher Correction Attempt Limit (per record)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="10"
                    value={maxTeacherAttempts}
                    onChange={(e) => setMaxTeacherAttempts(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Student Revaluation Limit (per component)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="5"
                    value={maxStudentReqs}
                    onChange={(e) => setMaxStudentReqs(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Justification for Policy Change
                  </label>
                  <textarea
                    required
                    minLength={10}
                    rows={3}
                    value={policyReason}
                    onChange={(e) => setPolicyReason(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <button type="submit" className="w-full py-2.5 rounded-lg bg-navy-900 text-white text-xs font-semibold">
                  Submit Proposal to COE
                </button>
              </form>

              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Institutional Correction Policies
                </h2>
                {policies.map((p: any) => (
                  <div key={p.id} className="border border-slate-200 rounded-lg p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-navy-950">
                        Teacher Limit: {p.maxTeacherAttempts} · Student Limit: {p.maxStudentRequestsPerComponent}
                      </span>
                      <StatusLabel status={p.status === 'active' ? 'approved' : p.status === 'pending_coe_approval' ? 'escalated_to_coe' : 'superseded'} />
                    </div>
                    <p className="mt-1.5 text-slate-600">{p.changeReason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'reports' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="font-display font-semibold text-base text-navy-950">
                Authorized Academic Reports & CSV Export
              </h2>
              <p className="text-xs text-slate-600 max-w-2xl">
                Download sanitized academic marks and integrity hash reports for institutional audit and
                consolidation review. Formula injection protection is applied automatically.
              </p>
              <a
                href="/api/admin/reports/export.csv"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800"
              >
                <Download className="w-4 h-4" />
                <span>Download Academic Marks CSV</span>
              </a>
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
        </>
      )}
    </PortalShell>
  );
}
