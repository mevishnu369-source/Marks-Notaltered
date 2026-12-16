import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  LayoutDashboard,
  Upload,
  User,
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

interface StudentDashboardProps {
  institutionName: string;
  onLogout: () => void;
}

export function StudentDashboard({ institutionName, onLogout }: StudentDashboardProps) {
  const [activeTab, setActiveTab] = useState('overview');
  const [data, setData] = useState<any>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [selectedYearId, setSelectedYearId] = useState<string>('all');
  const [selectedSemId, setSelectedSemId] = useState<string>('all');

  // Correction Request Form state
  const [reqSubjectId, setReqSubjectId] = useState('');
  const [reqMarksId, setReqMarksId] = useState('');
  const [claimedMarks, setClaimedMarks] = useState('');
  const [reasonCode, setReasonCode] = useState('Incorrect Marks Entry');
  const [explanation, setExplanation] = useState('');
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [submittingReq, setSubmittingReq] = useState(false);

  async function loadAll() {
    try {
      setLoading(true);
      const [ov, notifRes] = await Promise.all([
        apiRequest('/api/student/overview'),
        apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setData(ov);
      setNotifications(notifRes.notifications || []);
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Unable to load student academic portal.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const filteredSummaries = useMemo(() => {
    if (!data?.subjectSummaries) return [];
    return data.subjectSummaries.filter((s: any) => {
      if (selectedYearId !== 'all' && s.academicYearId !== selectedYearId) return false;
      if (selectedSemId !== 'all' && s.semesterId !== selectedSemId) return false;
      return true;
    });
  }, [data, selectedYearId, selectedSemId]);

  const allComponentsFlat = useMemo(() => {
    if (!data?.subjectSummaries) return [];
    const items: any[] = [];
    for (const s of data.subjectSummaries) {
      for (const c of s.components) {
        items.push({
          ...c,
          subjectId: s.subjectId,
          subjectCode: s.subjectCode,
          subjectName: s.subjectName,
          semesterLabel: s.semesterLabel,
        });
      }
    }
    return items;
  }, [data]);

  const subjectOptions = useMemo(() => {
    if (!data?.subjectSummaries) return [];
    const seen = new Map<string, { subjectId: string; label: string }>();
    for (const s of data.subjectSummaries) {
      seen.set(s.subjectId, { subjectId: s.subjectId, label: `${s.subjectCode} · ${s.subjectName}` });
    }
    return Array.from(seen.values());
  }, [data]);

  const componentOptionsForSubject = useMemo(() => {
    return allComponentsFlat.filter((c) => c.subjectId === reqSubjectId);
  }, [allComponentsFlat, reqSubjectId]);

  const selectedMarkObj = useMemo(() => {
    return allComponentsFlat.find((c) => c.marksId === reqMarksId) || null;
  }, [allComponentsFlat, reqMarksId]);

  async function handleSubmitCorrectionRequest(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!reqMarksId) {
      setError('Please select a subject and examination component.');
      return;
    }
    setSubmittingReq(true);
    try {
      let attachmentId: string | undefined;
      if (attachmentFile) {
        const uploaded = await uploadSupportingFile(attachmentFile);
        attachmentId = uploaded.id;
      }
      await apiRequest('/api/student/correction-requests', {
        method: 'POST',
        body: JSON.stringify({
          marksId: reqMarksId,
          claimedMarks: claimedMarks.trim() !== '' ? Number(claimedMarks) : undefined,
          reasonCode,
          explanation: explanation.trim(),
          attachmentId,
        }),
      });
      setSuccessMsg('Correction / revaluation request submitted and routed to your subject teacher.');
      setClaimedMarks('');
      setExplanation('');
      setAttachmentFile(null);
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to submit correction request.');
    } finally {
      setSubmittingReq(false);
    }
  }

  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'profile', label: 'My Profile', icon: User },
    { id: 'marks', label: 'My Marks', icon: BookOpen },
    { id: 'internal', label: 'Internal Assessment', icon: ClipboardList },
    { id: 'results', label: 'Semester Results', icon: FileCheck2 },
    {
      id: 'corrections',
      label: 'Correction Requests',
      icon: FileText,
      badge: (data?.correctionRequests || []).filter((r: any) =>
        ['submitted', 'under_teacher_review', 'returned_for_info', 'forwarded_to_admin', 'escalated_to_coe', 'awaiting_post_publication_review'].includes(r.status)
      ).length,
    },
    { id: 'marksheet', label: 'Download Marksheet', icon: Download },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      badge: notifications.filter((n) => !n.isRead).length,
    },
  ];

  const profile = data?.profile;
  const chartData = filteredSummaries.map((s: any) => ({
    subject: s.subjectCode,
    percentage: s.percentage,
  }));

  return (
    <PortalShell
      institutionName={institutionName}
      roleTitle="Student"
      userName={profile?.fullName || 'Student'}
      userCode={profile?.usn || ''}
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

      {loading && !data ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
          Loading academic records...
        </div>
      ) : (
        <>
          {activeTab === 'overview' && profile && (
            <div className="space-y-6">
              {/* Profile Summary Banner */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-500">
                    {profile.departmentName} · {profile.programName}
                  </div>
                  <h2 className="font-display font-bold text-xl text-navy-950 mt-1">
                    {profile.fullName}
                  </h2>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600 font-mono">
                    <span>USN: {profile.usn}</span>
                    <span aria-hidden="true">·</span>
                    <span>{profile.academicYear}</span>
                    <span aria-hidden="true">·</span>
                    <span>{profile.currentSemester}</span>
                    <span aria-hidden="true">·</span>
                    <span>{profile.section}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('marksheet')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800 whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Official Marksheet</span>
                </button>
              </div>

              {/* KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Published Marksheets</div>
                  <div className="mt-2 font-display font-bold text-2xl text-navy-950 tabular-nums">
                    {(data?.publications || []).filter((p: any) => p.overallResultStatus === 'official_published').length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Signed by COE Office</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Latest Official SGPA</div>
                  <div className="mt-2 font-display font-bold text-2xl text-navy-950 tabular-nums">
                    {data?.publications?.[0]?.sgpa?.toFixed(2) || '—'}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {data?.publications?.[0]?.semesterLabel || 'Pending publication'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Tracked Subjects</div>
                  <div className="mt-2 font-display font-bold text-2xl text-navy-950 tabular-nums">
                    {(data?.subjectSummaries || []).length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Verified assessments visible</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Correction Requests</div>
                  <div className="mt-2 font-display font-bold text-2xl text-navy-950 tabular-nums">
                    {(data?.correctionRequests || []).length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Submitted across semesters</div>
                </div>
              </div>

              {/* Performance Chart */}
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h3 className="font-display font-semibold text-base text-navy-950">
                  Subject-Wise Performance (%)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Verified internal assessments and published end-semester results
                </p>
                <div className="mt-4 h-64 w-full">
                  {chartData.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-xs text-slate-500">
                      No finalized assessment records available yet.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="subject" tick={{ fontSize: 12, fill: '#334155' }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#334155' }} />
                        <Tooltip />
                        <Bar dataKey="percentage" name="Score %" fill="#16305e" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'profile' && profile && (
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="font-display font-semibold text-lg text-navy-950">Student Academic Profile</h2>
              <p className="text-xs text-slate-500 mt-1">
                Identity and enrollment details are maintained by the institutional administration.
              </p>
              <dl className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Full Name</dt>
                  <dd className="mt-1 font-semibold text-navy-950">{profile.fullName}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">USN / Registration Number</dt>
                  <dd className="mt-1 font-mono font-semibold text-navy-950">{profile.usn}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Registered Email</dt>
                  <dd className="mt-1 text-slate-800">{profile.email}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Department</dt>
                  <dd className="mt-1 text-slate-800">{profile.departmentName}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Program / Course</dt>
                  <dd className="mt-1 text-slate-800">{profile.programName}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Academic Year · Semester · Section</dt>
                  <dd className="mt-1 text-slate-800">
                    {profile.academicYear} · {profile.currentSemester} · {profile.section}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {(activeTab === 'marks' || activeTab === 'internal') && (
            <div className="space-y-5">
              {/* Selectors */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-4">
                <div>
                  <label htmlFor="stu-year-filter" className="block text-xs font-semibold text-slate-600 mb-1">
                    Academic Year
                  </label>
                  <select
                    id="stu-year-filter"
                    value={selectedYearId}
                    onChange={(e) => setSelectedYearId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="all">All Academic Years</option>
                    {(data?.academicYears || []).map((y: any) => (
                      <option key={y.id} value={y.id}>
                        {y.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="stu-sem-filter" className="block text-xs font-semibold text-slate-600 mb-1">
                    Semester
                  </label>
                  <select
                    id="stu-sem-filter"
                    value={selectedSemId}
                    onChange={(e) => setSelectedSemId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="all">All Semesters</option>
                    {(data?.semesters || []).map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {filteredSummaries.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  No finalized marks records found for the selected filter.
                </div>
              ) : (
                filteredSummaries.map((subj: any) => {
                  const comps =
                    activeTab === 'internal'
                      ? subj.components.filter((c: any) => c.componentKey !== 'ese')
                      : subj.components;
                  return (
                    <div
                      key={`${subj.subjectId}-${subj.semesterId}`}
                      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                    >
                      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
                        <div>
                          <div className="text-xs font-mono text-slate-500">
                            {subj.subjectCode} · {subj.academicYearLabel} · {subj.semesterLabel} · {subj.credits} Credits
                          </div>
                          <h3 className="font-display font-semibold text-base text-navy-950 mt-0.5">
                            {subj.subjectName}
                          </h3>
                        </div>
                        <div className="flex items-center gap-4 text-xs">
                          <div className="font-mono tabular-nums font-semibold text-navy-950">
                            Total: {subj.obtained} / {subj.max} ({subj.percentage}%) · Grade: {subj.grade}
                          </div>
                          <StatusLabel status={subj.resultStatus} />
                        </div>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 text-slate-500">
                            <tr>
                              <th className="py-2.5 px-4">Examination Component</th>
                              <th className="py-2.5 px-4 text-right">Max Marks</th>
                              <th className="py-2.5 px-4 text-right">Obtained</th>
                              <th className="py-2.5 px-4">Attendance</th>
                              <th className="py-2.5 px-4">Record State</th>
                              <th className="py-2.5 px-4">Version & Integrity Hash</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {comps.map((c: any) => (
                              <tr key={c.marksId} className="hover:bg-slate-50">
                                <td className="py-2.5 px-4 font-medium text-navy-950">{c.componentName}</td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums">{c.maxMarks}</td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-navy-950">
                                  {c.marksObtained}
                                </td>
                                <td className="py-2.5 px-4 capitalize">{c.attendanceStatus}</td>
                                <td className="py-2.5 px-4">
                                  <StatusLabel status={c.approvalState} />
                                </td>
                                <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                                  v{c.currentVersion} · {c.integrityHash ? `${c.integrityHash.slice(0, 12)}...` : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {(activeTab === 'results' || activeTab === 'marksheet') && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display font-semibold text-lg text-navy-950">
                  Official Published Semester Results & Marksheets
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Each official marksheet carries an Ed25519 digital signature and unique QR verification ID.
                </p>

                {(data?.publications || []).length === 0 ? (
                  <div className="mt-6 py-8 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                    No official semester results have been published yet.
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    {(data?.publications || []).map((pub: any) => (
                      <div
                        key={pub.id}
                        className="border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="font-mono font-bold text-sm text-navy-950">
                              {pub.marksheetCode} (v{pub.version})
                            </span>
                            <StatusLabel status={pub.overallResultStatus} />
                          </div>
                          <div className="mt-1.5 text-xs text-slate-600">
                            {pub.academicYearLabel} · {pub.semesterLabel} · Published{' '}
                            {new Date(pub.publishedAt).toLocaleDateString()}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-4 text-xs font-mono tabular-nums text-navy-900">
                            <span>
                              Marks: {pub.totalMarksObtained}/{pub.totalMaxMarks}
                            </span>
                            <span>Percentage: {pub.percentage}%</span>
                            <span>SGPA: {pub.sgpa}</span>
                            <span>CGPA: {pub.cgpa}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                          <Link
                            to={`/verify/${encodeURIComponent(pub.marksheetCode)}`}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-navy-900 hover:bg-slate-50"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>QR Verify</span>
                          </Link>
                          <a
                            href={`/api/student/marksheets/${pub.id}/pdf`}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download PDF</span>
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'corrections' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Submit Correction / Revaluation Request
                </h2>
                <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                  Students cannot edit marks directly. Limit: {data?.policy?.maxStudentRequestsPerComponent ?? 1}{' '}
                  request per examination component per permitted window.
                </p>

                <form onSubmit={handleSubmitCorrectionRequest} className="mt-5 space-y-4">
                  <div>
                    <label htmlFor="req-subj" className="block text-xs font-semibold text-slate-700 mb-1">
                      1. Select Subject
                    </label>
                    <select
                      id="req-subj"
                      required
                      value={reqSubjectId}
                      onChange={(e) => {
                        setReqSubjectId(e.target.value);
                        setReqMarksId('');
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      <option value="">Choose subject...</option>
                      {subjectOptions.map((s: any) => (
                        <option key={s.subjectId} value={s.subjectId}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="req-comp" className="block text-xs font-semibold text-slate-700 mb-1">
                      2. Select Examination Component
                    </label>
                    <select
                      id="req-comp"
                      required
                      disabled={!reqSubjectId}
                      value={reqMarksId}
                      onChange={(e) => setReqMarksId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white disabled:bg-slate-100"
                    >
                      <option value="">Choose component...</option>
                      {componentOptionsForSubject.map((c: any) => (
                        <option key={c.marksId} value={c.marksId}>
                          {c.componentName} ({c.semesterLabel})
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedMarkObj && (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs flex justify-between">
                      <span className="text-slate-600">Existing Recorded Marks (Read-Only):</span>
                      <span className="font-mono font-bold text-navy-950">
                        {selectedMarkObj.marksObtained} / {selectedMarkObj.maxMarks}
                      </span>
                    </div>
                  )}

                  <div>
                    <label htmlFor="req-claimed" className="block text-xs font-semibold text-slate-700 mb-1">
                      Claimed Correct Marks (Optional)
                    </label>
                    <input
                      id="req-claimed"
                      type="number"
                      step="0.5"
                      min="0"
                      max={selectedMarkObj?.maxMarks || 100}
                      value={claimedMarks}
                      onChange={(e) => setClaimedMarks(e.target.value)}
                      placeholder="e.g. 22"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label htmlFor="req-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                      Predefined Reason
                    </label>
                    <select
                      id="req-reason"
                      value={reasonCode}
                      onChange={(e) => setReasonCode(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {(data?.policy?.allowedReasons || ['Incorrect Marks Entry', 'Calculation Error', 'Other']).map(
                        (r: string) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="req-expl" className="block text-xs font-semibold text-slate-700 mb-1">
                      Detailed Explanation
                    </label>
                    <textarea
                      id="req-expl"
                      required
                      rows={3}
                      minLength={10}
                      value={explanation}
                      onChange={(e) => setExplanation(e.target.value)}
                      placeholder="Describe the discrepancy clearly (minimum 10 characters)..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>

                  <div>
                    <label htmlFor="req-file" className="block text-xs font-semibold text-slate-700 mb-1">
                      Optional Supporting Document (PDF/PNG/JPG, max 5MB)
                    </label>
                    <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-600 cursor-pointer hover:bg-slate-100">
                      <Upload className="w-4 h-4 text-navy-700" />
                      <span className="truncate">
                        {attachmentFile ? attachmentFile.name : 'Choose supporting document...'}
                      </span>
                      <input
                        id="req-file"
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg"
                        onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={submittingReq}
                    className="w-full py-2.5 px-4 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800 disabled:opacity-60"
                  >
                    {submittingReq ? 'Submitting...' : 'Submit Correction Request'}
                  </button>
                </form>
              </div>

              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  My Correction Request Status Tracker
                </h2>
                <div className="mt-4 space-y-3">
                  {(data?.correctionRequests || []).length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500">
                      You have not submitted any correction or revaluation requests.
                    </div>
                  ) : (
                    (data?.correctionRequests || []).map((reqItem: any) => (
                      <div key={reqItem.id} className="border border-slate-200 rounded-lg p-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-semibold text-navy-950">
                            {reqItem.subjectCode} · {reqItem.componentName}
                          </div>
                          <StatusLabel status={reqItem.status} />
                        </div>
                        <div className="mt-1.5 text-slate-600">
                          Reason: <span className="font-medium text-slate-800">{reqItem.reasonCode}</span> ·
                          Recorded: <span className="font-mono">{reqItem.existingMarks}</span>
                          {reqItem.claimedMarks !== null && (
                            <span>
                              {' '}
                              · Claimed: <span className="font-mono">{reqItem.claimedMarks}</span>
                            </span>
                          )}
                        </div>
                        <p className="mt-2 text-slate-700 leading-relaxed">{reqItem.explanation}</p>
                        {reqItem.reviewerComment && (
                          <div className="mt-2 p-2.5 rounded bg-slate-50 border border-slate-200 text-slate-700">
                            <span className="font-semibold">Reviewer Comment:</span> {reqItem.reviewerComment}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'notifications' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="font-display font-semibold text-base text-navy-950">Notifications</h2>
              <div className="mt-4 divide-y divide-slate-100">
                {notifications.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">No notifications.</p>
                ) : (
                  notifications.map((n) => (
                    <div key={n.id} className="py-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-navy-950">{n.title}</span>
                        <span className="font-mono text-slate-400">
                          {new Date(n.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600">{n.message}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </>
      )}
    </PortalShell>
  );
}
