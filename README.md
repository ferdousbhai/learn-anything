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
- **Your key, your browser**: learners bring their own Gemini API key. It is kept in the
  browser (localStorage, or sessionStorage if "Remember on this device" is off) and sent
  only to `generativelanguage.googleapis.com`. The Worker never receives it.
- **Progress**: one SQLite-backed Durable Object per learner, named by a random id in an
  HttpOnly cookie. No accounts. Settings has "Delete all my progress".
- **Hosting**: a Cloudflare Worker with static assets. Only `/api/*` runs the Worker.

## Getting a key

Create one at https://aistudio.google.com/apikey. Gemini 4 Neon is on the paid tier, so
the key's project needs billing. Google AI Pro and Ultra subscribers get monthly Google
Cloud credits they can claim in AI Studio and spend on the Gemini API.

To limit what a leaked key could do, restrict it in Google Cloud Console to the Generative
Language API and to the website `https://learn.ferdousbhai.com/*`.

## Develop

```sh
pnpm install
pnpm dev          # http://localhost:5173
pnpm check        # types + tests
pnpm deploy       # learn.ferdousbhai.com
```
