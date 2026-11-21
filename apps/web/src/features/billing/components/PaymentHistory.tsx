import { formatCents, PAYMENT_STATUS_LABELS, type PaymentDTO, type PaymentStatus } from "@imob/shared";
import { formatDateTime } from "../../../shared/lib/format";
import { Badge, type BadgeTone } from "../../../shared/ui/Badge";
import { Card } from "../../../shared/ui/Card";

const TONE: Record<PaymentStatus, BadgeTone> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
  refunded: "neutral",
};

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  return <Badge tone={TONE[status]}>{PAYMENT_STATUS_LABELS[status]}</Badge>;
}

export function PaymentHistory({ payments }: { payments: PaymentDTO[] }) {
  if (payments.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold text-stone-900">Compras</h2>
      <Card className="divide-y divide-stone-100">
        {payments.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
            <div className="min-w-0">
              <p className="font-medium text-stone-900">
                {p.packageLabel} · {p.credits} {p.credits === 1 ? "crédito" : "créditos"}
              </p>
              <p className="text-stone-500">
                {formatDateTime(p.createdAt)}
                {p.provider === "mock" && " · simulado"}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="tabular-nums text-stone-700">{formatCents(p.amountCents)}</span>
              <PaymentStatusBadge status={p.status} />
            </div>
          </div>
        ))}
      </Card>
    </section>
  );
}
