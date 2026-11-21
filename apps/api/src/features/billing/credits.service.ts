import { eq, sql } from "drizzle-orm";
import { CREDITS_PER_PROPERTY } from "@imob/shared";
import { db, type Tx } from "../../db/client";
import { creditLedger, properties, users } from "../../db/schema";
import { env } from "../../env";
import { notFound, paymentRequired } from "../../shared/http";
import { appendEvent } from "../audit/audit.service";

// Livro-caixa de créditos. O saldo nunca é guardado: é sempre a soma dos lançamentos.

export async function getBalance(userId: string, tx: Tx | typeof db = db): Promise<number> {
  const [row] = await tx
    .select({ total: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
    .from(creditLedger)
    .where(eq(creditLedger.userId, userId));
  return row?.total ?? 0;
}

export async function grantSignupBonus(userId: string): Promise<void> {
  if (env.SIGNUP_BONUS_CREDITS > 0) {
    await db.insert(creditLedger).values({ userId, delta: env.SIGNUP_BONUS_CREDITS, reason: "bonus_cadastro" });
  }
}

/**
 * Garante que o imóvel já consumiu o seu crédito, debitando agora se for a primeira geração.
 * Chamado antes de enfileirar qualquer geração, para nenhuma chamada à IA acontecer sem crédito pago.
 */
export async function ensurePropertyUnlocked(userId: string, propertyId: string): Promise<void> {
  const debited = await db.transaction(async (tx) => {
    // O lock no usuário serializa débitos simultâneos (duas abas gerando imóveis diferentes com 1 crédito).
    await tx.execute(sql`select ${users.id} from ${users} where ${users.id} = ${userId} for update`);
    const [property] = await tx
      .select({ unlockedAt: properties.unlockedAt })
      .from(properties)
      .where(eq(properties.id, propertyId))
      .for("update");
    if (!property) throw notFound("Imóvel não encontrado.");
    if (property.unlockedAt) return null;

    const balance = await getBalance(userId, tx);
    if (balance < CREDITS_PER_PROPERTY) {
      throw paymentRequired("Você não tem créditos. Compre um pacote para decorar este imóvel.");
    }
    const [entry] = await tx
      .insert(creditLedger)
      .values({ userId, delta: -CREDITS_PER_PROPERTY, reason: "liberar_imovel", propertyId })
      .returning({ id: creditLedger.id });
    await tx.update(properties).set({ unlockedAt: new Date() }).where(eq(properties.id, propertyId));
    return { entryId: entry.id, balanceAfter: balance - CREDITS_PER_PROPERTY };
  });
  if (debited) {
    await appendEvent(propertyId, "liberar_imovel", { creditos: CREDITS_PER_PROPERTY, lancamento: debited.entryId, saldo_depois: debited.balanceAfter });
  }
}
