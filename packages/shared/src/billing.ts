import { z } from "zod";

// 1 crédito libera um imóvel inteiro: é debitado na primeira geração e, depois disso, decorações e novas gerações
// daquele imóvel não consomem mais créditos.
export const CREDITS_PER_PROPERTY = 1;

export interface CreditPackage {
  id: string;
  label: string;
  credits: number;
  /** Preço em centavos de real. */
  priceCents: number;
  description: string;
}

// Preços provisórios (hipóteses do planejamento): confirmar nas entrevistas antes do piloto.
export const CREDIT_PACKAGES: readonly CreditPackage[] = [
  { id: "avulso", label: "Avulso", credits: 1, priceCents: 3900, description: "Para experimentar com um imóvel" },
  { id: "pacote5", label: "Corretor", credits: 5, priceCents: 14900, description: "5 imóveis, para usar quando quiser" },
  { id: "pacote25", label: "Imobiliária", credits: 25, priceCents: 59900, description: "25 imóveis, para a equipe" },
];

export const findPackage = (id: string) => CREDIT_PACKAGES.find((p) => p.id === id);

export const PAYMENT_PROVIDERS = ["mock", "mercadopago"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const PAYMENT_STATUSES = ["pending", "approved", "rejected", "cancelled", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: "Aguardando pagamento",
  approved: "Aprovado",
  rejected: "Recusado",
  cancelled: "Cancelado",
  refunded: "Estornado",
};

export const CheckoutInputSchema = z.object({ packageId: z.string().refine((id) => Boolean(findPackage(id)), "Pacote inválido") });
export type CheckoutInput = z.infer<typeof CheckoutInputSchema>;

export const MockPaymentInputSchema = z.object({ status: z.enum(["approved", "rejected"]) });
export type MockPaymentInput = z.infer<typeof MockPaymentInputSchema>;

export interface PaymentDTO {
  id: string;
  provider: PaymentProvider;
  packageId: string;
  packageLabel: string;
  credits: number;
  amountCents: number;
  status: PaymentStatus;
  createdAt: string;
  approvedAt: string | null;
}

export interface CheckoutDTO {
  payment: PaymentDTO;
  /** Página do provedor (ou a página simulada) para onde o navegador deve ir. */
  checkoutUrl: string;
}

export interface BillingDTO {
  balance: number;
  provider: PaymentProvider;
  packages: readonly CreditPackage[];
  payments: PaymentDTO[];
}

export const formatCents = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
