import type { PaymentProvider, PaymentStatus } from "@imob/shared";

// Strategy: o serviço de cobrança só conhece esta interface. Cada provedor (Mercado Pago, simulado, e no futuro Stripe
// ou outro) é uma implementação trocável, escolhida em ./index.ts pela variável PAYMENT_PROVIDER.
//
// Regra de confiança: o provedor é a fonte da verdade. Webhook e retorno do checkout só dizem "olhe este pagamento";
// o status é sempre lido de novo do provedor (getPayment/findPayment) antes de liberar créditos.

export interface CheckoutRequest {
  /** Id do pagamento no nosso banco; volta como `reference` em GatewayPayment. */
  paymentId: string;
  description: string;
  amountCents: number;
  /** E-mail da conta no app. Cada provedor decide se usa (o Mercado Pago não usa). */
  payerEmail: string;
  /** Para onde o provedor devolve o comprador ao terminar (aprovado, recusado ou pendente). */
  returnUrl: string;
  /** Endereço do nosso webhook para este provedor. */
  notificationUrl: string;
}

export interface CheckoutSession {
  /** Id do checkout no provedor (ex.: preferência do Mercado Pago), se houver. */
  checkoutRef: string | null;
  checkoutUrl: string;
}

export interface GatewayPayment {
  providerPaymentId: string;
  /** O nosso id de pagamento, como enviado em CheckoutRequest.paymentId. */
  reference: string;
  status: PaymentStatus;
  amountCents: number;
  raw: unknown;
}

/** O que o nosso pedido sabe para localizar o pagamento no provedor. */
export interface PaymentLookup {
  /** O nosso id de pagamento. */
  reference: string;
  /** Id do checkout no provedor, quando ele devolveu um (a order do Mercado Pago). */
  checkoutRef: string | null;
}

export interface WebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, unknown>;
  body: unknown;
}

export interface PaymentGateway {
  readonly provider: PaymentProvider;
  createCheckout(request: CheckoutRequest): Promise<CheckoutSession>;
  /**
   * Confere a autenticidade da notificação e devolve o id do pagamento no provedor, ou null quando a notificação não é
   * sobre um pagamento. Lança WebhookSignatureError se a assinatura não confere.
   */
  parseWebhook(request: WebhookRequest): string | null;
  getPayment(providerPaymentId: string): Promise<GatewayPayment>;
  /** Situação atual do pagamento de um pedido nosso, ou null se o provedor ainda não tem nada para ele. */
  findPayment(lookup: PaymentLookup): Promise<GatewayPayment | null>;
}

export class WebhookSignatureError extends Error {}

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}
