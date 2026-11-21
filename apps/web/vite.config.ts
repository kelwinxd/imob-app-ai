import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const API = "http://localhost:4600";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5300,
    strictPort: true,
    // Túneis https para testar o retorno e os webhooks do Mercado Pago no computador local
    // (cloudflared tunnel --url http://localhost:5300, ou ngrok). Só vale no servidor de desenvolvimento.
    allowedHosts: [".trycloudflare.com", ".ngrok-free.app"],
    proxy: {
      "/api": API,
      "/i/": API,
    },
  },
});
