import { describe, expect, it } from "vitest";
import { GENESIS_HASH, hashChainEntry, verifyEntries, type ChainEntry } from "./audit-chain";

function buildChain(n: number) {
  const entries: (ChainEntry & { hash: string })[] = [];
  let prev = GENESIS_HASH;
  for (let i = 0; i < n; i++) {
    const e = { ts: `2026-11-26T12:00:0${i}.000Z`, action: `acao_${i}`, payload: { foto: `f${i}`, n: i }, prev_hash: prev };
    const hash = hashChainEntry(e);
    entries.push({ ...e, hash });
    prev = hash;
  }
  return entries;
}

// O registro de eventos é a prova do dossiê: qualquer alteração retroativa precisa quebrar a verificação.
describe("cadeia de eventos", () => {
  it("cadeia íntegra é válida e o head é o último hash", () => {
    const chain = buildChain(4);
    expect(verifyEntries(chain)).toEqual({ ok: true, count: 4, head: chain[3].hash });
  });

  it("cadeia vazia aponta para o gênesis", () => {
    expect(verifyEntries([])).toEqual({ ok: true, count: 0, head: GENESIS_HASH });
  });

  it("detecta payload alterado", () => {
    const chain = buildChain(4);
    chain[1] = { ...chain[1], payload: { foto: "outra", n: 1 } };
    expect(verifyEntries(chain)).toMatchObject({ ok: false, brokenAt: 2 });
  });

  it("detecta evento removido", () => {
    const chain = buildChain(4);
    chain.splice(2, 1);
    expect(verifyEntries(chain)).toMatchObject({ ok: false, brokenAt: 3 });
  });

  it("detecta evento recalculado sem refazer o resto", () => {
    const chain = buildChain(3);
    const forged = { ...chain[0], action: "forjado" };
    chain[0] = { ...forged, hash: hashChainEntry(forged) };
    expect(verifyEntries(chain)).toMatchObject({ ok: false, brokenAt: 2 });
  });

  it("o hash depende da ordem dos campos fixa, não da ordem de criação do objeto", () => {
    const a = hashChainEntry({ ts: "t", action: "x", payload: { a: 1 }, prev_hash: GENESIS_HASH });
    const b = hashChainEntry({ prev_hash: GENESIS_HASH, payload: { a: 1 }, action: "x", ts: "t" } as ChainEntry);
    expect(a).toBe(b);
  });
});
