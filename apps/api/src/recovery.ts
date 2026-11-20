import { sql, type SQL } from "drizzle-orm";
import { db } from "./db/client";
import { QUEUES } from "./shared/queue";

// Se o processo cai no meio de um job (reinício, deploy, erro fatal), a linha fica "classificando", "gerando" ou
// "publicando" para sempre, e as travas de ocupado bloqueiam editar e excluir. A varredura devolve essas linhas para
// "falhou" quando não existe mais job vivo na fila para elas, e aí o corretor pode tentar de novo pela tela.
//
// Uma linha só é marcada depois de aparecer órfã em duas varreduras seguidas: entre gravar "gerando" e enfileirar o
// job há um instante sem job, e uma varredura nesse instante não pode derrubar uma geração legítima.

const SWEEP_INTERVAL_MS = 30_000;

const MESSAGES = {
  classify: "Não foi possível identificar o cômodo: a análise foi interrompida antes de terminar. Tente de novo ou escolha o cômodo.",
  generate: "A geração foi interrompida antes de terminar (o servidor reiniciou ou demorou demais). Gere esta foto de novo.",
  publish: "A publicação foi interrompida antes de terminar (o servidor reiniciou ou demorou demais). Publique de novo.",
};

const noLiveJob = (queue: string, match: SQL) =>
  sql`not exists (select 1 from pgboss.job j where j.name = ${queue} and j.state in ('created', 'retry', 'active') and ${match})`;

const orphanPhoto = sql`p.status = 'classifying' and ${noLiveJob(QUEUES.classifyPhoto, sql`j.data->>'photoId' = p.id::text`)}`;
const orphanStagingPhoto = sql`sp.status = 'generating' and ${noLiveJob(
  QUEUES.generatePhoto,
  sql`j.data->>'stagingId' = sp.staging_id::text and j.data->>'photoId' = sp.photo_id::text`,
)}`;
const orphanStaging = sql`s.publish_state = 'publishing' and ${noLiveJob(QUEUES.publishStaging, sql`j.data->>'stagingId' = s.id::text`)}`;

async function findOrphans(): Promise<Set<string>> {
  const [photos, stagingPhotos, stagings] = await Promise.all([
    db.execute<{ id: string }>(sql`select p.id from photos p where ${orphanPhoto}`),
    db.execute<{ staging_id: string; photo_id: string }>(sql`select sp.staging_id, sp.photo_id from staging_photos sp where ${orphanStagingPhoto}`),
    db.execute<{ id: string }>(sql`select s.id from stagings s where ${orphanStaging}`),
  ]);
  return new Set([
    ...photos.rows.map((r) => `photo:${r.id}`),
    ...stagingPhotos.rows.map((r) => `staging_photo:${r.staging_id}:${r.photo_id}`),
    ...stagings.rows.map((r) => `staging:${r.id}`),
  ]);
}

// O UPDATE repete a condição de órfã: se um job novo apareceu desde a varredura, a linha fica como está.
async function fail(key: string): Promise<boolean> {
  const [kind, a, b] = key.split(":");
  const result =
    kind === "photo"
      ? await db.execute(sql`update photos p set status = 'failed', error = ${MESSAGES.classify} where p.id = ${a} and ${orphanPhoto}`)
      : kind === "staging_photo"
        ? await db.execute(
            sql`update staging_photos sp set status = 'failed', error = ${MESSAGES.generate} where sp.staging_id = ${a} and sp.photo_id = ${b} and ${orphanStagingPhoto}`,
          )
        : await db.execute(sql`update stagings s set publish_state = 'failed', publish_error = ${MESSAGES.publish} where s.id = ${a} and ${orphanStaging}`);
  return (result.rowCount ?? 0) > 0;
}

let suspects = new Set<string>();

export async function sweepOrphanedJobs(): Promise<string[]> {
  const orphans = await findOrphans();
  const recovered: string[] = [];
  for (const key of orphans) {
    if (suspects.has(key) && (await fail(key))) recovered.push(key);
  }
  suspects = new Set([...orphans].filter((k) => !recovered.includes(k)));
  if (recovered.length) console.warn(`[recuperação] ${recovered.length} item(ns) interrompido(s) marcado(s) como falha: ${recovered.join(", ")}`);
  return recovered;
}

export function startOrphanSweeper(): void {
  const tick = () => sweepOrphanedJobs().catch((err) => console.error("[recuperação]", err));
  void tick();
  setInterval(tick, SWEEP_INTERVAL_MS).unref();
}
