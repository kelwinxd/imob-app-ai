import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { joinPt, sealText, stamp } from "./seal";
import { shortUrlOf } from "./publishing";

describe("texto do selo", () => {
  const url = "app.com/i/abc123";

  it("lista o que a IA adicionou e o link", () => {
    expect(sealText(["sofá", "tapete", "planta"], url)).toBe("Móveis ilustrativos (IA): sofá, tapete e planta · app.com/i/abc123");
  });

  it("remove repetições, espaços e diferenças de maiúsculas", () => {
    expect(sealText([" Sofá", "sofá", "TAPETE", ""], url)).toBe("Móveis ilustrativos (IA): sofá e tapete · app.com/i/abc123");
  });

  it("resume listas longas com 'e outros'", () => {
    expect(sealText(["a", "b", "c", "d", "e"], url)).toBe("Móveis ilustrativos (IA): a, b, c, d e outros · app.com/i/abc123");
  });

  it("sem itens ainda avisa que é IA", () => {
    expect(sealText([], url)).toBe("Decoração ilustrativa (IA) · app.com/i/abc123");
  });

  it("junta listas em português", () => {
    expect(joinPt([])).toBe("");
    expect(joinPt(["a"])).toBe("a");
    expect(joinPt(["a", "b"])).toBe("a e b");
    expect(joinPt(["a", "b", "c"])).toBe("a, b e c");
  });

  it("encurta o link público tirando o protocolo e a barra final", () => {
    expect(shortUrlOf("https://app.com/i/abc/")).toBe("app.com/i/abc");
  });
});

describe("carimbo do selo na imagem", () => {
  it("mantém o tamanho e escurece a faixa de baixo", async () => {
    const white = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const out = await stamp(white, "Móveis ilustrativos (IA): sofá · app.com/i/abc & <teste>");
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height]).toEqual([800, 600]);
    const { data, info } = await sharp(out).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => data[(y * info.width + x) * info.channels];
    expect(pixel(5, 5)).toBe(255);
    expect(pixel(5, 595)).toBeLessThan(150);
  });
});
