import { defineConfig } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const apiOrigin = process.env.EMOTIONA_API_ORIGIN ?? "http://127.0.0.1:8080";

// Keep the browser's Host: the string form of a proxy target rewrites Host to
// the service, and the service then rejects the browser's Vite Origin on POST.
const proxy = { "/api": { target: apiOrigin, changeOrigin: false } };

// Serve the sign-in page for /sign-in in dev and preview, like the service does.
function signInPage(): Plugin {
  const rewrite = (
    request: { url?: string | undefined },
    _response: unknown,
    next: () => void,
  ) => {
    if (request.url && /^\/sign-in(?:\?|$)/u.test(request.url)) {
      request.url = request.url.replace(/^\/sign-in/u, "/sign-in.html");
    }
    next();
  };
  return {
    name: "emotiona-sign-in-page",
    configureServer(server) {
      server.middlewares.use(rewrite);
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), signInPage()],
  // Prebundle the symbol editor's validator so its first visit cannot reload Studio.
  optimizeDeps: { include: ["ajv/dist/2020"] },
  server: { proxy, allowedHosts: [".ts.net"] },
  preview: { proxy },
  build: {
    manifest: true,
    rollupOptions: { input: ["index.html", "sign-in.html"] },
  },
});
