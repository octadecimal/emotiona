import { defineConfig } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const proxy = {
  "/api": process.env.EMOTIONA_API_ORIGIN ?? "http://127.0.0.1:8080",
};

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
  server: { proxy },
  preview: { proxy },
  build: {
    manifest: true,
    rollupOptions: { input: ["index.html", "sign-in.html"] },
  },
});
