import { describe, expect, it } from "vitest";
import type { StagingDetailDTO } from "@imob/shared";
import { newUser, readyStaging, waitStagingIdle } from "./helpers";

// Fluxo completo do corretor com IA simulada: foto → decoração → geração → escolha → publicação → página pública.
describe("fluxo completo", () => {
  it("publica a decoração com selo, página pública, QR, dossiê e ZIPs de portal", async () => {
    const user = await newUser();
    await user.ok("PUT", "/api/profile", { companyName: "Imobiliária Teste", brandColor: "#8A5A2B", whatsapp: "11987654321", phone: "", creci: "12345-F" });
    const { property, photo, staging } = await readyStaging(user, "Apto 42 — Moema");
    expect(photo.roomSuggested).toBe("sala");
    expect(photo.sha256).toMatch(/^[0-9a-f]{64}$/);

    await user.post(`/api/stagings/${staging.id}/generate`, { variations: 2 });
    const generated = await waitStagingIdle(user, staging.id);
    const p = generated.photos[0];
    expect(generated.status).toBe("choosing");
    expect(p.variations).toHaveLength(2);
    expect(p.variations.every((v) => v.verdict === "aprovado")).toBe(true);
    expect(p.chosenVariationId).toBe(p.variations[0].id);

    // Escolher outra variação e publicar.
    await user.post(`/api/stagings/${staging.id}/photos/${photo.id}/choose`, { variationId: p.variations[1].id });
    await user.post(`/api/stagings/${staging.id}/publish`);
    const published = await waitStagingIdle(user, staging.id);
    expect(published.status).toBe("published");
    expect(published.published).not.toBeNull();
    const { publicUrl, dossierUrl, qrcodeUrl, portals } = published.published!;
    const slugPath = new URL(publicUrl).pathname;
    expect(slugPath).toMatch(/^\/i\/[a-z0-9]{10}$/);

    // Página pública: sem login, com a marca, o anúncio e só a foto decorada.
    const anon = await newUser();
    await anon.post("/api/auth/logout");
    const page = await anon.request<string>("GET", slugPath);
    expect(page.status).toBe(200);
    expect(page.body).toContain("Apto 42 — Moema");
    expect(page.body).toContain("Imobiliária Teste");
    const img = /\/i\/[a-z0-9]+\/img\/[0-9a-f-]+\/decorada\.jpg\?v=[0-9a-f]+/.exec(page.body)?.[0];
    expect(img).toBeDefined();
    expect((await anon.request("GET", img!)).status).toBe(200);

    // Downloads do corretor.
    const dossier = await user.request<string>("GET", dossierUrl);
    expect(dossier.status).toBe(200);
    expect(dossier.body.startsWith("%PDF")).toBe(true);
    expect((await user.request("GET", qrcodeUrl)).status).toBe(200);
    for (const portal of portals) expect((await user.request("GET", portal.url)).status, portal.id).toBe(200);

    // Republicar mantém o mesmo link (o QR impresso continua valendo).
    await user.post(`/api/stagings/${staging.id}/photos/${photo.id}/choose`, { variationId: p.variations[0].id });
    expect((await user.get<StagingDetailDTO>(`/api/stagings/${staging.id}`)).status).toBe("choosing");
    await user.post(`/api/stagings/${staging.id}/publish`);
    const republished = await waitStagingIdle(user, staging.id);
    expect(republished.published?.publicUrl).toBe(publicUrl);

    // Desligar o link: página, fotos e logo param de abrir; religar volta.
    await user.patch(`/api/stagings/${staging.id}`, { publicEnabled: false });
    expect((await anon.request("GET", slugPath)).status).toBe(404);
    expect((await anon.request("GET", img!)).status).toBe(404);
    await user.patch(`/api/stagings/${staging.id}`, { publicEnabled: true });
    expect((await anon.request("GET", slugPath)).status).toBe(200);

    // Excluir o imóvel apaga tudo, inclusive a página pública.
    await user.ok("DELETE", `/api/properties/${property.id}`);
    expect((await anon.request("GET", slugPath)).status).toBe(404);
  });

  it("não publica sem gerar todas as fotos marcadas", async () => {
    const user = await newUser();
    const { staging } = await readyStaging(user);
    const res = await user.request<{ error: { code: string } }>("POST", `/api/stagings/${staging.id}/publish`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("NOT_READY");
  });

  it("pedido livre que mexe na estrutura é recusado antes de chegar à IA", async () => {
    const user = await newUser();
    const { staging } = await readyStaging(user);
    const res = await user.request<{ error: { message: string } }>("PATCH", `/api/stagings/${staging.id}`, { customInstructions: "derrube a parede da sala" });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/paredes/);
    const ok = await user.patch<StagingDetailDTO>(`/api/stagings/${staging.id}`, { customInstructions: "sofá encostado na parede" });
    expect(ok.customInstructions).toBe("sofá encostado na parede");
  });

  it("foto em formato não aceito é recusada com mensagem clara", async () => {
    const user = await newUser();
    const created = await user.post<{ id: string }>("/api/properties", { title: "Imóvel HEIC" });
    const form = new FormData();
    form.append("photos", new Blob([new Uint8Array([1, 2, 3])], { type: "image/heic" }), "foto.heic");
    const res = await user.request<{ error: { message: string } }>("POST", `/api/properties/${created.id}/photos`, form);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/HEIC/);
  });
});
