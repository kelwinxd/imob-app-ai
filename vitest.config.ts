import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

// Banco próprio para os testes de integração: nunca toca no banco de desenvolvimento (imob).
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://imob:imob@localhost:5440/imob_test";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "integration",
          include: ["apps/api/test/**/*.test.ts"],
          environment: "node",
          // As variáveis definidas aqui vencem o .env (o dotenv não sobrescreve o que já existe), então os testes
          // sempre usam IA e pagamento simulados, mesmo que o .env local aponte para a OpenAI ou o Mercado Pago.
          env: {
            NODE_ENV: "test",
            DATABASE_URL: TEST_DATABASE_URL,
            AI_MOCK: "true",
            PAYMENT_PROVIDER: "mock",
            MP_ACCESS_TOKEN: "",
            MP_WEBHOOK_SECRET: "",
            SIGNUP_BONUS_CREDITS: "1",
            PUBLIC_BASE_URL: "http://localhost:5300",
            STORAGE_DIR: join(tmpdir(), "imob-test-storage"),
            RUN_WORKER: "true",
            WORKER_CONCURRENCY: "2",
          },
          globalSetup: ["apps/api/test/global-setup.ts"],
          setupFiles: ["apps/api/test/setup.ts"],
          // Um arquivo por vez: todos compartilham o mesmo banco e a mesma fila.
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
