import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MockPaymentInput } from "@imob/shared";
import { errorText } from "../../../shared/api/http";
import { billingApi } from "../api/billing.api";

export const billingKey = ["billing"] as const;

export function useBilling(enabled = true) {
  return useQuery({ queryKey: billingKey, queryFn: billingApi.get, enabled });
}

/** Saldo para o topo do app; atualiza sozinho quando a cobrança muda. */
export function useCreditBalance(enabled: boolean) {
  return useBilling(enabled).data?.balance;
}

export function useCheckout() {
  const mutation = useMutation({
    mutationFn: (packageId: string) => billingApi.checkout({ packageId }),
    // O pagamento acontece na página do provedor; ele devolve o comprador em /creditos?pagamento=<id>.
    onSuccess: ({ checkoutUrl }) => window.location.assign(checkoutUrl),
  });
  return {
    buy: (packageId: string) => mutation.mutate(packageId),
    // Continua "carregando" depois do sucesso, enquanto o navegador troca de página.
    buyingId: mutation.isPending || mutation.isSuccess ? mutation.variables : undefined,
    error: mutation.error ? errorText(mutation.error) : null,
  };
}

const RETURN_POLL_MS = 2500;
const RETURN_POLL_LIMIT_MS = 2 * 60_000;

/**
 * Volta do checkout: pergunta ao servidor (que consulta o provedor) até o pagamento sair de "aguardando".
 * Pix pode levar alguns segundos; depois do limite, o webhook ainda credita sozinho.
 */
export function usePaymentReturn(paymentId: string | null) {
  const qc = useQueryClient();
  const startedAt = useRef(Date.now());
  const query = useQuery({
    queryKey: ["billing", "return", paymentId],
    queryFn: () => billingApi.sync(paymentId!),
    enabled: Boolean(paymentId),
    refetchInterval: (q) =>
      q.state.data?.payment.status === "pending" && Date.now() - startedAt.current < RETURN_POLL_LIMIT_MS ? RETURN_POLL_MS : false,
  });
  const status = query.data?.payment.status;
  useEffect(() => {
    if (status && status !== "pending") void qc.invalidateQueries({ queryKey: billingKey, exact: true });
  }, [status, qc]);
  return {
    payment: query.data?.payment ?? null,
    loading: query.isPending && Boolean(paymentId),
    error: query.error ? errorText(query.error) : null,
  };
}

export function useMockPayment(paymentId: string) {
  const qc = useQueryClient();
  const payment = useQuery({ queryKey: ["billing", "payment", paymentId], queryFn: () => billingApi.payment(paymentId) });
  const mutation = useMutation({
    mutationFn: (input: MockPaymentInput) => billingApi.simulate(paymentId, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: billingKey }),
  });
  return {
    payment,
    pay: (status: MockPaymentInput["status"]) => mutation.mutate({ status }),
    paying: mutation.isPending ? mutation.variables?.status : undefined,
    done: mutation.isSuccess,
    error: mutation.error ? errorText(mutation.error) : null,
  };
}
