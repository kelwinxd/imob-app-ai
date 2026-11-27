import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import type { BillingDTO, PropertyDetailDTO, StagingDetailDTO } from "@imob/shared";

// Sobe a API de verdade (rotas, fila pg-boss e worker no mesmo processo) contra o banco de teste, com IA e
// pagamento simulados. Os testes falam com ela por HTTP, como o front faz.

let server: Server | undefined;
let baseUrl = "";

export async function startTestServer() {
  const { startQueue } = await import("../src/shared/queue");
  const { registerJobs } = await import("../src/jobs");
  const { createApp } = await import("../src/app");
  await startQueue();
  await registerJobs();
  server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function stopTestServer() {
  const { boss } = await import("../src/shared/queue");
  const { pool } = await import("../src/db/client");
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  await boss.stop({ graceful: false, wait: false }).catch(() => undefined);
  await pool.end().catch(() => undefined);
}

export interface ApiResponse<T> {
  status: number;
  body: T;
}

/** Um "navegador": guarda o cookie de sessão entre as chamadas. */
export class ApiClient {
  private cookie = "";

  async request<T = unknown>(method: string, path: string, body?: unknown): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {};
    if (this.cookie) headers.cookie = this.cookie;
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${baseUrl}${path}`, { method, headers, body: payload });
    const setCookie = res.headers.getSetCookie().find((c) => c.startsWith("imob_sid="));
    if (setCookie) this.cookie = setCookie.split(";")[0];
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // HTML (página pública) ou binário: devolve como texto.
    }
    return { status: res.status, body: parsed as T };
  }

  /** Igual a request, mas falha o teste se a resposta não for 2xx. */
  async ok<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.request<T>(method, path, body);
    if (res.status >= 300) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body;
  }

  get = <T = unknown>(path: string) => this.ok<T>("GET", path);
  post = <T = unknown>(path: string, body?: unknown) => this.ok<T>("POST", path, body ?? {});
  patch = <T = unknown>(path: string, body: unknown) => this.ok<T>("PATCH", path, body);

  balance = async () => (await this.get<BillingDTO>("/api/billing")).balance;
}

let counter = 0;

/** Conta nova, já logada. Começa com o bônus de cadastro (1 crédito nos testes). */
export async function newUser(name = "Corretor de teste") {
  const client = new ApiClient();
  const email = `teste-${Date.now()}-${process.pid}-${++counter}@exemplo.test`;
  await client.post("/api/auth/register", { name, email, password: "senha-de-teste-123" });
  return client;
}

export async function waitFor<T>(fn: () => Promise<T>, done: (v: T) => boolean, timeoutMs = 45_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (done(value)) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`Tempo esgotado esperando condição. Último valor: ${JSON.stringify(value).slice(0, 500)}`);
    await new Promise((r) => setTimeout(r, 400));
  }
}

/** Foto de "cômodo vazio" gerada na hora: teto, parede com janela e piso. */
async function roomPhoto(): Promise<Blob> {
  const svg = Buffer.from(
    `<svg width="1200" height="900" xmlns="http://www.w3.org/2000/svg">` +
      `<rect width="1200" height="260" fill="#e8e6e1"/><rect y="260" width="1200" height="420" fill="#d9d4ca"/>` +
      `<rect x="420" y="320" width="360" height="240" fill="#9cc3e6"/><rect y="680" width="1200" height="220" fill="#b08d63"/></svg>`,
  );
  const jpg = await sharp(svg).jpeg({ quality: 85 }).toBuffer();
  return new Blob([new Uint8Array(jpg)], { type: "image/jpeg" });
}

/** Imóvel com 1 foto já classificada e uma decoração com estilo e padrão, pronta para gerar. */
export async function readyStaging(client: ApiClient, title = "Apartamento de teste") {
  const created = await client.post<PropertyDetailDTO>("/api/properties", { title });
  const form = new FormData();
  form.append("photos", await roomPhoto(), "sala.jpg");
  await client.ok("POST", `/api/properties/${created.id}/photos`, form);
  const property = await waitFor(
    () => client.get<PropertyDetailDTO>(`/api/properties/${created.id}`),
    (p) => p.photos.every((ph) => ph.status !== "classifying"),
  );
  const photo = property.photos[0];
  let staging = await client.post<StagingDetailDTO>(`/api/properties/${property.id}/stagings`);
  staging = await client.patch<StagingDetailDTO>(`/api/stagings/${staging.id}`, { style: "escandinavo", standard: "medio" });
  staging = await client.patch<StagingDetailDTO>(`/api/stagings/${staging.id}/photos/${photo.id}`, { include: true });
  return { property, photo, staging };
}

export const getStaging = (client: ApiClient, id: string) => client.get<StagingDetailDTO>(`/api/stagings/${id}`);

/** Espera a decoração sair de "gerando" ou "publicando". */
export const waitStagingIdle = (client: ApiClient, id: string) =>
  waitFor(() => getStaging(client, id), (s) => s.status !== "generating" && s.status !== "publishing");
