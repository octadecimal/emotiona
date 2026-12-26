# Landing page instructions

The [root instructions](../../AGENTS.md) apply here too. The [README](README.md)
covers setup, checks and deployment.

- Work only against the local database. Never read, copy or change the live
  signups, and never submit to the live form.
- Never deploy, sign in to Cloudflare or give CI a Cloudflare credential. Only the
  owner deploys the site, and merging does not.
- Keep the Worker name, domain, database and existing migrations as they are.
  `test/settings.test.ts` pins them. Add a new migration instead of editing one.
- Keep account details out of this public repository: names, email addresses, IDs,
  dashboard links and the settings made in Cloudflare.
- The page in `site/` is published as it is, with no bundling. Match the
  [approved design](docs/design/README.md).
- The site has its own versions of Vite, Playwright and typescript-eslint. The
  `vite@…>esbuild` override in `pnpm-workspace.yaml` names Studio's Vite version
  and keeps the site's esbuild away from it. Change both together.
