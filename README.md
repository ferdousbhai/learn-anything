# Learn Anything

A Socratic tutor for any topic, live at https://learn.ferdousbhai.com.

Type what you want to get good at. The tutor asks a few questions to place you, draws a
skill map (levels 0 to 5 per subskill), then teaches by questioning until every subskill
reaches 4/5 (or 5/5 if you ask for full mastery). Streaks, XP, a daily goal and level-ups
keep you coming back.

## How it works

- **Tutor**: Google's Gemini 4 Neon with `thinkingLevel: high`, prompted with
  [`src/client/tutor-prompt.md`](src/client/tutor-prompt.md), adapted from Jane Street's
  [`socratic-tutor`](https://github.com/janestreet/agent_skills) skill (MIT, see
  [NOTICE.md](NOTICE.md)).
- **Sources, not memory**: each course keeps up to 20 sources (official docs, open
  textbooks). The tutor proposes them and the learner edits the list; every request turns
  on Gemini's URL context tool, so the tutor reads them each turn, cites them inline, and
  marks what they do not cover as "(not in your sources)".
- **Shared courses**: a new course's outline (its topic, its skills' names and the sources
  the tutor could read, never what anyone wrote) joins a catalog on the home page that
  anyone can search and start from. "Keep private" keeps a course out. Gemini checks each
  topic on the learner's key before it is listed, and the owner removes entries at
  `/admin` with the `ADMIN_TOKEN` secret.
- **Your key, your browser**: learners bring their own Gemini API key. It is kept in the
  browser (localStorage, or sessionStorage if "Remember on this device" is off) and sent
  only to `generativelanguage.googleapis.com`. The Worker never receives it.
- **Progress**: local-first. Everything is saved in the browser's IndexedDB first, then
  synced to one SQLite-backed Durable Object per learner. No accounts.
  - Works offline: a service worker (`public/sw.js`) caches the page; answers typed
    offline are queued and sent to the tutor on reconnect.
  - Survives cleared cookies: the browser keeps its learner id beside its local copy and
    reattaches. Settings shows a **progress code** that restores everything after clearing
    all browser data, or brings it to another device.
  - Newest edit wins per course; a delete on any device wins; "Delete all my progress"
    reaches every device on its next sync.
- **Hosting**: a Cloudflare Worker with static assets. Only `/api/*` runs the Worker.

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
  this origin only; read by `src/client/gemini.ts` and sent only to Google, with
  `credentials: "omit"` and only the site's origin as Referer.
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
