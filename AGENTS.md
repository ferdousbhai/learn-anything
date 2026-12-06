# Learn Anything: agent notes

- Cloudflare project driven by `cf` and `cloudflare.config.ts` (no Wrangler config). Verify with `pnpm check`.
- `src/index.ts` + `src/learner.ts`: the Worker (only `/api/*`) and the per-learner Durable Object.
- `src/client/`: the page. `gemini.ts` calls Google directly from the browser; `tutor-prompt.md` is the system prompt.
- The learner's Gemini key must never reach the Worker: no API route may accept it, and nothing in `src/client` may send it anywhere but `generativelanguage.googleapis.com`.
- No third-party or npm runtime code in the page (it shares an origin with the stored key); the CSP in `public/_headers` enforces Trusted Types, so never use innerHTML-style sinks. Model text is rendered by `markdown.ts` as DOM nodes, never as HTML.
- The prompt and the app share one contract: the fenced `skillmap` JSON block (`skillmap.ts`). Change both together.
- Copy a learner reads goes through `pnpm lint:prose <file>` first. Write without em-dashes.
