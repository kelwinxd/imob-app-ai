import { describe, expect, it } from "vitest";
import type { BillingDTO, CheckoutDTO, PaymentDTO } from "@imob/shared";
import { applyGatewayPayment } from "../src/features/billing/billing.service";
import { newUser, type ApiClient } from "./helpers";

type Sync = { payment: PaymentDTO; balance: number };

async function buy(user: ApiClient, packageId = "pacote5") {
  return user.post<CheckoutDTO>("/api/billing/checkout", { packageId });
}

// Provedor simulado (PAYMENT_PROVIDER=mock): o mesmo caminho do Mercado Pago, sem rede.
describe("compra de créditos", () => {
  it("checkout cria pedido pendente e aponta para a página de pagamento simulado", async () => {
    const user = await newUser();
    const { payment, checkoutUrl } = await buy(user);
    expect(payment).toMatchObject({ status: "pending", credits: 5, amountCents: 14900, provider: "mock" });
    expect(checkoutUrl).toMatch(new RegExp(`/pagamento/simulado/${payment.id}$`));
    expect(await user.balance()).toBe(1);
  });

  it("pagamento aprovado credita uma vez só, mesmo consultado várias vezes", async () => {
    const user = await newUser();
    const { payment } = await buy(user);
    const approved = await user.post<Sync>(`/api/billing/payments/${payment.id}/simulate`, { status: "approved" });
    expect(approved.payment.status).toBe("approved");
    expect(approved.balance).toBe(6);

    await user.post(`/api/billing/payments/${payment.id}/sync`);
    await user.post(`/api/billing/payments/${payment.id}/sync`);
    expect(await user.balance()).toBe(6);

    const again = await user.request("POST", `/api/billing/payments/${payment.id}/simulate`, { status: "approved" });
    expect(again.status).toBe(409);
  });

  it("pagamento recusado não mexe no saldo", async () => {
    const user = await newUser();
    const { payment } = await buy(user, "avulso");
    const rejected = await user.post<Sync>(`/api/billing/payments/${payment.id}/simulate`, { status: "rejected" });
    expect(rejected.payment.status).toBe("rejected");
    expect(rejected.balance).toBe(1);
  });

  it("histórico lista as compras, mais recentes primeiro", async () => {
    const user = await newUser();
    const first = await buy(user, "avulso");
    const second = await buy(user, "pacote25");
    const billing = await user.get<BillingDTO>("/api/billing");
    expect(billing.payments.map((p) => p.id)).toEqual([second.payment.id, first.payment.id]);
    expect(billing.provider).toBe("mock");
  });

  it("pacote inválido é recusado", async () => {
    const user = await newUser();
    expect((await user.request("POST", "/api/billing/checkout", { packageId: "gratis" })).status).toBe(400);
  });
});

// Aplicação do que o provedor informa: idempotente e sem regressão de status.
describe("aviso do provedor", () => {
  async function approvedPayment() {
    const user = await newUser();
    const { payment } = await buy(user);
    const gp = { providerPaymentId: `mock-${payment.id}`, reference: payment.id, amountCents: 14900, raw: {} };
    await applyGatewayPayment("mock", { ...gp, status: "approved" });
    return { user, payment, gp };
  }

  it("aviso aprovado repetido não credita em dobro", async () => {
    const { user, gp } = await approvedPayment();
    await applyGatewayPayment("mock", { ...gp, status: "approved" });
    await applyGatewayPayment("mock", { ...gp, status: "approved" });
    expect(await user.balance()).toBe(6);
  });

  it("aviso atrasado de pendente ou recusado não desfaz um aprovado", async () => {
    const { user, payment, gp } = await approvedPayment();
    await applyGatewayPayment("mock", { ...gp, status: "pending" });
    await applyGatewayPayment("mock", { ...gp, status: "rejected" });
    expect(await user.balance()).toBe(6);
    expect((await user.get<PaymentDTO>(`/api/billing/payments/${payment.id}`)).status).toBe("approved");
  });

  it("estorno remove os créditos uma vez e é final", async () => {
    const { user, payment, gp } = await approvedPayment();
    await applyGatewayPayment("mock", { ...gp, status: "refunded" });
    await applyGatewayPayment("mock", { ...gp, status: "refunded" });
    await applyGatewayPayment("mock", { ...gp, status: "approved" });
    expect(await user.balance()).toBe(1);
    expect((await user.get<PaymentDTO>(`/api/billing/payments/${payment.id}`)).status).toBe("refunded");
  });

  it("valor diferente do pedido não libera créditos", async () => {
    const user = await newUser();
    const { payment } = await buy(user);
    await applyGatewayPayment("mock", { providerPaymentId: `mock-${payment.id}`, reference: payment.id, amountCents: 100, status: "approved", raw: {} });
    expect(await user.balance()).toBe(1);
    expect((await user.get<PaymentDTO>(`/api/billing/payments/${payment.id}`)).status).toBe("pending");
  });

  it("aviso de outro provedor ou de referência desconhecida é ignorado", async () => {
    const user = await newUser();
    const { payment } = await buy(user);
    await applyGatewayPayment("mercadopago", { providerPaymentId: "x", reference: payment.id, amountCents: 14900, status: "approved", raw: {} });
    await applyGatewayPayment("mock", { providerPaymentId: "y", reference: "00000000-0000-0000-0000-000000000000", amountCents: 14900, status: "approved", raw: {} });
    expect(await user.balance()).toBe(1);
  });
});

describe("webhook", () => {
  it("provedor desconhecido ou não configurado responde 404, sem login", async () => {
    const anon = await newUser();
    await anon.post("/api/auth/logout");
    expect((await anon.request("POST", "/api/billing/webhook/xyz", {})).status).toBe(404);
    expect((await anon.request("POST", "/api/billing/webhook/mercadopago", {})).status).toBe(404);
  });

  it("provedor simulado aceita e ignora notificações (não tem webhook)", async () => {
    const anon = await newUser();
    expect((await anon.request("POST", "/api/billing/webhook/mock", { qualquer: "coisa" })).status).toBe(200);
  });
});
