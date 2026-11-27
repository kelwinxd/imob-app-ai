import { describe, expect, it } from "vitest";
import { CheckoutInputSchema, CREDIT_PACKAGES, findPackage, formatCents } from "./billing";
import { privacyAlerts, shouldIncludeByDefault, type Classification } from "./checks";

describe("pacotes de créditos", () => {
  it("têm ids únicos, créditos e preço positivos", () => {
    expect(new Set(CREDIT_PACKAGES.map((p) => p.id)).size).toBe(CREDIT_PACKAGES.length);
    for (const p of CREDIT_PACKAGES) {
      expect(p.credits).toBeGreaterThan(0);
      expect(Number.isInteger(p.priceCents) && p.priceCents > 0).toBe(true);
    }
  });

  it("pacotes maiores não custam mais por imóvel", () => {
    const sorted = [...CREDIT_PACKAGES].sort((a, b) => a.credits - b.credits);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i].priceCents / sorted[i].credits).toBeLessThanOrEqual(sorted[i - 1].priceCents / sorted[i - 1].credits);
    }
  });

  it("o checkout só aceita pacotes que existem", () => {
    expect(CheckoutInputSchema.safeParse({ packageId: CREDIT_PACKAGES[0].id }).success).toBe(true);
    expect(CheckoutInputSchema.safeParse({ packageId: "nao-existe" }).success).toBe(false);
    expect(findPackage("nao-existe")).toBeUndefined();
  });

  it("formata centavos em reais", () => {
    expect(formatCents(14900).replace(/\s/g, " ")).toBe("R$ 149,00");
    expect(formatCents(3990).replace(/\s/g, " ")).toBe("R$ 39,90");
  });
});

describe("alertas de privacidade das fotos", () => {
  const base: Classification = {
    comodo: "sala", confianca: 0.9, ocupado: false, pessoas: false, documentos_ou_telas: false, objetos_pessoais: false, observacao: "",
  };

  it("foto limpa entra na decoração sem alertas", () => {
    expect(privacyAlerts(base)).toEqual([]);
    expect(shouldIncludeByDefault(base)).toBe(true);
  });

  it.each([
    ["ocupado", { ocupado: true }],
    ["pessoas", { pessoas: true }],
    ["documentos", { documentos_ou_telas: true }],
  ] as const)("foto com %s fica de fora por padrão", (_label, patch) => {
    expect(shouldIncludeByDefault({ ...base, ...patch })).toBe(false);
    expect(privacyAlerts({ ...base, ...patch })).toHaveLength(1);
  });

  it("objetos pessoais só alertam, não tiram a foto", () => {
    expect(shouldIncludeByDefault({ ...base, objetos_pessoais: true })).toBe(true);
    expect(privacyAlerts({ ...base, objetos_pessoais: true })).toHaveLength(1);
  });

  it("baixa confiança pede para confirmar o cômodo", () => {
    expect(privacyAlerts({ ...base, confianca: 0.4 })).toEqual(["Confirme o cômodo"]);
  });
});
