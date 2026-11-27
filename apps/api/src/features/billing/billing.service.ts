import { and, desc, eq } from "drizzle-orm";
import {
  CREDIT_PACKAGES, findPackage,
  type BillingDTO, type CheckoutDTO, type CheckoutInput, type MockPaymentInput, type PaymentDTO, type PaymentProvider,
} from "@imob/shared";
import { db } from "../../db/client";
import { creditLedger, payments, type PaymentRow, type UserRow } from "../../db/schema";
import { env } from "../../env";
import { AppError, badRequest, conflict, notFound, unauthorized } from "../../shared/http";
import { getBalance } from "./credits.service";
import {
  activeGateway, findGateway, GatewayError, MockGateway, WebhookSignatureError,
  type GatewayPayment, type WebhookRequest,
} from "./gateways";

export const toPaymentDTO = (p: PaymentRow): PaymentDTO => ({
  id: p.id,
  provider: p.provider,
  packageId: p.packageId,
  packageLabel: findPackage(p.packageId)?.label ?? p.packageId,
  credits: p.credits,
  amountCents: p.amountCents,
  status: p.status,
  createdAt: p.createdAt.toISOString(),
  approvedAt: p.approvedAt?.toISOString() ?? null,
});

async function getOwnedPayment(userId: string, paymentId: string): Promise<PaymentRow> {
  const [row] = await db.select().from(payments).where(and(eq(payments.id, paymentId), eq(payments.userId, userId)));
  if (!row) throw notFound("Pagamento não encontrado.");
  return row;
}

export async function getBilling(userId: string): Promise<BillingDTO> {
  const [balance, rows] = await Promise.all([
    getBalance(userId),
    db.select().from(payments).where(eq(payments.userId, userId)).orderBy(desc(payments.createdAt)).limit(30),
  ]);
  return { balance, provider: env.PAYMENT_PROVIDER, packages: CREDIT_PACKAGES, payments: rows.map(toPaymentDTO) };
}

export async function createCheckout(user: UserRow, input: CheckoutInput): Promise<CheckoutDTO> {
  const pkg = findPackage(input.packageId);
  if (!pkg) throw badRequest("Pacote inválido.");
  const gateway = activeGateway();
  // O valor e a quantidade de créditos ficam gravados no pedido: mudar a tabela de preços não afeta compras em aberto.
  const [payment] = await db
    .insert(payments)
    .values({ userId: user.id, provider: gateway.provider, packageId: pkg.id, credits: pkg.credits, amountCents: pkg.priceCents })
    .returning();

  try {
    const session = await gateway.createCheckout({
      paymentId: payment.id,
      description: `${pkg.label}: ${pkg.credits} ${pkg.credits === 1 ? "imóvel" : "imóveis"} · Staging com recibo`,
      amountCents: pkg.priceCents,
      payerEmail: user.email,
      returnUrl: `${env.PUBLIC_BASE_URL}/creditos?pagamento=${payment.id}`,
      notificationUrl: `${env.PUBLIC_BASE_URL}/api/billing/webhook/${gateway.provider}`,
    });
    const [updated] = await db.update(payments).set({ checkoutRef: session.checkoutRef }).where(eq(payments.id, payment.id)).returning();
    return { payment: toPaymentDTO(updated), checkoutUrl: session.checkoutUrl };
  } catch (err) {
    console.error(`[cobrança] checkout ${payment.id}`, err);
    await db
      .update(payments)
      .set({ status: "cancelled", raw: { erro: err instanceof Error ? err.message : String(err) }, updatedAt: new Date() })
      .where(eq(payments.id, payment.id));
    throw new AppError(502, "CHECKOUT_FAILED", "Não foi possível abrir o pagamento agora. Tente de novo em instantes.");
  }
}

/**
 * Aplica o que o provedor diz sobre um pagamento. Idempotente: webhooks repetidos, fora de ordem ou somados à consulta
 * do retorno do checkout dão o mesmo resultado. Créditos só entram uma vez (índice único em credit_ledger).
 */
export async function applyGatewayPayment(provider: PaymentProvider, gp: GatewayPayment): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, gp.reference), eq(payments.provider, provider)))
      .for("update");
    if (!row) {
      console.warn(`[cobrança] pagamento ${provider}/${gp.providerPaymentId} com referência desconhecida "${gp.reference}"`);
      return;
    }
    // Estorno é final; e um aprovado não volta para pendente/recusado (outra tentativa da mesma compra pode ter falhado).
    if (row.status === "refunded") return;
    if (row.status === "approved" && gp.status !== "refunded") return;
    if (gp.status === "approved" && gp.amountCents !== row.amountCents) {
      console.error(`[cobrança] valor divergente no pagamento ${row.id}: esperado ${row.amountCents}, recebido ${gp.amountCents}`);
      await tx.update(payments).set({ raw: gp.raw, updatedAt: new Date() }).where(eq(payments.id, row.id));
      return;
    }
    if (gp.status === row.status && gp.providerPaymentId === row.providerPaymentId) return;

    const now = new Date();
    await tx
      .update(payments)
      .set({
        status: gp.status,
        providerPaymentId: gp.providerPaymentId,
        raw: gp.raw,
        updatedAt: now,
        ...(gp.status === "approved" ? { approvedAt: now } : {}),
      })
      .where(eq(payments.id, row.id));

    if (gp.status === "approved") {
      await tx.insert(creditLedger).values({ userId: row.userId, delta: row.credits, reason: "compra", paymentId: row.id }).onConflictDoNothing();
    } else if (gp.status === "refunded" && row.status === "approved") {
      await tx.insert(creditLedger).values({ userId: row.userId, delta: -row.credits, reason: "estorno", paymentId: row.id }).onConflictDoNothing();
    }
  });
}

/** Chamado pela tela de retorno do checkout: consulta o provedor sem depender do webhook (que não chega em localhost). */
export async function syncPayment(userId: string, paymentId: string): Promise<{ payment: PaymentDTO; balance: number }> {
  const row = await getOwnedPayment(userId, paymentId);
  if (row.status === "pending") {
    const gateway = findGateway(row.provider);
    if (gateway) {
      try {
        const gp = await gateway.findPayment({ reference: row.id, checkoutRef: row.checkoutRef });
        if (gp) await applyGatewayPayment(row.provider, gp);
      } catch (err) {
        // Falha temporária do provedor: o pedido continua pendente e o webhook ou a próxima consulta resolvem.
        if (!(err instanceof GatewayError)) throw err;
        console.error(`[cobrança] consulta ${row.id}`, err);
      }
    }
  }
  return { payment: toPaymentDTO(await getOwnedPayment(userId, paymentId)), balance: await getBalance(userId) };
}

export async function handleWebhook(provider: PaymentProvider, request: WebhookRequest): Promise<void> {
  const gateway = findGateway(provider);
  if (!gateway) throw notFound("Provedor de pagamento não configurado.");
  let providerPaymentId: string | null;
  try {
    providerPaymentId = gateway.parseWebhook(request);
  } catch (err) {
    if (err instanceof WebhookSignatureError) throw unauthorized(err.message);
    throw err;
  }
  if (!providerPaymentId) return;
  await applyGatewayPayment(provider, await gateway.getPayment(providerPaymentId));
}

/** Página de pagamento simulado: o comprador escolhe o resultado e o fluxo segue igual ao de um provedor real. */
export async function simulateMockPayment(userId: string, paymentId: string, input: MockPaymentInput) {
  const row = await getOwnedPayment(userId, paymentId);
  const gateway = findGateway("mock");
  if (row.provider !== "mock" || !(gateway instanceof MockGateway)) throw notFound("Pagamento não encontrado.");
  if (row.status !== "pending") throw conflict("Este pagamento já foi concluído.");
  gateway.simulate(row.id, input.status, row.amountCents);
  return syncPayment(userId, paymentId);
}

export async function getPayment(userId: string, paymentId: string): Promise<PaymentDTO> {
  return toPaymentDTO(await getOwnedPayment(userId, paymentId));
}
