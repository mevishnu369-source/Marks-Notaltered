import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Lock,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface StatusLabelProps {
  status: string;
}

const STATUS_MAP: Record<
  string,
  { label: string; colorClass: string; Icon: typeof CheckCircle2 }
> = {
  official_published: {
    label: 'Official Published',
    colorClass: 'text-emerald-700',
    Icon: ShieldCheck,
  },
  published: {
    label: 'Published (Locked)',
    colorClass: 'text-emerald-700',
    Icon: Lock,
  },
  finalized: {
    label: 'Finalized (Locked)',
    colorClass: 'text-navy-800',
    Icon: Lock,
  },
  corrected: {
    label: 'Corrected (Versioned)',
    colorClass: 'text-sky-800',
    Icon: CheckCircle2,
  },
  provisional: {
    label: 'Provisional',
    colorClass: 'text-amber-700',
    Icon: Clock,
  },
  draft: {
    label: 'Draft',
    colorClass: 'text-slate-600',
    Icon: Clock,
  },
  withheld: {
    label: 'Withheld',
    colorClass: 'text-amber-800',
    Icon: AlertTriangle,
  },
  absent: {
    label: 'Absent',
    colorClass: 'text-rose-700',
    Icon: XCircle,
  },
  malpractice_review: {
    label: 'Malpractice / Review',
    colorClass: 'text-rose-800',
    Icon: ShieldAlert,
  },
  malpractice: {
    label: 'Malpractice / Review',
    colorClass: 'text-rose-800',
    Icon: ShieldAlert,
  },
  supplementary: {
    label: 'Supplementary',
    colorClass: 'text-sky-800',
    Icon: Clock,
  },
  superseded: {
    label: 'Superseded',
    colorClass: 'text-slate-500',
    Icon: Archive,
  },
  submitted: {
    label: 'Submitted',
    colorClass: 'text-sky-800',
    Icon: Clock,
  },
  under_teacher_review: {
    label: 'Under Teacher Review',
    colorClass: 'text-sky-800',
    Icon: Clock,
  },
  returned_for_info: {
    label: 'Returned for Info',
    colorClass: 'text-amber-700',
    Icon: AlertTriangle,
  },
  forwarded_to_admin: {
    label: 'Forwarded to Admin',
    colorClass: 'text-navy-700',
    Icon: Clock,
  },
  pending_admin: {
    label: 'Pending Admin Review',
    colorClass: 'text-amber-700',
    Icon: Clock,
  },
  escalated_to_coe: {
    label: 'Escalated to COE',
    colorClass: 'text-navy-800',
    Icon: ShieldAlert,
  },
  awaiting_post_publication_review: {
    label: 'Awaiting Post-Pub Review',
    colorClass: 'text-navy-800',
    Icon: ShieldAlert,
  },
  approved: {
    label: 'Approved',
    colorClass: 'text-emerald-700',
    Icon: CheckCircle2,
  },
  coe_approved: {
    label: 'COE Approved',
    colorClass: 'text-emerald-700',
    Icon: ShieldCheck,
  },
  resolved: {
    label: 'Resolved',
    colorClass: 'text-emerald-700',
    Icon: CheckCircle2,
  },
  rejected: {
    label: 'Rejected',
    colorClass: 'text-rose-700',
    Icon: XCircle,
  },
  coe_rejected: {
    label: 'COE Rejected',
    colorClass: 'text-rose-700',
    Icon: XCircle,
  },
  PASS: {
    label: 'Pass',
    colorClass: 'text-emerald-700',
    Icon: CheckCircle2,
  },
  FAIL: {
    label: 'Fail',
    colorClass: 'text-rose-700',
    Icon: XCircle,
  },
};

export function StatusLabel({ status }: StatusLabelProps) {
  const entry = STATUS_MAP[status] || {
    label: status.replace(/_/g, ' '),
    colorClass: 'text-slate-700',
    Icon: Clock,
  };
  const Icon = entry.Icon;

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${entry.colorClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{entry.label}</span>
    </span>
  );
}
