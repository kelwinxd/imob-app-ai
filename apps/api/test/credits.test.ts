import { describe, expect, it } from "vitest";
import type { StagingDetailDTO } from "@imob/shared";
import { getStaging, newUser, readyStaging, waitStagingIdle } from "./helpers";

// Regra de cobrança: 1 crédito libera o imóvel na primeira geração; nada chega à IA sem crédito.
describe("créditos por imóvel", () => {
  it("conta nova começa com o bônus de cadastro", async () => {
    const user = await newUser();
    expect(await user.balance()).toBe(1);
  });

  it("a primeira geração debita 1 crédito e libera o imóvel; gerar de novo não cobra", async () => {
    const user = await newUser();
    const { staging, photo } = await readyStaging(user);
    expect(staging.propertyUnlocked).toBe(false);

    await user.post(`/api/stagings/${staging.id}/generate`, { variations: 1 });
    const done = await waitStagingIdle(user, staging.id);
    expect(done.status).toBe("choosing");
    expect(done.propertyUnlocked).toBe(true);
    expect(await user.balance()).toBe(0);

    await user.post(`/api/stagings/${staging.id}/generate`, { variations: 1, photoIds: [photo.id] });
    await waitStagingIdle(user, staging.id);
    expect(await user.balance()).toBe(0);
  });

  it("outra decoração do mesmo imóvel também não cobra", async () => {
    const user = await newUser();
    const { property, photo, staging } = await readyStaging(user);
    await user.post(`/api/stagings/${staging.id}/generate`, { variations: 1 });
    await waitStagingIdle(user, staging.id);

    const second = await user.post<StagingDetailDTO>(`/api/properties/${property.id}/stagings`);
    await user.patch(`/api/stagings/${second.id}`, { style: "industrial", standard: "alto" });
    await user.patch(`/api/stagings/${second.id}/photos/${photo.id}`, { include: true });
    await user.post(`/api/stagings/${second.id}/generate`, { variations: 1 });
    expect((await waitStagingIdle(user, second.id)).status).toBe("choosing");
    expect(await user.balance()).toBe(0);
  });

  it("sem saldo responde 402 e nenhuma foto entra em geração", async () => {
    const user = await newUser();
    const first = await readyStaging(user, "Primeiro imóvel");
    await user.post(`/api/stagings/${first.staging.id}/generate`, { variations: 1 });
    await waitStagingIdle(user, first.staging.id);

    const second = await readyStaging(user, "Segundo imóvel");
    const res = await user.request<{ error: { code: string } }>("POST", `/api/stagings/${second.staging.id}/generate`, { variations: 1 });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe("PAYMENT_REQUIRED");
    const after = await getStaging(user, second.staging.id);
    expect(after.photos[0].status).toBe("pending");
    expect(after.propertyUnlocked).toBe(false);
  });

  it("duas gerações ao mesmo tempo com 1 crédito: só uma passa", async () => {
    const user = await newUser();
    const [a, b] = await Promise.all([readyStaging(user, "Imóvel A"), readyStaging(user, "Imóvel B")]);
    const results = await Promise.all(
      [a, b].map((s) => user.request("POST", `/api/stagings/${s.staging.id}/generate`, { variations: 1 })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 402]);
    expect(await user.balance()).toBe(0);
    await Promise.all([a, b].map((s) => waitStagingIdle(user, s.staging.id)));
  });
});
