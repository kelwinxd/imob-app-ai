import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentStatus } from "@imob/shared";
import {
  GatewayError, WebhookSignatureError,
  type CheckoutRequest, type CheckoutSession, type GatewayPayment, type PaymentGateway, type WebhookRequest,
} from "./payment-gateway";

const API = "https://api.mercadopago.com";

// Checkout Pro: o comprador paga com Pix ou cartão numa página do Mercado Pago e volta para o app.
// Referências: /checkout/preferences, /v1/payments/{id}, /v1/payments/search e a assinatura x-signature dos webhooks.
export interface MercadoPagoConfig {
  accessToken: string;
  webhookSecret: string;
}

interface MpPayment {
  id: number | string;
  status: string;
  external_reference: string | null;
  transaction_amount: number;
}

// "authorized" (cartão reservado e não capturado) e "in_mediation" (disputa aberta) ainda não liberam créditos.
const STATUS: Record<string, PaymentStatus> = {
  approved: "approved",
  pending: "pending",
  in_process: "pending",
  authorized: "pending",
  in_mediation: "pending",
  rejected: "rejected",
  cancelled: "cancelled",
  refunded: "refunded",
  charged_back: "refunded",
};

const header = (h: WebhookRequest["headers"], name: string) => {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
};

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
      const message = (body as { message?: string } | null)?.message ?? `HTTP ${res.status}`;
      throw new GatewayError(`Mercado Pago recusou a requisição: ${message}`, body);
    }
    return body as T;
  }

  async createCheckout(r: CheckoutRequest): Promise<CheckoutSession> {
    // O Mercado Pago só aceita retorno automático e notificação para endereços públicos em https.
    const isPublic = (url: string) => url.startsWith("https://");
    const pref = await this.request<{ id: string; init_point: string }>("/checkout/preferences", {
      method: "POST",
      headers: { "X-Idempotency-Key": r.paymentId },
      body: JSON.stringify({
        items: [{ id: r.paymentId, title: r.description, quantity: 1, unit_price: r.amountCents / 100, currency_id: "BRL" }],
        payer: { email: r.payerEmail },
        external_reference: r.paymentId,
        back_urls: { success: r.returnUrl, failure: r.returnUrl, pending: r.returnUrl },
        ...(isPublic(r.returnUrl) ? { auto_return: "approved" } : {}),
        ...(isPublic(r.notificationUrl) ? { notification_url: r.notificationUrl } : {}),
        statement_descriptor: "STAGING RECIBO",
      }),
    });
    return { checkoutRef: pref.id, checkoutUrl: pref.init_point };
  }

  // Assinatura: x-signature = "ts=<ts>,v1=<hmac>", com HMAC-SHA256 do texto "id:<data.id>;request-id:<x-request-id>;ts:<ts>;".
  parseWebhook({ headers, query, body }: WebhookRequest): string | null {
    const type = (query.type ?? (body as { type?: string } | null)?.type) as string | undefined;
    const dataId = (query["data.id"] ?? (body as { data?: { id?: string } } | null)?.data?.id) as string | undefined;
    if (type !== "payment" || !dataId) return null;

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

  private toGatewayPayment(p: MpPayment): GatewayPayment {
    return {
      providerPaymentId: String(p.id),
      reference: p.external_reference ?? "",
      status: STATUS[p.status] ?? "pending",
      amountCents: Math.round(p.transaction_amount * 100),
      raw: p,
    };
  }

  async getPayment(providerPaymentId: string): Promise<GatewayPayment> {
    return this.toGatewayPayment(await this.request<MpPayment>(`/v1/payments/${encodeURIComponent(providerPaymentId)}`));
  }

  async findByReference(reference: string): Promise<GatewayPayment | null> {
    const params = new URLSearchParams({ external_reference: reference, sort: "date_created", criteria: "desc" });
    const { results } = await this.request<{ results: MpPayment[] }>(`/v1/payments/search?${params}`);
    const best = results.find((p) => p.status === "approved") ?? results[0];
    return best ? this.toGatewayPayment(best) : null;
  }
}
