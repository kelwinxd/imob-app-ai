import { Navigate, useParams } from "react-router";
import { formatCents } from "@imob/shared";
import { errorText } from "../../../shared/api/http";
import { Alert } from "../../../shared/ui/Alert";
import { Button } from "../../../shared/ui/Button";
import { Card } from "../../../shared/ui/Card";
import { PageHeader } from "../../../shared/ui/PageHeader";
import { FullPageSpinner } from "../../../shared/ui/Spinner";
import { PaymentStatusBadge } from "../components/PaymentHistory";
import { useMockPayment } from "../hooks/useBilling";

// Faz o papel da página do provedor quando PAYMENT_PROVIDER=mock.
export function MockCheckoutPage() {
  const { paymentId = "" } = useParams();
  const { payment, pay, paying, done, error } = useMockPayment(paymentId);

  if (done) return <Navigate to={`/creditos?pagamento=${paymentId}`} replace />;

  return (
    <>
      <PageHeader title="Pagamento simulado" subtitle="Ambiente de teste: escolha o resultado. Nada é cobrado." back={{ to: "/creditos", label: "Créditos" }} />
      {payment.isPending ? (
        <FullPageSpinner />
      ) : payment.isError ? (
        <Alert tone="danger">{errorText(payment.error)}</Alert>
      ) : (
        <Card className="mx-auto flex w-full max-w-md flex-col gap-5 p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold text-stone-900">{payment.data.packageLabel}</p>
              <p className="text-sm text-stone-600">
                {payment.data.credits} {payment.data.credits === 1 ? "crédito" : "créditos"}
              </p>
            </div>
            <PaymentStatusBadge status={payment.data.status} />
          </div>
          <p className="text-3xl font-semibold tracking-tight text-stone-900">{formatCents(payment.data.amountCents)}</p>
          {payment.data.status === "pending" ? (
            <div className="grid grid-cols-2 gap-3">
              <Button variant="secondary" loading={paying === "rejected"} disabled={Boolean(paying)} onClick={() => pay("rejected")}>
                Recusar
              </Button>
              <Button loading={paying === "approved"} disabled={Boolean(paying)} onClick={() => pay("approved")}>
                Aprovar
              </Button>
            </div>
          ) : (
            <Alert tone="info">Este pagamento já foi concluído.</Alert>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
        </Card>
      )}
    </>
  );
}
