import { useSearchParams } from "react-router";
import { errorText } from "../../../shared/api/http";
import { Alert } from "../../../shared/ui/Alert";
import { Card } from "../../../shared/ui/Card";
import { PageHeader } from "../../../shared/ui/PageHeader";
import { FullPageSpinner } from "../../../shared/ui/Spinner";
import { PackageCard } from "../components/PackageCard";
import { PaymentHistory } from "../components/PaymentHistory";
import { PaymentReturnAlert } from "../components/PaymentReturnAlert";
import { useBilling, useCheckout, usePaymentReturn } from "../hooks/useBilling";

const HIGHLIGHT = "pacote5";

export function CreditsPage() {
  const [params] = useSearchParams();
  const returnedId = params.get("pagamento");
  const billing = useBilling();
  const checkout = useCheckout();
  const paymentReturn = usePaymentReturn(returnedId);

  return (
    <>
      <PageHeader
        title="Créditos"
        subtitle="Cada crédito libera um imóvel: decorações e novas gerações dele não cobram de novo."
        back={{ to: "/", label: "Imóveis" }}
      />
      {returnedId && <PaymentReturnAlert {...paymentReturn} />}
      {billing.isPending ? (
        <FullPageSpinner />
      ) : billing.isError ? (
        <Alert tone="danger">{errorText(billing.error)}</Alert>
      ) : (
        <>
          <Card className="flex items-center justify-between gap-4 p-5">
            <div>
              <p className="text-sm text-stone-600">Seu saldo</p>
              <p className="text-3xl font-semibold tracking-tight text-stone-900 tabular-nums">
                {billing.data.balance} <span className="text-base font-normal text-stone-600">{billing.data.balance === 1 ? "crédito" : "créditos"}</span>
              </p>
            </div>
            <p className="max-w-xs text-right text-sm text-stone-600">O crédito só é usado na primeira geração de um imóvel.</p>
          </Card>

          {billing.data.provider === "mock" && (
            <Alert tone="warning" title="Pagamento simulado">
              Nenhuma cobrança real acontece neste ambiente. Configure PAYMENT_PROVIDER=mercadopago para cobrar de verdade.
            </Alert>
          )}

          <section className="flex flex-col gap-3">
            <h2 className="text-base font-semibold text-stone-900">Comprar créditos</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              {billing.data.packages.map((pkg) => (
                <PackageCard
                  key={pkg.id}
                  pkg={pkg}
                  highlight={pkg.id === HIGHLIGHT}
                  buying={checkout.buyingId === pkg.id}
                  disabled={Boolean(checkout.buyingId)}
                  onBuy={() => checkout.buy(pkg.id)}
                />
              ))}
            </div>
            <p className="text-xs text-stone-500">Pagamento único por Pix ou cartão, pelo Mercado Pago. Os créditos não expiram.</p>
            {checkout.error && <Alert tone="danger">{checkout.error}</Alert>}
          </section>

          <PaymentHistory payments={billing.data.payments} />
        </>
      )}
    </>
  );
}
