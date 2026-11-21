import type { PaymentDTO } from "@imob/shared";
import { Alert } from "../../../shared/ui/Alert";
import { Spinner } from "../../../shared/ui/Spinner";

interface PaymentReturnAlertProps {
  payment: PaymentDTO | null;
  loading: boolean;
  error: string | null;
}

export function PaymentReturnAlert({ payment, loading, error }: PaymentReturnAlertProps) {
  if (error) return <Alert tone="danger">{error}</Alert>;
  if (loading || !payment) {
    return (
      <Alert tone="info">
        <span className="inline-flex items-center gap-2"><Spinner size={14} /> Conferindo o pagamento…</span>
      </Alert>
    );
  }
  const credits = `${payment.credits} ${payment.credits === 1 ? "crédito" : "créditos"}`;
  switch (payment.status) {
    case "approved":
      return <Alert tone="success" title="Pagamento aprovado">{credits} adicionado{payment.credits === 1 ? "" : "s"} ao seu saldo.</Alert>;
    case "pending":
      return (
        <Alert tone="warning" title="Aguardando a confirmação do pagamento">
          Pix e alguns cartões levam alguns instantes. Os créditos entram sozinhos assim que o pagamento for confirmado, mesmo que você saia desta página.
        </Alert>
      );
    case "rejected":
      return <Alert tone="danger" title="Pagamento recusado">Nada foi cobrado. Tente outro meio de pagamento.</Alert>;
    case "cancelled":
      return <Alert tone="info" title="Pagamento cancelado">Nada foi cobrado.</Alert>;
    case "refunded":
      return <Alert tone="info" title="Pagamento estornado">Os créditos desta compra foram removidos do saldo.</Alert>;
  }
}
