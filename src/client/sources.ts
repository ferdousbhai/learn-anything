// A course's sources: the pages the tutor teaches from, read every turn by Gemini's URL context tool, so that what
// it teaches comes from them and not from the model's memory. The tutor proposes them in a fenced `sources` block
// (tutor-prompt.md); the learner adds and removes them; Gemini says which it could read.

export type SourceStatus = "unread" | "read" | "failed";
export type Source = { url: string; status: SourceStatus; by: "tutor" | "learner" };

/** URL context reads at most 20 URLs a request. */
export const MAX_SOURCES = 20;
/** How many the tutor may propose at once. */
const MAX_PROPOSED = 5;

const BLOCK = /```sources\s*\n([\s\S]*?)```/g;

/** An http(s) URL as it will be compared and sent, or null. */
export function cleanUrl(raw: unknown): string | null {
	if (typeof raw !== "string" || raw.length > 2000) return null;
	try {
		const url = new URL(raw.trim());
		if (url.protocol !== "https:" && url.protocol !== "http:") return null;
		url.hash = "";
		return url.href;
	} catch {
		return null;
	}
}

/** The URLs proposed in a reply's `sources` blocks. */
export function parseSources(text: string): string[] {
	const found: string[] = [];
	for (const m of text.matchAll(BLOCK)) {
		try {
			const raw = JSON.parse(m[1]);
			for (const item of Array.isArray(raw) ? raw : []) {
				const url = cleanUrl(typeof item === "string" ? item : item?.url);
				if (url && !found.includes(url)) found.push(url);
			}
		} catch {
			// A malformed block proposes nothing.
		}
	}
	return found.slice(0, MAX_PROPOSED);
}

/** The list with new URLs added, unread, up to the limit; one already there stays as it is. */
export function addSources(list: Source[], urls: string[], by: Source["by"]): Source[] {
	const out = [...list];
	for (const url of urls) {
		if (out.length >= MAX_SOURCES) break;
		if (!out.some((s) => s.url === url)) out.push({ url, status: "unread", by });
	}
	return out;
}

/** The sources the tutor is sent: every one but those Gemini could not read. */
export function usable(list: Source[]): Source[] {
	return list.filter((s) => s.status !== "failed");
}

/** The system prompt's section naming the course's sources. */
export function sourcesSection(list: Source[]): string {
	const sent = usable(list);
	if (!sent.length) {
		return "## This course's sources\n\nNone yet. Propose some in a `sources` block before you teach anything that needs them.";
	}
	return `## This course's sources\n\nRead these with URL context and teach from them:\n\n${sent.map((s) => `- ${s.url}`).join("\n")}`;
}

/** What Gemini's URL context said it read (`urlContextMetadata.urlMetadata`), applied to the list. */
export function applyRetrieval(list: Source[], metadata: unknown): Source[] {
	const read = new Map<string, SourceStatus>();
	for (const item of Array.isArray(metadata) ? metadata : []) {
		const url = cleanUrl(item?.retrievedUrl);
		const status = String(item?.urlRetrievalStatus ?? "");
		if (url) read.set(url, status === "URL_RETRIEVAL_STATUS_SUCCESS" ? "read" : "failed");
	}
	return list.map((s) => (read.has(s.url) ? { ...s, status: read.get(s.url)! } : s));
}

/** A source's name for a person: its host and path, without the scheme. */
export function shortName(url: string): string {
	const u = new URL(url);
	const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
	const name = u.host.replace(/^www\./, "") + path;
	return name.length > 60 ? `${name.slice(0, 57)}…` : name;
}
