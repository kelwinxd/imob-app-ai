import type { PaymentStatus } from "@imob/shared";
import type { CheckoutRequest, CheckoutSession, GatewayPayment, PaymentGateway, PaymentLookup } from "./payment-gateway";

interface MockPayment {
  status: PaymentStatus;
  amountCents: number;
}

// Provedor falso para desenvolvimento: o "checkout" é uma página do próprio app com botões Aprovar e Recusar.
// O estado fica em memória; se a API reiniciar, um pagamento simulado em aberto volta a "aguardando" e basta
// aprovar de novo na mesma página. Bloqueado em produção (env.ts).
export class MockGateway implements PaymentGateway {
  readonly provider = "mock" as const;
  private readonly payments = new Map<string, MockPayment>();

  constructor(private readonly publicBaseUrl: string) {}

  async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
    this.payments.set(request.paymentId, { status: "pending", amountCents: request.amountCents });
    return { checkoutRef: null, checkoutUrl: `${this.publicBaseUrl}/pagamento/simulado/${request.paymentId}` };
  }

  /** O que o comprador escolheu na página simulada; faz o papel do provedor processando o pagamento. */
  simulate(reference: string, status: PaymentStatus, amountCents: number): void {
    this.payments.set(reference, { status, amountCents });
  }

  parseWebhook(): string | null {
    return null;
  }

  async getPayment(providerPaymentId: string): Promise<GatewayPayment> {
    const reference = providerPaymentId.replace(/^mock-/, "");
    const p = this.payments.get(reference);
    return { providerPaymentId, reference, status: p?.status ?? "pending", amountCents: p?.amountCents ?? 0, raw: { simulado: true } };
  }

  async findPayment({ reference }: PaymentLookup): Promise<GatewayPayment | null> {
    if (!this.payments.has(reference)) return null;
    return this.getPayment(`mock-${reference}`);
  }
}
