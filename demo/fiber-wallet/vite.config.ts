import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import type { IncomingMessage, ServerResponse } from "node:http";

// Document-Isolation-Policy isolates the page for SharedArrayBuffer without
// COOP same-origin, which severs window.opener and leaves JoyID's popup blank.
// same-origin-allow-popups keeps the opener relationship for that popup.
const isolation = {
  "Document-Isolation-Policy": "isolate-and-credentialless",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Cross-Origin-Embedder-Policy": "credentialless",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

/** In-memory local WASM Fiber pubkey so the Cursor extension can announce it to the relay. */
function localFiberPubkeyApi(): Plugin {
  let pubkey = "";
  const handle = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url || "";
    if (!url.startsWith("/api/local-fiber-pubkey")) {
      next();
      return;
    }
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type");
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method === "GET") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ pubkey: pubkey || null }));
      return;
    }
    if (req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as { pubkey?: string };
        const nextKey = String(body.pubkey || "")
          .trim()
          .replace(/^0x/i, "")
          .toLowerCase();
        if (/^[0-9a-f]{66}$/.test(nextKey)) pubkey = nextKey;
      } catch {
        // ignore bad JSON
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, pubkey: pubkey || null }));
      return;
    }
    res.statusCode = 405;
    res.end("method not allowed");
  };
  return {
    name: "local-fiber-pubkey-api",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void handle(req, res, next);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localFiberPubkeyApi()],
  server: {
    host: "127.0.0.1",
    port: 4180,
    strictPort: true,
    headers: isolation,
    proxy: {
      // Point this at the ngrok HTTPS URL when the relay leaves localhost.
      "/fiber-rpc": {
        target: "http://127.0.0.1:8227",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/fiber-rpc/, ""),
      },
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 4180,
    headers: isolation,
  },
  optimizeDeps: {
    exclude: ["@nervosnetwork/fiber-js"],
  },
});
