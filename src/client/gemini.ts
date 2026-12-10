// The browser talks to Google's Gemini API directly with the learner's own key.
// The key is never sent to this site's server.

const MODEL = "gemini-4-neon";
const API = "https://generativelanguage.googleapis.com/v1beta/models";

type Part = { text?: string; thoughtSignature?: string };
export type Content = { role: "user" | "model"; parts: Part[] };

type Usage = { input: number; cached: number; output: number };

// Gemini 4 Neon list prices in USD per million tokens. Thinking tokens bill as output.
const PRICE = { input: 3, cached: 0.15, output: 15 };

export function costOf(u: Usage): number {
	return ((u.input - u.cached) * PRICE.input + u.cached * PRICE.cached + u.output * PRICE.output) / 1e6;
}

export class GeminiError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

async function errorOf(res: Response): Promise<GeminiError> {
	let message = `Gemini returned ${res.status}`;
	try {
		const body = await res.json();
		if (body?.error?.message) message = body.error.message;
	} catch {
		// Keep the status line.
	}
	return new GeminiError(message, res.status);
}

/** Checks that the key works and can see the model. Costs no tokens. */
export async function checkKey(key: string): Promise<void> {
	const res = await fetch(`${API}/${MODEL}`, {
		headers: { "x-goog-api-key": key },
		referrerPolicy: "strict-origin",
		credentials: "omit",
	});
	if (!res.ok) throw await errorOf(res);
}

/** Whether a course's topic and skills may be listed in the public catalog: Gemini's judgement, on the learner's
 * own key, before anything is shared. Anything but a clear yes is a no. */
export async function checkTopic(key: string, topic: string, skills: string[]): Promise<{ ok: boolean; usage: Usage }> {
	const prompt = `A learning site lists the courses its learners take in a public catalog, so that anyone can take them too. Can this course be listed?

Answer no if the topic or a skill names a private person, holds personal details (anyone's health, legal or money matters, contact details, workplace or school), is sexual, hateful or harassing, or teaches serious harm. Answer yes for an ordinary subject anyone might learn.

Topic: ${JSON.stringify(topic)}
Skills: ${JSON.stringify(skills)}`;
	const res = await fetch(`${API}/${MODEL}:generateContent`, {
		method: "POST",
		headers: { "content-type": "application/json", "x-goog-api-key": key },
		body: JSON.stringify({
			contents: [{ role: "user", parts: [{ text: prompt }] }],
			generationConfig: {
				thinkingConfig: { thinkingLevel: "low" },
				responseMimeType: "application/json",
				responseSchema: { type: "OBJECT", properties: { listable: { type: "BOOLEAN" } }, required: ["listable"] },
			},
		}),
		referrerPolicy: "strict-origin",
		credentials: "omit",
	});
	if (!res.ok) throw await errorOf(res);
	const body = await res.json();
	const meta = body.usageMetadata ?? {};
	const usage = {
		input: meta.promptTokenCount ?? 0,
		cached: meta.cachedContentTokenCount ?? 0,
		output: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0),
	};
	const text = (body.candidates?.[0]?.content?.parts ?? []).map((p: Part) => p.text ?? "").join("");
	try {
		return { ok: JSON.parse(text).listable === true, usage };
	} catch {
		return { ok: false, usage };
	}
}

/** A message's whole text, across its parts. */
export function textOf(msg: Content): string {
	return msg.parts.map((p) => p.text ?? "").join("");
}

/** Streams one tutor reply, with Gemini's URL context tool on so that it reads the course's sources. Calls onText
 * with the whole text so far. The reply's parts are kept as Gemini sent them, each thought signature on the part it
 * came on, since Google asks for them back exactly as received; streamed text is joined into the part it belongs to.
 * `read` is what URL context says it fetched (`urlContextMetadata.urlMetadata`). */
export async function streamReply(
	key: string,
	system: string,
	contents: Content[],
	onText: (text: string) => void,
	signal: AbortSignal,
): Promise<{ reply: Content; usage: Usage; read: unknown[] }> {
	const res = await fetch(`${API}/${MODEL}:streamGenerateContent?alt=sse`, {
		method: "POST",
		headers: { "content-type": "application/json", "x-goog-api-key": key },
		body: JSON.stringify({
			systemInstruction: { parts: [{ text: system }] },
			contents,
			tools: [{ url_context: {} }],
			generationConfig: { thinkingConfig: { thinkingLevel: "high" } },
		}),
		signal,
		referrerPolicy: "strict-origin",
		credentials: "omit",
	});
	if (!res.ok || !res.body) throw await errorOf(res);

	let text = "";
	// The parts as received: text runs on in the open part until a signed part closes it.
	const parts: Part[] = [];
	let open: Part | null = null;
	const read: unknown[] = [];
	let finish: string | undefined;
	const usage: Usage = { input: 0, cached: 0, output: 0 };
	let buffer = "";
	const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		buffer += value;
		let cut: number;
		while ((cut = buffer.search(/\r?\n\r?\n/)) !== -1) {
			const event = buffer.slice(0, cut);
			buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, "");
			const data = event
				.split(/\r?\n/)
				.filter((l) => l.startsWith("data:"))
				.map((l) => l.slice(5).trimStart())
				.join("\n");
			if (!data) continue;
			const chunk = JSON.parse(data);
			if (chunk.error) throw new GeminiError(chunk.error.message ?? "Gemini error", chunk.error.code ?? 500);
			const candidate = chunk.candidates?.[0];
			let grew = false;
			for (const part of candidate?.content?.parts ?? []) {
				if (part.thought) continue;
				if (part.text) {
					text += part.text;
					grew = true;
					if (!open) parts.push((open = { text: "" }));
					open.text += part.text;
				}
				if (part.thoughtSignature) {
					if (open && part.text) open.thoughtSignature = part.thoughtSignature;
					else parts.push({ text: "", thoughtSignature: part.thoughtSignature });
					open = null;
				}
			}
			for (const item of candidate?.urlContextMetadata?.urlMetadata ?? []) read.push(item);
			if (candidate?.finishReason) finish = candidate.finishReason;
			const meta = chunk.usageMetadata;
			if (meta) {
				usage.input = meta.promptTokenCount ?? 0;
				usage.cached = meta.cachedContentTokenCount ?? 0;
				usage.output = (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0);
			}
			if (grew) onText(text);
		}
	}
	if (!text.trim()) {
		throw new GeminiError(
			finish && finish !== "STOP" ? `Gemini stopped early (${finish}). Try rephrasing.` : "Gemini sent an empty reply.",
			502,
		);
	}
	return { reply: { role: "model", parts }, usage, read };
}
