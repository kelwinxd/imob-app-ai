import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "../src/db/client";
import { photos, stagingPhotos, stagings } from "../src/db/schema";
import { sweepOrphanedJobs } from "../src/recovery";
import { getStaging, newUser, readyStaging, waitStagingIdle } from "./helpers";

// Simula o processo caindo no meio de um job: a linha fica "ocupada" sem nenhum job vivo na fila.
describe("recuperação de jobs interrompidos", () => {
  it("devolve geração, publicação e classificação órfãs para falha depois de duas varreduras", async () => {
    const user = await newUser();
    const { staging, photo } = await readyStaging(user);
    await user.post(`/api/stagings/${staging.id}/generate`, { variations: 1 });
    await waitStagingIdle(user, staging.id);

    await db.update(stagingPhotos).set({ status: "generating" }).where(and(eq(stagingPhotos.stagingId, staging.id), eq(stagingPhotos.photoId, photo.id)));
    await db.update(stagings).set({ publishState: "publishing" }).where(eq(stagings.id, staging.id));
    await db.update(photos).set({ status: "classifying" }).where(eq(photos.id, photo.id));

    // A primeira varredura só marca como suspeito (pode ser o instante entre gravar e enfileirar).
    await sweepOrphanedJobs();
    let detail = await getStaging(user, staging.id);
    expect(detail.status).toBe("publishing");

    await sweepOrphanedJobs();
    detail = await getStaging(user, staging.id);
    expect(detail.status).not.toBe("publishing");
    expect(detail.publishError).toMatch(/interrompida/);
    expect(detail.photos[0].status).toBe("failed");
    expect(detail.photos[0].error).toMatch(/interrompida/);
    const [p] = await db.select().from(photos).where(eq(photos.id, photo.id));
    expect(p.status).toBe("failed");

    // Depois da recuperação o corretor consegue seguir: confirma o cômodo (como a mensagem orienta) e gera de novo.
    expect(detail.photos[0].eligible).toBe(false);
    await user.patch(`/api/photos/${photo.id}`, { roomConfirmed: "sala" });
    await user.post(`/api/stagings/${staging.id}/generate`, { variations: 1 });
    expect((await waitStagingIdle(user, staging.id)).photos[0].status).toBe("generated");
  });

  it("não derruba linha que tem job vivo na fila", async () => {
    const user = await newUser();
    const { staging } = await readyStaging(user);
    await user.post(`/api/stagings/${staging.id}/generate`, { variations: 1 });
    // Enquanto a geração simulada roda, as varreduras não podem marcar a foto como falha.
    await sweepOrphanedJobs();
    await sweepOrphanedJobs();
    const done = await waitStagingIdle(user, staging.id);
    expect(done.photos[0].status).toBe("generated");
  });
});
