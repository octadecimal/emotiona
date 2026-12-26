import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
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

// Serve the public pages at their addresses in dev and preview, matching the
// Rust service.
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
    } else if (
      request.url &&
      /^\/connect\/openrouter(?:\?|$)/u.test(request.url)
    ) {
      request.url = request.url.replace(
        /^\/connect\/openrouter/u,
        "/connect.html",
      );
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
const MAX_INLINE_TAR_BYTES = 64 * 1024;

function inlineTarBase64(): Plugin {
  const suffix = ".tar?base64";
  const fixturesRoot = resolve(
    import.meta.dirname,
    "../../../libs/emotiona/export/tests/fixtures",
  );
  let fixturesDir: string | undefined;
  return {
    name: "emotiona-inline-tar-base64",
    enforce: "pre",
    load(id) {
      if (!id.endsWith(suffix)) return null;
      fixturesDir ??= realpathSync(fixturesRoot);
      const filePath = id.slice(0, -"?base64".length);
      const resolved = realpathSync(filePath);
      const rel = relative(fixturesDir, resolved);
      if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
        throw new Error(
          `Refusing to inline .tar outside libs/emotiona/export/tests/fixtures: ${filePath}`,
        );
      }
      const { size } = statSync(resolved);
      if (size > MAX_INLINE_TAR_BYTES) {
        throw new Error(
          `Refusing to inline .tar larger than ${MAX_INLINE_TAR_BYTES} bytes (${size} bytes): ${filePath}`,
        );
      }
      this.addWatchFile(resolved);
      const base64 = readFileSync(resolved).toString("base64");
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
      "react",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "react-dom",
      "react-dom/client",
      "@radix-ui/react-alert-dialog",
      "@radix-ui/react-dialog",
      "@radix-ui/react-popover",
      "react-joyride",
    ],
  },
  server: { proxy, allowedHosts: [".ts.net"] },
  preview: { proxy },
  build: {
    manifest: true,
    rollupOptions: {
      input: ["index.html", "sign-in.html", "verify.html", "connect.html"],
    },
  },
});
