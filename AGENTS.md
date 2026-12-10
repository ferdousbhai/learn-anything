# Learn Anything: agent notes

- Cloudflare project driven by `cf` and `cloudflare.config.ts` (no Wrangler config). Verify with `pnpm check`, and `pnpm e2e` (headless, Gemini faked) against `pnpm build && pnpm exec vp preview --port 8789 --host 127.0.0.1` running in another terminal for anything the page does; set `BASE` to test a deployed site.
- `src/index.ts` + `src/learner.ts` + `src/catalog.ts`: the Worker (only `/api/*`), the per-learner Durable Object, and the one shared catalog of course outlines. The catalog holds outlines only (topic, skill names, read sources): nothing a learner or the tutor wrote ever reaches it. `src/client/catalog.ts` talks to it directly; learner data still goes only through `sync.ts`.
- `pnpm e2e` writes to the catalog only on a local server: its fake Gemini never lets a topic be listed on a deployed site.
- `src/client/`: the page. `local.ts` (IndexedDB) and `sync.ts` hold the local-first copy; every learner write goes through `sync.ts`, never straight to `/api`. `gemini.ts` calls Google directly from the browser; `tutor-prompt.md` is the system prompt. `public/sw.js` caches only the app shell, never `/api/*` or Google.
- The learner's Gemini key must never reach the Worker: no API route may accept it, and nothing in `src/client` may send it anywhere but `generativelanguage.googleapis.com`.
- No third-party or npm runtime code in the page (it shares an origin with the stored key); the CSP in `public/_headers` enforces Trusted Types, so never use innerHTML-style sinks. Its one allowed policy, `sw-url`, accepts only `/sw.js`. Model text is rendered by `markdown.ts` as DOM nodes, never as HTML.
- The prompt and the app share two contracts: the fenced `skillmap` (`skillmap.ts`) and `sources` (`sources.ts`) JSON blocks. Change prompt and client together.
- Copy a learner reads goes through `pnpm lint:prose <file>` first. Write without em-dashes.
