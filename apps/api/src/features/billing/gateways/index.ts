import type { PaymentProvider } from "@imob/shared";
import { env } from "../../../env";
import { MercadoPagoGateway } from "./mercadopago.gateway";
import { MockGateway } from "./mock.gateway";
import type { PaymentGateway } from "./payment-gateway";

// Registro das estratégias. Para um provedor novo: implementar PaymentGateway, adicionar o id em PAYMENT_PROVIDERS
// (packages/shared/src/billing.ts) e uma linha aqui. Nada no serviço ou nas rotas muda.
const factories: Record<PaymentProvider, () => PaymentGateway | null> = {
  mock: () => (env.isProduction ? null : new MockGateway(env.PUBLIC_BASE_URL)),
  mercadopago: () =>
    env.MP_ACCESS_TOKEN && env.MP_WEBHOOK_SECRET
      ? new MercadoPagoGateway({ accessToken: env.MP_ACCESS_TOKEN, webhookSecret: env.MP_WEBHOOK_SECRET })
      : null,
};

const instances = new Map<PaymentProvider, PaymentGateway | null>();

/** Estratégia de um provedor, ou null se ele não estiver configurado neste ambiente. */
export function findGateway(provider: PaymentProvider): PaymentGateway | null {
  if (!instances.has(provider)) instances.set(provider, factories[provider]());
  return instances.get(provider)!;
}

/** Estratégia usada nas compras novas (PAYMENT_PROVIDER). */
export function activeGateway(): PaymentGateway {
  const gateway = findGateway(env.PAYMENT_PROVIDER);
  if (!gateway) throw new Error(`Provedor de pagamento "${env.PAYMENT_PROVIDER}" não está configurado.`);
  return gateway;
}

export { MockGateway };
export * from "./payment-gateway";
