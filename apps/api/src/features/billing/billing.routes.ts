import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { CheckoutInputSchema, MockPaymentInputSchema, PAYMENT_PROVIDERS, type PaymentProvider } from "@imob/shared";
import { notFound, parseId, parseInput } from "../../shared/http";
import { currentUser } from "../auth/auth.middleware";
import { createCheckout, getBilling, getPayment, handleWebhook, simulateMockPayment, syncPayment } from "./billing.service";

export const billingRouter = Router();

billingRouter.get("/", async (req, res) => {
  res.json(await getBilling(currentUser(req).id));
});

billingRouter.post("/checkout", async (req, res) => {
  res.status(201).json(await createCheckout(currentUser(req), parseInput(CheckoutInputSchema, req.body)));
});

billingRouter.get("/payments/:id", async (req, res) => {
  res.json(await getPayment(currentUser(req).id, parseId(req.params.id)));
});

billingRouter.post("/payments/:id/sync", async (req, res) => {
  res.json(await syncPayment(currentUser(req).id, parseId(req.params.id)));
});

billingRouter.post("/payments/:id/simulate", async (req, res) => {
  res.json(await simulateMockPayment(currentUser(req).id, parseId(req.params.id), parseInput(MockPaymentInputSchema, req.body)));
});

// Sem login: quem chama é o provedor. A autenticidade é conferida pela estratégia (assinatura) e o status é sempre
// relido do provedor. Erro de processamento responde 500 para o provedor tentar de novo.
export const billingWebhookRouter = Router();

billingWebhookRouter.post(
  "/:provider",
  rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false }),
  async (req, res) => {
    const provider = req.params.provider as PaymentProvider;
    if (!PAYMENT_PROVIDERS.includes(provider)) throw notFound();
    await handleWebhook(provider, { headers: req.headers, query: req.query, body: req.body });
    res.status(200).json({ ok: true });
  },
);
