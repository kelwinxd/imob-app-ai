import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://imob:imob@localhost:5440/imob_test";
const MIGRATIONS_DIR = fileURLToPath(new URL("../drizzle", import.meta.url));

// Roda uma vez antes dos testes de integração: garante o banco de teste com as migrações aplicadas.
// Os dados ficam entre execuções; cada teste cria o próprio usuário, então não há conflito.
export async function setup() {
  const url = new URL(TEST_DATABASE_URL);
  const dbName = url.pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(dbName)) throw new Error(`Nome de banco de teste inválido: ${dbName}`);

  const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: "/postgres" }).toString() });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(`Postgres não respondeu em ${url.host}. Suba o banco com "npm run db:up" (Docker precisa estar aberto).`, { cause: err });
  }
  const { rowCount } = await admin.query("select 1 from pg_database where datname = $1", [dbName]);
  if (!rowCount) await admin.query(`create database "${dbName}"`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 1 });
  await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_DIR });
  await pool.end();

  await rm(join(tmpdir(), "imob-test-storage"), { recursive: true, force: true });
}
