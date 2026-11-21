import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentStatus } from "@imob/shared";
import {
  GatewayError, WebhookSignatureError,
  type CheckoutRequest, type CheckoutSession, type GatewayPayment, type PaymentGateway, type PaymentLookup, type WebhookRequest,
} from "./payment-gateway";

const API = "https://api.mercadopago.com";

// Checkout Pro via Orders API: uma "order" com um único id do início ao fim (criação, pagamento, cancelamento,
// estorno). O comprador paga com Pix ou cartão na página do Mercado Pago (checkout_url) e volta para o app.
// Referências: POST /v1/orders, GET /v1/orders/{id}, evento "order" e assinatura x-signature dos webhooks.
export interface MercadoPagoConfig {
  accessToken: string;
  webhookSecret: string;
}

interface MpOrder {
  id: string;
  status: string;
  status_detail: string;
  external_reference: string | null;
  total_amount: string;
}

// "processed" = pago e creditado (com ou sem estorno parcial). "action_required" (autorizado sem captura) e
// "processing" (em análise) ainda não liberam créditos.
const STATUS: Record<string, PaymentStatus> = {
  created: "pending",
  processing: "pending",
  action_required: "pending",
  processed: "approved",
  failed: "rejected",
  canceled: "cancelled",
  refunded: "refunded",
};

const header = (h: WebhookRequest["headers"], name: string) => {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
};

const toCents = (amount: string) => Math.round(Number(amount) * 100);
const toAmount = (cents: number) => (cents / 100).toFixed(2);

export class MercadoPagoGateway implements PaymentGateway {
  readonly provider = "mercadopago" as const;

  constructor(private readonly config: MercadoPagoConfig) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.config.accessToken}`, "Content-Type": "application/json", ...init.headers },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const b = body as { message?: string; errors?: { message?: string }[] } | null;
      const message = b?.errors?.[0]?.message ?? b?.message ?? `HTTP ${res.status}`;
      throw new GatewayError(`Mercado Pago recusou a requisição: ${message}`, body);
    }
    return body as T;
  }

  async createCheckout(r: CheckoutRequest): Promise<CheckoutSession> {
    // O Mercado Pago só faz o retorno automático para endereços públicos em https. O webhook não vai na order:
    // a URL é configurada no painel (Webhooks, evento "Order"), com chave de Teste e de Produção.
    const amount = toAmount(r.amountCents);
    const order = await this.request<MpOrder & { checkout_url: string }>("/v1/orders", {
      method: "POST",
      headers: { "X-Idempotency-Key": r.paymentId },
      body: JSON.stringify({
        type: "online",
        processing_mode: "manual",
        capture_mode: "automatic",
        total_amount: amount,
        external_reference: r.paymentId,
        description: r.description,
        // Sem "payer": quem paga se identifica na página do Mercado Pago. Mandar o e-mail da conta do app
        // misturaria conta real com conta de teste nos testes e não é exigido.
        items: [{ title: r.description, unit_price: amount, quantity: 1 }],
        config: {
          online: {
            success_url: r.returnUrl,
            failure_url: r.returnUrl,
            pending_url: r.returnUrl,
            ...(r.returnUrl.startsWith("https://") ? { auto_return: "all" } : {}),
          },
        },
      }),
    });
    return { checkoutRef: order.id, checkoutUrl: order.checkout_url };
  }

  // Assinatura: x-signature = "ts=<ts>,v1=<hmac>", com HMAC-SHA256 de "id:<data.id>;request-id:<x-request-id>;ts:<ts>;".
  // O data.id alfanumérico entra em minúsculas no texto assinado (ex.: ORD01... → ord01...).
  parseWebhook({ headers, query, body }: WebhookRequest): string | null {
    const type = (query.type ?? (body as { type?: string } | null)?.type) as string | undefined;
    const dataId = (query["data.id"] ?? (body as { data?: { id?: string } } | null)?.data?.id) as string | undefined;
    if (type !== "order" || !dataId) return null;

    const signature = header(headers, "x-signature") ?? "";
    const parts = Object.fromEntries(signature.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
    if (!parts.ts || !parts.v1) throw new WebhookSignatureError("Notificação sem assinatura.");
    const id = /^[a-z0-9]+$/i.test(String(dataId)) ? String(dataId).toLowerCase() : String(dataId);
    const requestId = header(headers, "x-request-id");
    const manifest = `id:${id};${requestId ? `request-id:${requestId};` : ""}ts:${parts.ts};`;
    const expected = createHmac("sha256", this.config.webhookSecret).update(manifest).digest();
    const given = Buffer.from(parts.v1, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new WebhookSignatureError("Assinatura inválida.");
    return String(dataId);
  }

  async getPayment(orderId: string): Promise<GatewayPayment> {
    const order = await this.request<MpOrder>(`/v1/orders/${encodeURIComponent(orderId)}`);
    return {
      providerPaymentId: order.id,
      reference: order.external_reference ?? "",
      status: STATUS[order.status] ?? "pending",
      amountCents: toCents(order.total_amount),
      raw: order,
    };
  }

  // A order existe desde o checkout, então a consulta é direta pelo id guardado no pedido.
  async findPayment({ checkoutRef }: PaymentLookup): Promise<GatewayPayment | null> {
    return checkoutRef ? this.getPayment(checkoutRef) : null;
  }
}
