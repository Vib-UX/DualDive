import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Document-Isolation-Policy isolates the page for SharedArrayBuffer without
// COOP same-origin, which severs window.opener and leaves JoyID's popup blank.
// same-origin-allow-popups keeps the opener relationship for that popup.
const isolation = {
  "Document-Isolation-Policy": "isolate-and-credentialless",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Cross-Origin-Embedder-Policy": "credentialless",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

export default defineConfig({
  plugins: [react()],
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
