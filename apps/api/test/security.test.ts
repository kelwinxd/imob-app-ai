import { describe, expect, it } from "vitest";
import type { CheckoutDTO, PropertySummaryDTO } from "@imob/shared";
import { ApiClient, newUser, readyStaging } from "./helpers";

// Cada corretor só enxerga os próprios dados: recursos de outra conta respondem 404 (sem revelar que existem).
describe("isolamento entre contas", () => {
  it("o usuário B não lê nem altera nada do usuário A", async () => {
    const a = await newUser("Corretor A");
    const b = await newUser("Corretor B");
    const { property, photo, staging } = await readyStaging(a);
    const { payment } = await a.post<CheckoutDTO>("/api/billing/checkout", { packageId: "avulso" });

    const attempts: [string, string, unknown?][] = [
      ["GET", `/api/properties/${property.id}`],
      ["PATCH", `/api/properties/${property.id}`, { title: "Invadido" }],
      ["DELETE", `/api/properties/${property.id}`],
      ["GET", `/api/photos/${photo.id}/view`],
      ["PATCH", `/api/photos/${photo.id}`, { roomConfirmed: "quarto" }],
      ["GET", `/api/stagings/${staging.id}`],
      ["PATCH", `/api/stagings/${staging.id}`, { name: "Invadido" }],
      ["POST", `/api/stagings/${staging.id}/generate`, { variations: 1 }],
      ["GET", `/api/stagings/${staging.id}/preview`],
      ["GET", `/api/billing/payments/${payment.id}`],
      ["POST", `/api/billing/payments/${payment.id}/simulate`, { status: "approved" }],
    ];
    for (const [method, path, body] of attempts) {
      expect((await b.request(method, path, body)).status, `${method} ${path}`).toBe(404);
    }
    expect(await b.get<PropertySummaryDTO[]>("/api/properties")).toEqual([]);
    expect(await b.balance()).toBe(1);
    expect(await a.balance()).toBe(1);
  });

  it("sem login, as rotas do corretor respondem 401", async () => {
    const anon = new ApiClient();
    for (const path of ["/api/properties", "/api/billing", "/api/profile", "/api/auth/me"]) {
      expect((await anon.request("GET", path)).status, path).toBe(401);
    }
  });

  it("e-mail repetido e senha errada são recusados sem revelar detalhes", async () => {
    const anon = new ApiClient();
    const email = `dup-${Date.now()}@exemplo.test`;
    await anon.post("/api/auth/register", { name: "Dup", email, password: "senha-de-teste-123" });
    expect((await new ApiClient().request("POST", "/api/auth/register", { name: "Dup", email, password: "outra-senha-123" })).status).toBe(409);
    const wrong = await new ApiClient().request<{ error: { message: string } }>("POST", "/api/auth/login", { email, password: "errada-123" });
    const unknown = await new ApiClient().request<{ error: { message: string } }>("POST", "/api/auth/login", { email: `x${email}`, password: "errada-123" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });
});
