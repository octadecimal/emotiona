import { readFileSync } from "node:fs";
import {
  defaultClientConditions,
  defaultServerConditions,
  defineConfig,
} from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const apiOrigin = process.env.EMOTIONA_API_ORIGIN ?? "http://127.0.0.1:8080";

// Keep the browser's Host: the string form of a proxy target rewrites Host to
// the service, and the service then rejects the browser's Vite Origin on POST.
const proxy = { "/api": { target: apiOrigin, changeOrigin: false } };

// Serve the sign-in and offline verifier pages for /sign-in and /verify in dev
// and preview, matching the Rust service.
function publicPages(): Plugin {
  const rewrite = (
    request: { url?: string | undefined },
    _response: unknown,
    next: () => void,
  ) => {
    if (request.url && /^\/sign-in(?:\?|$)/u.test(request.url)) {
      request.url = request.url.replace(/^\/sign-in/u, "/sign-in.html");
    } else if (request.url && /^\/verify(?:\?|$)/u.test(request.url)) {
      request.url = request.url.replace(/^\/verify/u, "/verify.html");
    }
    next();
  };
  return {
    name: "emotiona-public-pages",
    configureServer(server) {
      server.middlewares.use(rewrite);
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite);
    },
  };
}

// Inline compact golden `.tar` fixtures as base64 strings directly into the JS
// chunk so loading bundled sample archives on `/verify` makes zero network calls.
function inlineTarBase64(): Plugin {
  const suffix = ".tar?base64";
  return {
    name: "emotiona-inline-tar-base64",
    enforce: "pre",
    load(id) {
      if (!id.endsWith(suffix)) return null;
      const filePath = id.slice(0, -"?base64".length);
      this.addWatchFile(filePath);
      const base64 = readFileSync(filePath).toString("base64");
      return `export default ${JSON.stringify(base64)};`;
    },
  };
}

export default defineConfig({
  plugins: [inlineTarBase64(), react(), tailwindcss(), publicPages()],
  resolve: {
    conditions: ["@emotiona/source", ...defaultClientConditions],
  },
  ssr: {
    resolve: {
      conditions: ["@emotiona/source", ...defaultServerConditions],
    },
  },
  // Prebundle Studio's JS runtime dependencies so Vite dev server does not trigger
  // mid-test dependency optimization reloads during Playwright E2E shards.
  // Note: @fontsource-variable/inter is CSS-only and cannot be prebundled by optimizeDeps.
  optimizeDeps: {
    exclude: ["@emotiona/consumer"],
    include: [
      "ajv/dist/2020.js",
      "react",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "react-dom",
      "react-dom/client",
      "@hookstate/core",
      "@radix-ui/react-alert-dialog",
      "@radix-ui/react-dialog",
      "@radix-ui/react-popover",
      "@tanstack/react-router",
      "react-joyride",
    ],
  },
  server: { proxy, allowedHosts: [".ts.net"] },
  preview: { proxy },
  build: {
    manifest: true,
    rollupOptions: { input: ["index.html", "sign-in.html", "verify.html"] },
  },
});
