import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { StatusLabel } from '../components/StatusLabel.tsx';

export function VerifyMarksheetPage() {
  const { marksheetCode } = useParams<{ marksheetCode: string }>();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!marksheetCode) return;
    setLoading(true);
    setError(null);
    apiRequest(`/api/public/verify/${encodeURIComponent(marksheetCode)}`)
      .then((res) => setData(res))
      .catch((err) => setError(err.message || 'Verification failed.'))
      .finally(() => setLoading(false));
  }, [marksheetCode]);

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-800 hover:underline mb-6"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to BMS Portal</span>
        </Link>

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-center justify-between flex-wrap gap-4 pb-6 border-b border-slate-200">
            <div>
              <p className="text-xs font-medium text-slate-500">Cryptographic Transcript Verification</p>
              <h1 className="font-display font-bold text-xl sm:text-2xl text-navy-950 mt-1 font-mono">
                {marksheetCode}
              </h1>
            </div>
            {data?.found && (
              <div className="flex items-center gap-2">
                {data.authentic ? (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
                    <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                    <span>Authentic Official Record</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-rose-700">
                    <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                    <span>Verification Mismatch</span>
                  </span>
                )}
              </div>
            )}
          </div>

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Verifying Ed25519 signature and SHA-256 snapshot digest...
            </div>
          ) : error ? (
            <div className="mt-6 p-4 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <div>
                <p className="font-semibold">Record Not Verified</p>
                <p className="mt-1 text-xs">{error}</p>
              </div>
            </div>
          ) : (
            <div className="mt-6 space-y-6">
              {data.isSuperseded && (
                <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">This marksheet has been superseded by a later authorized correction.</p>
                    {data.supersededByCode && (
                      <p className="mt-1">
                        View latest official version:{' '}
                        <Link
                          to={`/verify/${encodeURIComponent(data.supersededByCode)}`}
                          className="font-mono font-semibold underline"
                        >
                          {data.supersededByCode}
                        </Link>
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">Issuing Institution</div>
                  <div className="mt-1 font-semibold text-navy-950">{data.institutionName}</div>
                </div>
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">Publication Status</div>
                  <div className="mt-1">
                    <StatusLabel status={data.publicationStatus} />
                  </div>
                </div>
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">Official Signature Check</div>
                  <div className="mt-1 font-semibold text-navy-950 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    <span>
                      {data.matchesOfficialSignedRecord
                        ? `Valid (${data.signature?.algorithm || 'Ed25519'} · Key ${data.signature?.keyId})`
                        : 'Signature Verification Failed'}
                    </span>
                  </div>
                </div>
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">Snapshot SHA-256 Digest & Version</div>
                  <div className="mt-1 font-mono text-navy-950">
                    v{data.version} · {data.snapshotHashPrefix}
                  </div>
                </div>
              </div>

              {data.requiresAuthForStudentDetails ? (
                <div className="p-4 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-700 flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-navy-800 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-navy-950">Student Identity & Marks Protected</p>
                    <p className="mt-1 leading-relaxed">
                      In accordance with institutional privacy policy, private student details and subject-wise
                      marks are hidden on public QR scans. Sign in as the student owner, Administrator, or COE
                      to inspect the full verified transcript.
                    </p>
                    <Link
                      to="/login/student"
                      className="inline-block mt-2 font-semibold text-navy-800 hover:underline"
                    >
                      Sign in to view full transcript
                    </Link>
                  </div>
                </div>
              ) : (
                data.privateDetails && (
                  <div className="pt-4 border-t border-slate-200">
                    <h2 className="font-display font-semibold text-base text-navy-950">
                      Authenticated Student Transcript Details
                    </h2>
                    <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <div className="text-slate-500">Student Name</div>
                        <div className="font-semibold text-navy-950">{data.privateDetails.fullName}</div>
                      </div>
                      <div>
                        <div className="text-slate-500">USN</div>
                        <div className="font-mono font-semibold text-navy-950">{data.privateDetails.usn}</div>
                      </div>
                      <div>
                        <div className="text-slate-500">SGPA / CGPA</div>
                        <div className="font-mono font-semibold text-navy-950">
                          {data.privateDetails.sgpa} / {data.privateDetails.cgpa}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Percentage</div>
                        <div className="font-mono font-semibold text-navy-950">
                          {data.privateDetails.percentage}%
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="py-2.5 px-3">Code</th>
                            <th className="py-2.5 px-3">Subject</th>
                            <th className="py-2.5 px-3 text-right">Total</th>
                            <th className="py-2.5 px-3 text-center">Grade</th>
                            <th className="py-2.5 px-3 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.privateDetails.subjects.map((s: any) => (
                            <tr key={s.subjectCode}>
                              <td className="py-2 px-3 font-mono font-semibold">{s.subjectCode}</td>
                              <td className="py-2 px-3">{s.subjectName}</td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">
                                {s.totalObtained}/{s.totalMax}
                              </td>
                              <td className="py-2 px-3 text-center font-semibold">{s.grade}</td>
                              <td className="py-2 px-3 text-center">
                                <StatusLabel status={s.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
