import PgBoss from "pg-boss";
import { env } from "../env";

export const QUEUES = {
  classifyPhoto: "photo-classify",
  generatePhoto: "staging-photo-generate",
  publishStaging: "staging-publish",
} as const;

export interface JobPayloads {
  [QUEUES.classifyPhoto]: { photoId: string };
  [QUEUES.generatePhoto]: { stagingId: string; photoId: string; variations: number };
  [QUEUES.publishStaging]: { stagingId: string };
}

type QueueName = keyof JobPayloads;

// Tempo máximo de um job ativo. Se o processo morre no meio, o pg-boss só libera o job depois disso, e a varredura de
// recovery.ts devolve a linha para "falhou". Folga grande sobre o tempo normal (classificar: segundos; gerar 3
// variações em "high": poucos minutos; publicar 20 fotos: menos de um minuto).
const EXPIRE_IN_MINUTES: Record<QueueName, number> = {
  [QUEUES.classifyPhoto]: 5,
  [QUEUES.generatePhoto]: 10,
  [QUEUES.publishStaging]: 10,
};

export const boss = new PgBoss({ connectionString: env.DATABASE_URL, schema: "pgboss" });
boss.on("error", (err) => console.error("[fila]", err));

let started: Promise<void> | undefined;

export function startQueue(): Promise<void> {
  started ??= (async () => {
    await boss.start();
    for (const name of Object.values(QUEUES)) {
      await boss.createQueue(name, { name, retryLimit: 0, expireInMinutes: EXPIRE_IN_MINUTES[name] });
    }
  })();
  return started;
}

// Erros são tratados dentro dos handlers (a foto vai para "failed"), por isso a fila não refaz jobs.
export async function enqueue<Q extends QueueName>(queue: Q, data: JobPayloads[Q]): Promise<void> {
  await startQueue();
  // Vai em cada job porque createQueue não altera filas que já existem no banco.
  await boss.send(queue, data, { expireInMinutes: EXPIRE_IN_MINUTES[queue] });
}

export async function registerWorker<Q extends QueueName>(queue: Q, concurrency: number, handler: (data: JobPayloads[Q]) => Promise<void>) {
  await startQueue();
  for (let i = 0; i < concurrency; i++) {
    await boss.work<JobPayloads[Q]>(queue, { batchSize: 1, pollingIntervalSeconds: 1 }, async ([job]) => {
      await handler(job.data);
    });
  }
}
