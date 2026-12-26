import { signup } from "./signup.ts";

/** Marks the closing form as sent, for visitors whose form post came back without JavaScript. */
function showJoined(page: Response): Response {
  const response = new HTMLRewriter()
    .on("#access form.signup", {
      element: (form) => {
        form.setAttribute("class", "signup sent");
      },
    })
    .on("#access form.signup .done", {
      element: (message) => {
        message.setInnerContent(message.getAttribute("data-success") ?? "");
      },
    })
    .transform(page);
  const headers = new Headers(response.headers);
  headers.delete("etag");
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/signup") return signup(request, env.DB);
    if (url.pathname.startsWith("/api/")) {
      return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    }

    const response = await env.ASSETS.fetch(request);
    const joined = url.pathname === "/" && url.searchParams.get("joined") === "1";
    return joined && response.ok ? showJoined(response) : response;
  },
} satisfies ExportedHandler<Env>;
