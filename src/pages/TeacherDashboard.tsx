import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  FileEdit,
  History,
  LayoutDashboard,
  Lock,
  Upload,
  Users,
} from 'lucide-react';
import { NotificationItem, PortalShell } from '../components/PortalShell.tsx';
import { StatusLabel } from '../components/StatusLabel.tsx';
import { apiRequest, uploadSupportingFile } from '../lib/api.ts';

interface TeacherDashboardProps {
  institutionName: string;
  onLogout: () => void;
}

export function TeacherDashboard({ institutionName, onLogout }: TeacherDashboardProps) {
  const [activeTab, setActiveTab] = useState('overview');
  const [data, setData] = useState<any>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Marks Entry workflow state
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [selectedComponentId, setSelectedComponentId] = useState('');
  const [draftInputs, setDraftInputs] = useState<
    Record<string, { marksObtained: string; attendanceStatus: string; remarks: string }>
  >({});
  const [showFinalizeReview, setShowFinalizeReview] = useState(false);
  const [confirmFinalCheck, setConfirmFinalCheck] = useState(false);
  const [savingMarks, setSavingMarks] = useState(false);

  // Student Request Review + Correction Recommendation state
  const [recMarksId, setRecMarksId] = useState('');
  const [recStudentRequestId, setRecStudentRequestId] = useState<string | undefined>(undefined);
  const [recProposedMarks, setRecProposedMarks] = useState('');
  const [recReasonCode, setRecReasonCode] = useState('Incorrect Marks Entry');
  const [recExplanation, setRecExplanation] = useState('');
  const [recNote, setRecNote] = useState('');
  const [recFile, setRecFile] = useState<File | null>(null);
  const [submittingRec, setSubmittingRec] = useState(false);

  // Student request review modal state
  const [reviewModal, setReviewModal] = useState<{
    reqId: string;
    status: 'under_teacher_review' | 'returned_for_info' | 'rejected';
  } | null>(null);
  const [reviewComment, setReviewComment] = useState('');

  async function loadAll() {
    try {
      setLoading(true);
      const [ov, notifRes] = await Promise.all([
        apiRequest('/api/teacher/overview'),
        apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setData(ov);
      setNotifications(notifRes.notifications || []);
      if (!selectedAssignmentId && ov.assignments?.length > 0) {
        const preferred =
          ov.assignments.find((a: any) => {
            const hasStuds = (ov.students || []).some(
              (s: any) => s.sectionId === a.sectionId && s.academicYearId === a.academicYearId
            );
            const hasOpenComp = (ov.components || []).some(
              (c: any) =>
                c.subjectId === a.subjectId &&
                c.academicYearId === a.academicYearId &&
                c.semesterId === a.semesterId &&
                c.cycleStatus === 'open' &&
                !c.examLocked
            );
            return hasStuds && hasOpenComp;
          }) ||
          ov.assignments.find((a: any) =>
            (ov.components || []).some(
              (c: any) =>
                c.subjectId === a.subjectId &&
                c.academicYearId === a.academicYearId &&
                c.semesterId === a.semesterId &&
                c.cycleStatus === 'open' &&
                !c.examLocked
            )
          ) ||
          ov.assignments[0];
        setSelectedAssignmentId(preferred.id);
      }
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Unable to load teacher portal.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const selectedAssignment = useMemo(() => {
    return (data?.assignments || []).find((a: any) => a.id === selectedAssignmentId) || null;
  }, [data, selectedAssignmentId]);

  const matchingComponents = useMemo(() => {
    if (!selectedAssignment || !data?.components) return [];
    return data.components.filter(
      (c: any) =>
        c.subjectId === selectedAssignment.subjectId &&
        c.academicYearId === selectedAssignment.academicYearId &&
        c.semesterId === selectedAssignment.semesterId
    );
  }, [data, selectedAssignment]);

  const eligibleStudents = useMemo(() => {
    if (!selectedAssignment || !data?.students) return [];
    return data.students.filter(
      (s: any) =>
        s.sectionId === selectedAssignment.sectionId &&
        s.academicYearId === selectedAssignment.academicYearId
    );
  }, [data, selectedAssignment]);

  useEffect(() => {
    if (matchingComponents.length === 0) {
      if (selectedComponentId) setSelectedComponentId('');
      return;
    }
    if (!matchingComponents.some((c: any) => c.componentId === selectedComponentId)) {
      const preferredComp =
        matchingComponents.find((c: any) => {
          if (c.cycleStatus !== 'open' || c.examLocked) return false;
          return eligibleStudents.some((s: any) => {
            const existing = (data?.marks || []).find(
              (m: any) =>
                m.studentId === s.id &&
                m.subjectId === selectedAssignment?.subjectId &&
                m.componentId === c.componentId
            );
            return !existing?.isLocked;
          });
        }) ||
        matchingComponents.find((c: any) => c.cycleStatus === 'open' && !c.examLocked) ||
        matchingComponents[0];
      setSelectedComponentId(preferredComp.componentId);
    }
  }, [matchingComponents, eligibleStudents]);

  const selectedComponent = useMemo(() => {
    return matchingComponents.find((c: any) => c.componentId === selectedComponentId) || null;
  }, [matchingComponents, selectedComponentId]);

  // Populate draft input map when assignment/component changes
  useEffect(() => {
    if (!selectedAssignment || !selectedComponent || !data?.marks) return;
    const next: Record<string, { marksObtained: string; attendanceStatus: string; remarks: string }> = {};
    for (const s of eligibleStudents) {
      const existing = data.marks.find(
        (m: any) =>
          m.studentId === s.id &&
          m.subjectId === selectedAssignment.subjectId &&
          m.componentId === selectedComponent.componentId
      );
      next[s.id] = {
        marksObtained: existing ? String(existing.marksObtained) : '',
        attendanceStatus: existing ? existing.attendanceStatus : 'present',
        remarks: existing?.remarks || '',
      };
    }
    setDraftInputs(next);
  }, [selectedAssignmentId, selectedComponentId, data, eligibleStudents]);

  async function handleSaveDrafts() {
    if (!selectedAssignment || !selectedComponent) return;
    setError(null);
    setSuccessMsg(null);
    const entries: Array<{ studentId: string; marksObtained: number; attendanceStatus: string; remarks?: string }> = [];

    for (const s of eligibleStudents) {
      const existing = data.marks.find(
        (m: any) =>
          m.studentId === s.id &&
          m.subjectId === selectedAssignment.subjectId &&
          m.componentId === selectedComponent.componentId
      );
      if (existing?.isLocked) continue;

      const row = draftInputs[s.id];
      if (!row) continue;

      const isAbsent = row.attendanceStatus === 'absent';
      if (!isAbsent && (row.marksObtained === '' || row.marksObtained === undefined)) continue;

      const numericMarks = isAbsent ? 0 : Number(row.marksObtained);
      if (!Number.isFinite(numericMarks) || numericMarks < 0 || numericMarks > selectedComponent.maxMarks) {
        setError(
          `Invalid marks for ${s.usn} (${s.fullName}). Enter a number between 0 and ${selectedComponent.maxMarks}.`
        );
        return;
      }

      entries.push({
        studentId: s.id,
        marksObtained: numericMarks,
        attendanceStatus: row.attendanceStatus,
        remarks: row.remarks || undefined,
      });
    }

    if (entries.length === 0) {
      setError('Enter marks for at least one unlocked student before saving draft.');
      return;
    }

    setSavingMarks(true);
    try {
      const res = await apiRequest('/api/teacher/marks/save-draft', {
        method: 'POST',
        body: JSON.stringify({
          academicYearId: selectedAssignment.academicYearId,
          semesterId: selectedAssignment.semesterId,
          sectionId: selectedAssignment.sectionId,
          subjectId: selectedAssignment.subjectId,
          componentId: selectedComponent.componentId,
          entries,
        }),
      });
      setSuccessMsg(`Saved ${res.savedCount} draft marks record(s) safely.`);
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to save draft marks.');
    } finally {
      setSavingMarks(false);
    }
  }

  async function handleFinalizeMarks() {
    if (!selectedAssignment || !selectedComponent || !confirmFinalCheck) return;
    setError(null);
    setSuccessMsg(null);
    setSavingMarks(true);
    try {
      const res = await apiRequest('/api/teacher/marks/finalize', {
        method: 'POST',
        body: JSON.stringify({
          academicYearId: selectedAssignment.academicYearId,
          semesterId: selectedAssignment.semesterId,
          sectionId: selectedAssignment.sectionId,
          subjectId: selectedAssignment.subjectId,
          componentId: selectedComponent.componentId,
          confirmFinalization: true,
        }),
      });
      setShowFinalizeReview(false);
      setConfirmFinalCheck(false);
      setSuccessMsg(
        `Finalized ${res.count} marks record(s) with SHA-256 hashes and Ed25519 digital signature.`
      );
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to finalize marks.');
    } finally {
      setSavingMarks(false);
    }
  }

  async function handleReviewStudentRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewModal) return;
    if (reviewComment.trim().length < 5) {
      setError('A reviewer comment of at least 5 characters is required.');
      return;
    }
    try {
      await apiRequest(`/api/teacher/correction-requests/${reviewModal.reqId}/review`, {
        method: 'POST',
        body: JSON.stringify({ status: reviewModal.status, reviewerComment: reviewComment.trim() }),
      });
      setSuccessMsg('Updated student correction request status.');
      setReviewModal(null);
      setReviewComment('');
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to update student request.');
    }
  }

  const finalizedMarksList = useMemo(() => {
    if (!data?.marks) return [];
    return data.marks
      .filter((m: any) => ['finalized', 'corrected', 'published'].includes(m.approvalState))
      .map((m: any) => {
        const stu = data.students.find((s: any) => s.id === m.studentId);
        const comp = data.components.find((c: any) => c.componentId === m.componentId);
        const maxAttempts = data.policy?.maxTeacherAttempts ?? 2;
        const used = data.attemptsByMarksId?.[m.id] || 0;
        return {
          ...m,
          studentUsn: stu?.usn || '',
          studentName: stu?.fullName || '',
          subjectCode: comp?.subjectCode || '',
          componentName: comp?.componentName || '',
          attemptsUsed: used,
          attemptsRemaining: Math.max(0, maxAttempts - used),
        };
      });
  }, [data]);

  const selectedFinalizedMark = useMemo(() => {
    return finalizedMarksList.find((m: any) => m.id === recMarksId) || null;
  }, [finalizedMarksList, recMarksId]);

  async function handleSubmitRecommendation(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!recMarksId) {
      setError('Select a finalized marks record.');
      return;
    }
    setSubmittingRec(true);
    try {
      let attachmentId: string | undefined;
      if (recFile) {
        const up = await uploadSupportingFile(recFile);
        attachmentId = up.id;
      }
      const res = await apiRequest('/api/teacher/correction-recommendations', {
        method: 'POST',
        body: JSON.stringify({
          marksId: recMarksId,
          studentRequestId: recStudentRequestId,
          proposedMarks: Number(recProposedMarks),
          reasonCode: recReasonCode,
          explanation: recExplanation.trim(),
          recommendationNote: recNote.trim(),
          attachmentId,
        }),
      });
      setSuccessMsg(
        `Correction recommendation submitted (Attempt ${res.attemptsUsed}, ${res.attemptsRemaining} remaining).`
      );
      setRecProposedMarks('');
      setRecExplanation('');
      setRecNote('');
      setRecFile(null);
      setRecStudentRequestId(undefined);
      await loadAll();
    } catch (err: any) {
      setError(err.message || 'Failed to submit correction recommendation.');
    } finally {
      setSubmittingRec(false);
    }
  }

  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'classes', label: 'My Classes & Subjects', icon: BookOpen },
    { id: 'students', label: 'Student List', icon: Users },
    { id: 'enter-marks', label: 'Enter Marks', icon: FileEdit },
    {
      id: 'corrections',
      label: 'Correction Requests',
      icon: ClipboardCheck,
      badge: (data?.studentRequests || []).filter((r: any) =>
        ['submitted', 'under_teacher_review', 'awaiting_post_publication_review'].includes(r.status)
      ).length,
    },
    { id: 'history', label: 'Marks Submission History', icon: History },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      badge: notifications.filter((n) => !n.isRead).length,
    },
  ];

  const profile = data?.profile;

  return (
    <PortalShell
      institutionName={institutionName}
      roleTitle="Teacher / Faculty"
      userName={profile?.fullName || 'Faculty'}
      userCode={profile?.teacherCode || ''}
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
          Loading assigned classes and assessment records...
        </div>
      ) : (
        <>
          {activeTab === 'overview' && profile && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-500">
                    {profile.departmentName} · {profile.designation}
                  </div>
                  <h2 className="font-display font-bold text-xl text-navy-950 mt-1">{profile.fullName}</h2>
                  <div className="text-xs font-mono text-slate-600 mt-1">
                    Teacher ID: {profile.teacherCode} · {profile.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('enter-marks')}
                  className="px-4 py-2.5 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800 whitespace-nowrap shrink-0"
                >
                  Open Marks Entry Workbench
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Assigned Classes</div>
                  <div className="mt-2 font-display font-bold text-2xl text-navy-950 tabular-nums">
                    {(data?.assignments || []).length}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Assigned Students</div>
                  <div className="mt-2 font-display font-bold text-2xl text-navy-950 tabular-nums">
                    {(data?.students || []).length}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Finalized Marks Entries</div>
                  <div className="mt-2 font-display font-bold text-2xl text-navy-950 tabular-nums">
                    {finalizedMarksList.length}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Student Correction Requests</div>
                  <div className="mt-2 font-display font-bold text-2xl text-navy-950 tabular-nums">
                    {(data?.studentRequests || []).length}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'classes' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Assigned Subjects, Courses, Semesters & Sections
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-3 px-4">Subject Code</th>
                      <th className="py-3 px-4">Subject Name</th>
                      <th className="py-3 px-4">Program</th>
                      <th className="py-3 px-4">Academic Year</th>
                      <th className="py-3 px-4">Semester</th>
                      <th className="py-3 px-4">Section</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.assignments || []).map((a: any) => (
                      <tr key={a.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-semibold text-navy-950">{a.subjectCode}</td>
                        <td className="py-3 px-4 font-medium">{a.subjectName}</td>
                        <td className="py-3 px-4">{a.programName}</td>
                        <td className="py-3 px-4 font-mono">{a.academicYearLabel}</td>
                        <td className="py-3 px-4">{a.semesterLabel}</td>
                        <td className="py-3 px-4">{a.sectionName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'students' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Eligible Students in Assigned Classes
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Access is strictly restricted on the server to students enrolled in your assigned sections.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-3 px-4">USN</th>
                      <th className="py-3 px-4">Student Name</th>
                      <th className="py-3 px-4">Program</th>
                      <th className="py-3 px-4">Section</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.students || []).map((s: any) => (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-semibold text-navy-950">{s.usn}</td>
                        <td className="py-3 px-4 font-medium">{s.fullName}</td>
                        <td className="py-3 px-4">{s.programName}</td>
                        <td className="py-3 px-4">{s.sectionName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'enter-marks' && (
            <div className="space-y-5">
              {(data?.assignments || []).length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-600">
                  No classes or subjects are currently assigned to your faculty profile. Ask an Administrator to assign a subject, semester, and section before entering marks.
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="assign-select" className="block text-xs font-semibold text-slate-700 mb-1">
                      1. Assigned Subject · Section · Semester
                    </label>
                    <select
                      id="assign-select"
                      value={selectedAssignmentId}
                      onChange={(e) => {
                        setError(null);
                        setSuccessMsg(null);
                        setSelectedAssignmentId(e.target.value);
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {(data?.assignments || []).map((a: any) => {
                        const studCount = (data?.students || []).filter(
                          (s: any) => s.sectionId === a.sectionId && s.academicYearId === a.academicYearId
                        ).length;
                        const hasOpenComp = (data?.components || []).some(
                          (c: any) =>
                            c.subjectId === a.subjectId &&
                            c.academicYearId === a.academicYearId &&
                            c.semesterId === a.semesterId &&
                            c.cycleStatus === 'open' &&
                            !c.examLocked
                        );
                        return (
                          <option key={a.id} value={a.id}>
                            {a.subjectCode} – {a.subjectName} ({a.academicYearLabel} · {a.semesterLabel} · {a.sectionName}) · {studCount} student(s) · {hasOpenComp ? 'Open' : 'Locked/Published'}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="comp-select" className="block text-xs font-semibold text-slate-700 mb-1">
                      2. Examination Component
                    </label>
                    <select
                      id="comp-select"
                      value={selectedComponentId}
                      disabled={matchingComponents.length === 0}
                      onChange={(e) => {
                        setError(null);
                        setSuccessMsg(null);
                        setSelectedComponentId(e.target.value);
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white disabled:bg-slate-100"
                    >
                      {matchingComponents.length === 0 ? (
                        <option value="">No examination components configured for this semester</option>
                      ) : (
                        matchingComponents.map((c: any) => {
                          const isOpen = c.cycleStatus === 'open' && !c.examLocked && new Date() <= new Date(c.deadline);
                          return (
                            <option key={c.componentId} value={c.componentId}>
                              {c.componentName} (Max: {c.maxMarks} · {c.cycleName} · {isOpen ? 'Open' : 'Locked'})
                            </option>
                          );
                        })
                      )}
                    </select>
                  </div>
                </div>
              )}

              {selectedAssignment && matchingComponents.length === 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-xs text-amber-900">
                  No open examination cycle or assessment components exist yet for{' '}
                  <strong>{selectedAssignment.subjectCode}</strong> ({selectedAssignment.academicYearLabel} ·{' '}
                  {selectedAssignment.semesterLabel}). Ask the Controller of Examinations (COE) to open an examination cycle for this semester.
                </div>
              )}

              {selectedComponent && (() => {
                const deadlinePassed = new Date() > new Date(selectedComponent.deadline);
                const isCycleLocked = selectedComponent.examLocked || selectedComponent.cycleStatus !== 'open' || deadlinePassed;
                const allStudentsLocked =
                  eligibleStudents.length > 0 &&
                  eligibleStudents.every((s: any) =>
                    data.marks.some(
                      (m: any) =>
                        m.studentId === s.id &&
                        m.subjectId === selectedAssignment.subjectId &&
                        m.componentId === selectedComponent.componentId &&
                        m.isLocked
                    )
                  );
                const hasDraftsToFinalize = eligibleStudents.some((s: any) =>
                  data.marks.some(
                    (m: any) =>
                      m.studentId === s.id &&
                      m.subjectId === selectedAssignment.subjectId &&
                      m.componentId === selectedComponent.componentId &&
                      m.approvalState === 'draft' &&
                      !m.isLocked
                  )
                );

                return (
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
                      <div>
                        <h3 className="font-display font-semibold text-sm text-navy-950">
                          {selectedAssignment?.subjectCode} · {selectedComponent.componentName}
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5 font-mono">
                          Max Marks: {selectedComponent.maxMarks} · Deadline:{' '}
                          {new Date(selectedComponent.deadline).toLocaleDateString()} · Cycle Status:{' '}
                          {selectedComponent.cycleStatus}
                        </p>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          disabled={savingMarks || isCycleLocked || eligibleStudents.length === 0 || allStudentsLocked}
                          onClick={handleSaveDrafts}
                          className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-navy-900 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50"
                        >
                          Save Draft Marks
                        </button>
                        <button
                          type="button"
                          disabled={savingMarks || isCycleLocked || !hasDraftsToFinalize}
                          onClick={() => setShowFinalizeReview(true)}
                          className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800 inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>Review & Finalize</span>
                        </button>
                      </div>
                    </div>

                    {isCycleLocked && (
                      <div className="px-5 py-3 bg-amber-50 border-b border-amber-200 text-xs text-amber-900">
                        {deadlinePassed && selectedComponent.cycleStatus === 'open'
                          ? 'The marks entry deadline for this component has passed.'
                          : `This examination cycle is "${selectedComponent.cycleStatus}" and locked for direct marks entry.`}{' '}
                        Switch to an open semester/component above, or use <strong>Recommend Correction</strong> for finalized marks.
                      </div>
                    )}

                    {!isCycleLocked && allStudentsLocked && (
                      <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 text-xs text-slate-700">
                        All enrolled students already have finalized/locked marks for <strong>{selectedComponent.componentName}</strong>. Choose another component (such as IA2, IA3, Practical, or ESE), or click <strong>Recommend Correction</strong> on a student row to update finalized marks.
                      </div>
                    )}

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="py-3 px-4">USN</th>
                            <th className="py-3 px-4">Student Name</th>
                            <th className="py-3 px-4">Obtained Marks (Max {selectedComponent.maxMarks})</th>
                            <th className="py-3 px-4">Attendance Status</th>
                            <th className="py-3 px-4">Remarks</th>
                            <th className="py-3 px-4">Lock State</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {eligibleStudents.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-8 px-4 text-center text-xs text-slate-500">
                                No students are currently enrolled in{' '}
                                <strong>
                                  {selectedAssignment?.academicYearLabel} · {selectedAssignment?.semesterLabel} · {selectedAssignment?.sectionName}
                                </strong>
                                . Select your active current-semester class from dropdown #1 above to enter marks.
                              </td>
                            </tr>
                          ) : (
                            eligibleStudents.map((s: any) => {
                              const existing = data.marks.find(
                                (m: any) =>
                                  m.studentId === s.id &&
                                  m.subjectId === selectedAssignment.subjectId &&
                                  m.componentId === selectedComponent.componentId
                              );
                              const locked = Boolean(existing?.isLocked) || isCycleLocked;
                              const rowVal = draftInputs[s.id] || {
                                marksObtained: '',
                                attendanceStatus: 'present',
                                remarks: '',
                              };

                              return (
                                <tr key={s.id} className="hover:bg-slate-50">
                                  <td className="py-2.5 px-4 font-mono font-semibold text-navy-950">{s.usn}</td>
                                  <td className="py-2.5 px-4">{s.fullName}</td>
                                  <td className="py-2.5 px-4">
                                    <input
                                      type="number"
                                      step="0.5"
                                      min="0"
                                      max={selectedComponent.maxMarks}
                                      disabled={locked || rowVal.attendanceStatus === 'absent'}
                                      value={rowVal.marksObtained}
                                      onChange={(e) =>
                                        setDraftInputs((prev) => ({
                                          ...prev,
                                          [s.id]: { ...rowVal, marksObtained: e.target.value },
                                        }))
                                      }
                                      className="w-24 px-2.5 py-1.5 rounded border border-slate-300 font-mono text-xs disabled:bg-slate-100"
                                    />
                                  </td>
                                  <td className="py-2.5 px-4">
                                    <select
                                      disabled={locked}
                                      value={rowVal.attendanceStatus}
                                      onChange={(e) =>
                                        setDraftInputs((prev) => ({
                                          ...prev,
                                          [s.id]: {
                                            ...rowVal,
                                            attendanceStatus: e.target.value,
                                            marksObtained: e.target.value === 'absent' ? '0' : rowVal.marksObtained,
                                          },
                                        }))
                                      }
                                      className="px-2.5 py-1.5 rounded border border-slate-300 text-xs bg-white disabled:bg-slate-100"
                                    >
                                      <option value="present">Present</option>
                                      <option value="absent">Absent</option>
                                      <option value="malpractice">Malpractice</option>
                                      <option value="withheld">Withheld</option>
                                    </select>
                                  </td>
                                  <td className="py-2.5 px-4">
                                    <input
                                      type="text"
                                      disabled={locked}
                                      value={rowVal.remarks}
                                      onChange={(e) =>
                                        setDraftInputs((prev) => ({
                                          ...prev,
                                          [s.id]: { ...rowVal, remarks: e.target.value },
                                        }))
                                      }
                                      placeholder="Optional note"
                                      className="w-36 px-2.5 py-1.5 rounded border border-slate-300 text-xs disabled:bg-slate-100"
                                    />
                                  </td>
                                  <td className="py-2.5 px-4">
                                    {existing ? (
                                      <div className="flex items-center gap-2">
                                        <StatusLabel status={existing.approvalState} />
                                        {Boolean(existing?.isLocked) && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setRecMarksId(existing.id);
                                              setActiveTab('corrections');
                                            }}
                                            className="text-[11px] font-semibold text-navy-700 hover:underline"
                                          >
                                            Recommend Correction
                                          </button>
                                        )}
                                      </div>
                                    ) : (
                                      <span className="text-slate-400">Not entered</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* Finalize Review Confirmation Modal */}
              {showFinalizeReview && (
                <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
                  <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6">
                    <h3 className="font-display font-bold text-base text-navy-950">
                      Confirm Marks Finalization & Cryptographic Signing
                    </h3>
                    <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                      Once finalized, draft marks for <strong>{selectedAssignment?.subjectCode}</strong> ·{' '}
                      <strong>{selectedComponent?.componentName}</strong> will receive canonical SHA-256
                      hashes, an Ed25519 digital signature, and be permanently locked against direct editing
                      or deletion. Any future change will require the authorized correction workflow.
                    </p>
                    <label className="mt-4 flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmFinalCheck}
                        onChange={(e) => setConfirmFinalCheck(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        I have reviewed all student marks and confirm they are accurate for official
                        finalization.
                      </span>
                    </label>
                    <div className="mt-6 flex justify-end gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setShowFinalizeReview(false);
                          setConfirmFinalCheck(false);
                        }}
                        className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!confirmFinalCheck || savingMarks}
                        onClick={handleFinalizeMarks}
                        className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {savingMarks ? 'Finalizing...' : 'Finalize & Lock Marks'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'corrections' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Student Correction Requests assigned to this Teacher */}
              <div className="lg:col-span-7 space-y-5">
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display font-semibold text-base text-navy-950">
                    Assigned Student Correction Requests
                  </h2>
                  <div className="mt-4 space-y-3">
                    {(data?.studentRequests || []).length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-500">
                        No student correction requests currently assigned to you.
                      </div>
                    ) : (
                      (data?.studentRequests || []).map((sr: any) => (
                        <div key={sr.id} className="border border-slate-200 rounded-lg p-4 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-navy-950">
                              {sr.studentUsn} ({sr.studentName}) · {sr.subjectCode} · {sr.componentName}
                            </span>
                            <StatusLabel status={sr.status} />
                          </div>
                          <div className="mt-1.5 text-slate-600">
                            Recorded: <span className="font-mono font-semibold">{sr.existingMarks}</span>
                            {sr.claimedMarks !== null && (
                              <span>
                                {' '}
                                · Student Claimed: <span className="font-mono font-semibold">{sr.claimedMarks}</span>
                              </span>
                            )}{' '}
                            · Reason: {sr.reasonCode}
                          </div>
                          <p className="mt-2 text-slate-700">{sr.explanation}</p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setRecMarksId(sr.marksId);
                                setRecStudentRequestId(sr.id);
                                setRecReasonCode(sr.reasonCode);
                                if (sr.claimedMarks !== null) setRecProposedMarks(String(sr.claimedMarks));
                              }}
                              className="px-3 py-1.5 rounded bg-navy-900 text-white font-semibold"
                            >
                              Recommend Correction
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReviewComment('');
                                setReviewModal({ reqId: sr.id, status: 'returned_for_info' });
                              }}
                              className="px-3 py-1.5 rounded border border-slate-300 text-slate-700 font-semibold"
                            >
                              Request Info
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReviewComment('');
                                setReviewModal({ reqId: sr.id, status: 'rejected' });
                              }}
                              className="px-3 py-1.5 rounded border border-rose-200 text-rose-700 font-semibold"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* My Recommendation History */}
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display font-semibold text-base text-navy-950">
                    My Correction Recommendation Tracker
                  </h2>
                  <div className="mt-4 space-y-3">
                    {(data?.recommendations || []).length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-500">
                        No correction recommendations submitted yet.
                      </div>
                    ) : (
                      (data?.recommendations || []).map((rec: any) => (
                        <div key={rec.id} className="border border-slate-200 rounded-lg p-4 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-navy-950">
                              {rec.studentUsn} · {rec.studentName} · Attempt #{rec.attemptNumber}
                            </span>
                            <StatusLabel status={rec.status} />
                          </div>
                          <div className="mt-1.5 text-slate-600 font-mono">
                            {rec.existingMarks} → {rec.proposedMarks} (Max {rec.maxMarks}) · {rec.reasonCode}
                          </div>
                          <p className="mt-1.5 text-slate-700">{rec.explanation}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Correction Recommendation Form */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 h-fit">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Submit Teacher Correction Recommendation
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Policy limit: maximum {data?.policy?.maxTeacherAttempts ?? 2} recommendation(s) per
                  finalized marks record. Existing marks are locked read-only.
                </p>

                <form onSubmit={handleSubmitRecommendation} className="mt-4 space-y-3.5">
                  <div>
                    <label htmlFor="rec-mark-select" className="block text-xs font-semibold text-slate-700 mb-1">
                      Select Finalized Marks Record
                    </label>
                    <select
                      id="rec-mark-select"
                      required
                      value={recMarksId}
                      onChange={(e) => setRecMarksId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      <option value="">Choose finalized student mark...</option>
                      {finalizedMarksList.map((m: any) => (
                        <option key={m.id} value={m.id}>
                          {m.studentUsn} · {m.subjectCode} · {m.componentName} ({m.marksObtained}/{m.maxMarks})
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedFinalizedMark && (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <div className="flex justify-between">
                        <span className="text-slate-600">Existing Marks (Authoritative Read-Only):</span>
                        <span className="font-mono font-bold text-navy-950">
                          {selectedFinalizedMark.marksObtained} / {selectedFinalizedMark.maxMarks}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">Correction Attempts:</span>
                        <span className="font-mono font-semibold text-navy-800">
                          Used: {selectedFinalizedMark.attemptsUsed} · Remaining:{' '}
                          {selectedFinalizedMark.attemptsRemaining}
                        </span>
                      </div>
                    </div>
                  )}

                  <div>
                    <label htmlFor="rec-proposed" className="block text-xs font-semibold text-slate-700 mb-1">
                      Proposed Corrected Marks
                    </label>
                    <input
                      id="rec-proposed"
                      type="number"
                      step="0.5"
                      min="0"
                      max={selectedFinalizedMark?.maxMarks || 100}
                      required
                      value={recProposedMarks}
                      onChange={(e) => setRecProposedMarks(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label htmlFor="rec-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                      Predefined Reason
                    </label>
                    <select
                      id="rec-reason"
                      value={recReasonCode}
                      onChange={(e) => setRecReasonCode(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {(
                        data?.policy?.allowedReasons || [
                          'Incorrect Marks Entry',
                          'Calculation Error',
                          'Data Entry Mistake',
                          'Incorrect Student Record Mapping',
                          'Incorrect Assessment Component',
                          'Marks Entered for the Wrong Student',
                          'Marks Verification Error',
                          'Other',
                        ]
                      ).map((r: string) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="rec-expl" className="block text-xs font-semibold text-slate-700 mb-1">
                      Mandatory Explanation (min 10 chars)
                    </label>
                    <textarea
                      id="rec-expl"
                      required
                      minLength={10}
                      rows={3}
                      value={recExplanation}
                      onChange={(e) => setRecExplanation(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>

                  <div>
                    <label htmlFor="rec-note" className="block text-xs font-semibold text-slate-700 mb-1">
                      Teacher Recommendation Note
                    </label>
                    <input
                      id="rec-note"
                      type="text"
                      required
                      minLength={5}
                      value={recNote}
                      onChange={(e) => setRecNote(e.target.value)}
                      placeholder="e.g. Verified against physical answer script"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>

                  <div>
                    <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-600 cursor-pointer">
                      <Upload className="w-4 h-4 text-navy-700" />
                      <span className="truncate">
                        {recFile ? recFile.name : 'Optional supporting document (PDF/PNG/JPG)...'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg"
                        onChange={(e) => setRecFile(e.target.files?.[0] || null)}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={submittingRec}
                    className="w-full py-2.5 px-4 rounded-lg bg-navy-900 text-white text-xs font-semibold hover:bg-navy-800 disabled:opacity-60"
                  >
                    {submittingRec ? 'Submitting Recommendation...' : 'Submit Recommendation'}
                  </button>
                </form>
              </div>
            </div>
          )}

          {activeTab === 'history' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="font-display font-semibold text-base text-navy-950">
                  Marks Submission & Hash History
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-3 px-4">USN</th>
                      <th className="py-3 px-4">Subject</th>
                      <th className="py-3 px-4">Component</th>
                      <th className="py-3 px-4 text-right">Marks</th>
                      <th className="py-3 px-4">State</th>
                      <th className="py-3 px-4">Version & Integrity Hash</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {finalizedMarksList.map((m: any) => (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono font-semibold">{m.studentUsn}</td>
                        <td className="py-2.5 px-4">{m.subjectCode}</td>
                        <td className="py-2.5 px-4">{m.componentName}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                          {m.marksObtained} / {m.maxMarks}
                        </td>
                        <td className="py-2.5 px-4">
                          <StatusLabel status={m.approvalState} />
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                          v{m.currentVersion} · {m.integrityHash ? `${m.integrityHash.slice(0, 16)}...` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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

          {reviewModal && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <form
                onSubmit={handleReviewStudentRequest}
                className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
              >
                <h3 className="font-display font-bold text-base text-navy-950">
                  {reviewModal.status === 'returned_for_info'
                    ? 'Request Additional Information'
                    : 'Reject Student Correction Request'}
                </h3>
                <div>
                  <label htmlFor="teacher-review-comment" className="block text-xs font-semibold text-slate-700 mb-1">
                    Reviewer Comment (min 5 characters)
                  </label>
                  <textarea
                    id="teacher-review-comment"
                    required
                    minLength={5}
                    rows={3}
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Provide clear academic justification for the student..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setReviewModal(null);
                      setReviewComment('');
                    }}
                    className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold"
                  >
                    Confirm Status Update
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
