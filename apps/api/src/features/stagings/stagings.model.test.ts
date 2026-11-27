import { describe, expect, it } from "vitest";
import type { GenerationRow, PhotoRow, StagingPhotoRow, StagingReferenceRow, StagingRow } from "../../db/schema";
import { deriveStagingStatus, effectivePhotos, needsGeneration, type EffectivePhoto, type StagingBundle } from "./stagings.model";

const staging = (patch: Partial<StagingRow> = {}): StagingRow =>
  ({ id: "s1", propertyId: "p1", style: "moderno", standard: "medio", furnitureColors: [], customInstructions: "", publishState: "none", ...patch }) as StagingRow;

const photo = (patch: Partial<PhotoRow> = {}): PhotoRow =>
  ({ id: "f1", propertyId: "p1", position: 1, status: "ready", roomConfirmed: "sala", classification: null, ...patch }) as PhotoRow;

const eff = (patch: Partial<EffectivePhoto> = {}): EffectivePhoto => ({ photo: photo(), row: null, eligible: true, include: true, status: "pending", ...patch });

describe("status derivado da decoração", () => {
  it("sem estilo ou padrão é rascunho; com os dois, pronta", () => {
    expect(deriveStagingStatus(staging({ style: null }), [eff()])).toBe("draft");
    expect(deriveStagingStatus(staging(), [eff()])).toBe("ready");
  });

  it("qualquer foto marcada gerando deixa a decoração gerando", () => {
    expect(deriveStagingStatus(staging(), [eff({ status: "generated" }), eff({ status: "generating" })])).toBe("generating");
  });

  it("todas as marcadas geradas = escolhendo; fotos desmarcadas não contam", () => {
    expect(deriveStagingStatus(staging(), [eff({ status: "generated" }), eff({ include: false, status: "pending" })])).toBe("choosing");
  });

  it("publicação manda: publicando sempre aparece, publicada e falha só com tudo gerado", () => {
    expect(deriveStagingStatus(staging({ publishState: "publishing" }), [eff({ status: "pending" })])).toBe("publishing");
    expect(deriveStagingStatus(staging({ publishState: "published" }), [eff({ status: "generated" })])).toBe("published");
    expect(deriveStagingStatus(staging({ publishState: "failed" }), [eff({ status: "generated" })])).toBe("publish_failed");
    expect(deriveStagingStatus(staging({ publishState: "published" }), [eff({ status: "failed" })])).toBe("ready");
  });

  it("nenhuma foto marcada não conta como 'tudo gerado'", () => {
    expect(deriveStagingStatus(staging(), [eff({ include: false })])).toBe("ready");
  });
});

describe("fotos efetivas da decoração", () => {
  it("foto nova sem linha na decoração usa o padrão da classificação", () => {
    const clean = photo({ id: "a", classification: { comodo: "sala", confianca: 1, ocupado: false, pessoas: false, documentos_ou_telas: false, objetos_pessoais: false, observacao: "", model: "m", classifiedAt: "" } });
    const withPeople = photo({ id: "b", position: 2, classification: { ...clean.classification!, pessoas: true } });
    const [a, b] = effectivePhotos([withPeople, clean], []);
    expect([a.photo.id, a.include]).toEqual(["a", true]);
    expect([b.photo.id, b.include]).toEqual(["b", false]);
  });

  it("foto sem cômodo confirmado ou ainda classificando não é elegível nem marcada", () => {
    const rows = [{ stagingId: "s1", photoId: "f1", include: true } as StagingPhotoRow];
    expect(effectivePhotos([photo({ roomConfirmed: null })], rows)[0]).toMatchObject({ eligible: false, include: false });
    expect(effectivePhotos([photo({ status: "classifying" })], rows)[0]).toMatchObject({ eligible: false, include: false });
  });
});

describe("precisa gerar de novo?", () => {
  const gen = (patch: Partial<GenerationRow> = {}): GenerationRow =>
    ({ id: "g1", style: "moderno", standard: "medio", room: "sala", options: { furnitureColors: ["bege"], referenceSha256: ["r1"], customInstructions: "tapete" }, ...patch }) as GenerationRow;

  const bundle = (s: Partial<StagingRow> = {}, g: GenerationRow = gen(), refs = ["r1"]): StagingBundle => ({
    staging: staging({ furnitureColors: ["bege"], customInstructions: "tapete", ...s }),
    property: {} as StagingBundle["property"],
    photos: [],
    generations: new Map([[g.id, g]]),
    variations: [],
    references: refs.map((sha256) => ({ sha256 }) as StagingReferenceRow),
  });

  const generated = (status: EffectivePhoto["status"] = "generated") =>
    eff({ status, row: { currentGenerationId: "g1" } as StagingPhotoRow });

  it("geração atual com as mesmas escolhas não precisa refazer", () => {
    expect(needsGeneration(bundle(), generated())).toBe(false);
  });

  it.each([
    ["estilo", bundle({ style: "industrial" })],
    ["padrão", bundle({ standard: "alto" })],
    ["cores", bundle({ furnitureColors: ["bege", "verde"] })],
    ["pedido livre", bundle({ customInstructions: "sem tapete" })],
    ["referências", bundle({}, gen(), ["r1", "r2"])],
  ])("mudar %s pede nova geração", (_label, b) => {
    expect(needsGeneration(b, generated())).toBe(true);
  });

  it("ordem das cores não importa", () => {
    const b = bundle({ furnitureColors: ["verde", "bege"] }, gen({ options: { furnitureColors: ["bege", "verde"], referenceSha256: ["r1"], customInstructions: "tapete" } }));
    expect(needsGeneration(b, generated())).toBe(false);
  });

  it("mudar o cômodo da foto pede nova geração", () => {
    expect(needsGeneration(bundle(), { ...generated(), photo: photo({ roomConfirmed: "quarto" }) })).toBe(true);
  });

  it("sem geração, ou com falha, precisa gerar; desmarcada ou já gerando, não", () => {
    expect(needsGeneration(bundle(), eff())).toBe(true);
    expect(needsGeneration(bundle(), generated("failed"))).toBe(true);
    expect(needsGeneration(bundle(), { ...generated(), include: false })).toBe(false);
    expect(needsGeneration(bundle(), generated("generating"))).toBe(false);
  });
});
