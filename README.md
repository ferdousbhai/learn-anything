# Learn Anything

> **Retired on 2026-12-11.** Learn Anything is no longer developed and `learn.ferdousbhai.com`
> has been taken down. Use Gemini or Antigravity with Jane Street's
> [`socratic-tutor`](https://github.com/janestreet/agent_skills) skill directly instead; it
> does the same job without a separate web app. The code stays here as history.

A Socratic tutor for any topic, live at https://learn.ferdousbhai.com.

Type what you want to get good at. The tutor asks a few questions to place you, draws a
skill map (levels 0 to 5 per subskill), then teaches by questioning until every subskill
reaches 4/5 (or 5/5 if you ask for full mastery). It tracks streaks, XP, a daily goal and
level-ups.

## How it works

The tutor runs on Google's Gemini 4 Neon with `thinkingLevel: high` and the system prompt
in [`src/client/tutor-prompt.md`](src/client/tutor-prompt.md), adapted from Jane Street's
[`socratic-tutor`](https://github.com/janestreet/agent_skills) skill (MIT, see
[NOTICE.md](NOTICE.md)). Learners bring their own Gemini API key; the browser calls
`generativelanguage.googleapis.com` directly and the Worker never receives it (see
[Keeping the key safe](#keeping-the-key-safe)).

Each course keeps up to 20 sources (official docs, open textbooks) proposed by the tutor
and edited by the learner. Every tutor request enables Gemini's URL context tool, so the
tutor reads those pages each turn, cites them inline, and marks anything outside them as
"(not in your sources)".

A new course's outline (topic, skill names and sources the tutor could read, never
conversation text) joins a searchable catalog on the home page that anyone can start
from. "Keep private" keeps a course out. Gemini checks each topic on the learner's key
before it is listed, and the owner removes entries at `/admin` with the `ADMIN_TOKEN`
secret.

Progress is stored local-first in IndexedDB and synced to one SQLite-backed Durable
Object per learner, with no accounts:

- A service worker (`public/sw.js`) caches the app shell for offline use; answers typed
  offline are queued and sent to the tutor on reconnect.
- The browser keeps its learner ID beside its local copy and reattaches if cookies are
  cleared. Settings shows a **progress code** that restores everything after clearing all
  browser data, or brings it to another device.
- Newest edit wins per course and profile; a delete on any device wins; "Delete all my
  progress" reaches every device on its next sync.

The site runs on a Cloudflare Worker with static assets; only `/api/*` runs the Worker.

## Paying with Google AI Pro or Ultra credits

Google AI Pro and Ultra include monthly Google Cloud credits for the Gemini API ($10 on
Pro, $40 or $100 on Ultra, each grant valid 12 months). The key dialog walks through it:

1. In [Google AI Studio](https://aistudio.google.com), signed in as the main subscriber,
   click **Claim monthly credits**.
2. Keep the **Default Gemini Project**, click **Set up billing** and buy the $5 Prepay
   minimum. Credits are spent first, but the paid balance must stay above $0 or they pause.
3. **Redeem and Continue** with **Auto-apply future credits** on.
4. Copy that project's key from [API keys](https://aistudio.google.com/api-keys) into the app.

Family plan members, Google AI Plus and Workspace accounts don't receive these credits.
The app shows an estimated cost per course and per month (list prices: $3 per million
input tokens, $0.15 cached, $15 output including thinking); AI Studio's
[billing page](https://aistudio.google.com/billing) has the real balance.

## Keeping the key safe

- Stored in `localStorage` (or `sessionStorage` when "Remember on this device" is off) for
  this origin only (`src/client/key.ts`); `src/client/gemini.ts` sends it only to
  `generativelanguage.googleapis.com`, with `credentials: "omit"` and only the site's
  origin as Referer.
- No third-party or runtime npm code ships to the page. The CSP allows scripts from this
  origin only, network calls to this origin and Google only, and enforces Trusted Types,
  so the browser refuses any HTML or script injection sink. Model text is built into DOM
  nodes, never parsed as HTML.
- The key is never prefilled into a form or shown; the app shows its last four characters.
- What it cannot protect against: a malicious browser extension, or someone using the same
  unlocked browser. Limit the blast radius with an AI Studio
  [monthly spend cap](https://aistudio.google.com/spend), and in Google Cloud restrict the
  key to the Generative Language API and the website `https://learn.ferdousbhai.com/*`.

## Develop

```sh
pnpm install
pnpm dev          # http://localhost:5173
pnpm check        # types + tests
pnpm build && pnpm exec vp preview --port 8789 --host 127.0.0.1   # production build on :8789, leave running for pnpm e2e
pnpm e2e          # headless browser checks, Gemini faked (BASE=https://learn.ferdousbhai.com for production)
pnpm deploy       # learn.ferdousbhai.com
```
