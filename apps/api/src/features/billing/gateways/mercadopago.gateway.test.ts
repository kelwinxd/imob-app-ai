import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MercadoPagoGateway } from "./mercadopago.gateway";
import { WebhookSignatureError } from "./payment-gateway";

const SECRET = "segredo-de-teste";
const gateway = new MercadoPagoGateway({ accessToken: "APP_USR-teste", webhookSecret: SECRET });
const ORDER_ID = "ORD01JQ4S4KY8HWQ6NA5PXB65B3D3";
const TS = "1742505638683";
const REQUEST_ID = "2066ca19-c6f1-498a-be75-1923005edd06";

const sign = (manifest: string) => createHmac("sha256", SECRET).update(manifest).digest("hex");
const webhook = (signature: string, query: Record<string, unknown> = { type: "order", "data.id": ORDER_ID }, requestId: string | null = REQUEST_ID) => ({
  headers: { "x-signature": signature, ...(requestId ? { "x-request-id": requestId } : {}) },
  query,
  body: {},
});

// Formato da documentação: HMAC-SHA256 de "id:<data.id em minúsculas>;request-id:<x-request-id>;ts:<ts>;".
describe("webhook do Mercado Pago (assinatura)", () => {
  it("aceita assinatura válida e devolve o id da order como veio", () => {
    const v1 = sign(`id:${ORDER_ID.toLowerCase()};request-id:${REQUEST_ID};ts:${TS};`);
    expect(gateway.parseWebhook(webhook(`ts=${TS},v1=${v1}`))).toBe(ORDER_ID);
  });

  it("sem x-request-id, o par sai do texto assinado", () => {
    const v1 = sign(`id:${ORDER_ID.toLowerCase()};ts:${TS};`);
    expect(gateway.parseWebhook(webhook(`ts=${TS},v1=${v1}`, undefined, null))).toBe(ORDER_ID);
  });

  it.each([
    ["assinatura de outro segredo", `ts=${TS},v1=${createHmac("sha256", "outro").update("x").digest("hex")}`],
    ["id em maiúsculas no texto assinado", `ts=${TS},v1=${sign(`id:${ORDER_ID};request-id:${REQUEST_ID};ts:${TS};`)}`],
    ["outro timestamp", `ts=1,v1=${sign(`id:${ORDER_ID.toLowerCase()};request-id:${REQUEST_ID};ts:${TS};`)}`],
    ["hex curto", `ts=${TS},v1=abc`],
    ["sem v1", `ts=${TS}`],
    ["cabeçalho vazio", ""],
  ])("recusa %s", (_label, signature) => {
    expect(() => gateway.parseWebhook(webhook(signature))).toThrow(WebhookSignatureError);
  });

  it("ignora eventos que não são de order (ex.: pagamentos da API antiga)", () => {
    expect(gateway.parseWebhook(webhook("", { type: "payment", "data.id": "123" }))).toBeNull();
    expect(gateway.parseWebhook(webhook("", {}))).toBeNull();
  });
});

describe("Orders API", () => {
  afterEach(() => vi.unstubAllGlobals());

  const respond = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it("cria a order com valor em reais, referência e retorno, sem dados do comprador", async () => {
    const fetchMock = respond({ id: "ORDTST1", checkout_url: "https://www.mercadopago.com.br/checkout/v1/redirect?order_id=ORDTST1" }, 201);
    vi.stubGlobal("fetch", fetchMock);
    const session = await gateway.createCheckout({
      paymentId: "pedido-1", description: "Corretor: 5 imóveis", amountCents: 14900, payerEmail: "real@exemplo.com",
      returnUrl: "https://app.exemplo.com/creditos?pagamento=pedido-1", notificationUrl: "https://app.exemplo.com/api/billing/webhook/mercadopago",
    });
    expect(session).toEqual({ checkoutRef: "ORDTST1", checkoutUrl: "https://www.mercadopago.com.br/checkout/v1/redirect?order_id=ORDTST1" });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(url).toBe("https://api.mercadopago.com/v1/orders");
    expect((init.headers as Record<string, string>)["X-Idempotency-Key"]).toBe("pedido-1");
    expect(body).toMatchObject({ type: "online", processing_mode: "manual", total_amount: "149.00", external_reference: "pedido-1" });
    expect(body.items).toEqual([{ title: "Corretor: 5 imóveis", unit_price: "149.00", quantity: 1 }]);
    expect(body.config.online.auto_return).toBe("all");
    expect(body).not.toHaveProperty("payer");
  });

  it("sem https não pede retorno automático (o Mercado Pago recusaria)", async () => {
    const fetchMock = respond({ id: "ORDTST2", checkout_url: "https://x" }, 201);
    vi.stubGlobal("fetch", fetchMock);
    await gateway.createCheckout({
      paymentId: "p", description: "d", amountCents: 3900, payerEmail: "", returnUrl: "http://localhost:5300/creditos", notificationUrl: "",
    });
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.config.online).not.toHaveProperty("auto_return");
  });

  it.each([
    ["created", "pending"],
    ["processing", "pending"],
    ["action_required", "pending"],
    ["processed", "approved"],
    ["failed", "rejected"],
    ["canceled", "cancelled"],
    ["refunded", "refunded"],
    ["status-novo-desconhecido", "pending"],
  ])("order %s vira %s", async (mpStatus, expected) => {
    vi.stubGlobal("fetch", respond({ id: "ORDTST1", status: mpStatus, status_detail: "x", external_reference: "pedido-1", total_amount: "149.00" }));
    expect(await gateway.getPayment("ORDTST1")).toMatchObject({ status: expected, reference: "pedido-1", amountCents: 14900, providerPaymentId: "ORDTST1" });
  });

  it("findPayment consulta pela order guardada no pedido", async () => {
    const fetchMock = respond({ id: "ORDTST9", status: "processed", status_detail: "accredited", external_reference: "p", total_amount: "39.00" });
    vi.stubGlobal("fetch", fetchMock);
    expect(await gateway.findPayment({ reference: "p", checkoutRef: null })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await gateway.findPayment({ reference: "p", checkoutRef: "ORDTST9" })).toMatchObject({ status: "approved" });
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("https://api.mercadopago.com/v1/orders/ORDTST9");
  });

  it("erro da API vira mensagem legível", async () => {
    vi.stubGlobal("fetch", respond({ errors: [{ message: "invalid total_amount" }] }, 400));
    await expect(gateway.getPayment("x")).rejects.toThrow("Mercado Pago recusou a requisição: invalid total_amount");
  });
});
