// Shared helpers for the headless browser checks. Gemini is faked, so no key or money is needed.
import { chromium } from "playwright";

export const BASE = process.env.BASE ?? process.argv[2] ?? "http://127.0.0.1:8789";
/** Whether the checks run against a local server, whose catalog they may write to. */
export const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(BASE);

export function launch() {
	// Headless only: these checks never open a window.
	return chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
}

export const skillmap = (topic, skills, phase = "learning") =>
	"\n\n```skillmap\n" + JSON.stringify({ topic, phase, target: 4, skills }) + "\n```";

export const sources = (urls) => "\n\n```sources\n" + JSON.stringify(urls) + "\n```";

/** Fakes Gemini: GET checks the key, POST streams the next canned reply as two SSE chunks. As URL context would, it
 * reports reading each source the system instruction lists, and failing on one whose URL says "broken". */
export function fakeGemini(replies, seen = { calls: 0, bodies: [], keys: [], referers: [], cookies: [] }) {
	return {
		seen,
		async handler(route) {
			const req = route.request();
			const h = await req.allHeaders();
			seen.keys.push(h["x-goog-api-key"]);
			seen.referers.push(h["referer"] ?? "(none)");
			if (h["cookie"]) seen.cookies.push(h["cookie"]);
			if (req.method() === "GET")
				return route.fulfill({ status: 200, contentType: "application/json", body: '{"name":"models/gemini-4-neon"}' });
			// The catalog's topic check: one plain generateContent call, answered yes unless the topic says "private".
			if (!req.url().includes(":streamGenerateContent")) {
				const asked = JSON.stringify(req.postDataJSON());
				seen.checks = (seen.checks ?? 0) + 1;
				// Never yes against a deployed site: a check must not put test courses in its real catalog.
				const listable = LOCAL && !asked.includes("Private");
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ listable }) }] } }], usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 5 } }),
				});
			}
			seen.bodies.push(req.postDataJSON());
			const text = replies(seen.calls++);
			const half = Math.floor(text.length / 2);
			const system = seen.bodies.at(-1)?.systemInstruction?.parts?.[0]?.text ?? "";
			const urlMetadata = [...system.matchAll(/^- (https?:\/\/\S+)$/gm)].map((m) => ({
				retrievedUrl: m[1],
				urlRetrievalStatus: m[1].includes("broken") ? "URL_RETRIEVAL_STATUS_ERROR" : "URL_RETRIEVAL_STATUS_SUCCESS",
			}));
			const chunk = (t, last) =>
				"data: " +
				JSON.stringify({
					candidates: [
						{
							content: { role: "model", parts: [last ? { text: t, thoughtSignature: `sig${seen.calls}` } : { text: t }] },
							...(last ? { finishReason: "STOP", ...(urlMetadata.length ? { urlContextMetadata: { urlMetadata } } : {}) } : {}),
						},
					],
					...(last ? { usageMetadata: { promptTokenCount: 1320, candidatesTokenCount: 200, thoughtsTokenCount: 550 } } : {}),
				}) +
				"\r\n\r\n";
			return route.fulfill({ status: 200, contentType: "text/event-stream", body: chunk(text.slice(0, half)) + chunk(text.slice(half), true) });
		},
	};
}

export function check(results, failures) {
	console.log(JSON.stringify(results, null, 1));
	if (failures.length) {
		console.error("FAILED:\n- " + failures.join("\n- "));
		process.exitCode = 1;
	} else console.log("all checks passed");
}
