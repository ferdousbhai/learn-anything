// The browser talks to Google's Gemini API directly with the learner's own key.
// The key is never sent to this site's server.

export const MODEL = "gemini-4-neon";
const API = "https://generativelanguage.googleapis.com/v1beta/models";

export type Part = { text?: string; thoughtSignature?: string };
export type Content = { role: "user" | "model"; parts: Part[] };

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
	const res = await fetch(`${API}/${MODEL}`, { headers: { "x-goog-api-key": key } });
	if (!res.ok) throw await errorOf(res);
}

/** Streams one tutor reply. Calls onText with the whole text so far. */
export async function streamReply(
	key: string,
	system: string,
	contents: Content[],
	onText: (text: string) => void,
	signal: AbortSignal,
): Promise<Content> {
	const res = await fetch(`${API}/${MODEL}:streamGenerateContent?alt=sse`, {
		method: "POST",
		headers: { "content-type": "application/json", "x-goog-api-key": key },
		body: JSON.stringify({
			systemInstruction: { parts: [{ text: system }] },
			contents,
			generationConfig: { thinkingConfig: { thinkingLevel: "high" } },
		}),
		signal,
	});
	if (!res.ok || !res.body) throw await errorOf(res);

	let text = "";
	let signature: string | undefined;
	let finish: string | undefined;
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
			for (const part of candidate?.content?.parts ?? []) {
				if (part.thought) continue;
				if (part.text) text += part.text;
				if (part.thoughtSignature) signature = part.thoughtSignature;
			}
			if (candidate?.finishReason) finish = candidate.finishReason;
			onText(text);
		}
	}
	if (!text.trim()) {
		throw new GeminiError(
			finish && finish !== "STOP" ? `Gemini stopped early (${finish}). Try rephrasing.` : "Gemini sent an empty reply.",
			502,
		);
	}
	return { role: "model", parts: [signature ? { text, thoughtSignature: signature } : { text }] };
}
