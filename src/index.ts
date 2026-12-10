import { Catalog, cleanOutline, keyOf } from "./catalog.ts";
import { Learner, MAX_COURSE_BYTES, MAX_PROFILE_BYTES } from "./learner.ts";

export { Catalog, Learner };

const MAX_OUTLINE_BYTES = 20_000;
const MAX_RESTORE_BYTES = 1_024;
const COOKIE = "la_learner";
const COOKIE_RE = /(?:^|;\s*)la_learner=([A-Za-z0-9_-]{8,64})(?=\s*;|$)/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CATALOG_KEY = /^\/api\/catalog\/([0-9a-f]{16})$/;
const COURSE_ID = /^\/api\/courses\/([A-Za-z0-9_-]{8,64})$/;
const encoder = new TextEncoder();

/** Whether the request carries the owner's admin token (the ADMIN_TOKEN secret), compared in constant time. */
function isOwner(request: Request, env: Env): boolean {
	const token = env.ADMIN_TOKEN;
	const given = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
	if (!token || !given) return false;
	const a = encoder.encode(given);
	const b = encoder.encode(token);
	return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}

// Learners are anonymous: a random id in an HttpOnly cookie names their Durable Object.
// The Gemini API key never reaches this Worker; the page talks to Google directly.
const JSON_HEADERS = {
	"content-type": "application/json; charset=utf-8",
	"cache-control": "no-store",
	"x-content-type-options": "nosniff",
};

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
	new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });

function learnerId(request: Request): string | null {
	return request.headers.get("cookie")?.match(COOKIE_RE)?.[1] ?? null;
}

function setCookie(id: string): string {
	return `${COOKIE}=${id}; Path=/api; Max-Age=34560000; HttpOnly; Secure; SameSite=Strict`;
}

/** Reads a request body up to `limit` UTF-8 bytes without buffering unbounded input. */
async function readBody(request: Request, limit: number): Promise<string | null> {
	const len = Number(request.headers.get("content-length"));
	if (Number.isFinite(len) && len > limit) return null;
	if (!request.body) return "";
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > limit) {
				await reader.cancel();
				return null;
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(out);
}

/** Serves a public JSON body with a weak ETag so repeat visits revalidate with 304. */
async function cachedJson(request: Request, body: unknown): Promise<Response> {
	const raw = JSON.stringify(body);
	const digest = await crypto.subtle.digest("SHA-256", encoder.encode(raw));
	const etag = `W/"${[...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("")}"`;
	const headers = { ...JSON_HEADERS, "cache-control": "no-cache", etag };
	if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
	return new Response(raw, { headers });
}

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url);
		const path = url.pathname;
		if (!path.startsWith("/api/")) return new Response("Not found", { status: 404 });

		// Writes must come from this site's own page.
		if (request.method !== "GET") {
			const origin = request.headers.get("origin");
			if (origin !== url.origin) return json({ error: "cross-site request" }, 403);
			if (!request.headers.get("content-type")?.startsWith("application/json") && request.method !== "DELETE")
				return json({ error: "expected JSON" }, 415);
		}

		const existingId = learnerId(request);
		const rateKey = existingId ?? request.headers.get("cf-connecting-ip") ?? "anon";
		const { success } = await env.API_RATE_LIMITER.limit({ key: rateKey });
		if (!success) return json({ error: "slow down" }, 429);

		// Public read-only catalog and owner checks never mint a learner cookie, so concurrent
		// startup calls to /api/state and /api/catalog cannot race on Set-Cookie.
		const entryMatch = path.match(CATALOG_KEY);
		if (path === "/api/catalog" && request.method === "GET") {
			const entries = await ctx.exports.Catalog.getByName("catalog").list(url.searchParams.get("q") ?? "");
			return cachedJson(request, { entries });
		}
		if (entryMatch) {
			const catalog = ctx.exports.Catalog.getByName("catalog");
			if (request.method === "GET") {
				const entry = await catalog.get(entryMatch[1]);
				return entry ? cachedJson(request, entry) : json({ error: "not found" }, 404);
			}
			if (request.method === "DELETE") {
				if (!isOwner(request, env)) return json({ error: "not allowed" }, 403);
				await catalog.remove(entryMatch[1]);
				return json({ ok: true });
			}
		}
		if (path === "/api/admin" && request.method === "GET")
			return isOwner(request, env) ? json({ ok: true }) : json({ error: "not allowed" }, 403);

		if (path === "/api/restore" && request.method === "POST") {
			const body = await readBody(request, MAX_RESTORE_BYTES);
			if (body === null) return json({ error: "too large" }, 413);
			let code: unknown;
			try {
				code = (JSON.parse(body) as { code?: unknown }).code;
			} catch {
				return json({ error: "bad JSON" }, 400);
			}
			const restored = typeof code === "string" ? code.trim().toLowerCase() : "";
			if (!UUID.test(restored))
				return json({ error: "That is not a progress code." }, 400);
			const state = await ctx.exports.Learner.getByName(restored).state();
			return json(Object.assign({ learner: restored }, state), 200, { "set-cookie": setCookie(restored) });
		}

		// Learner-scoped routes: mint an anonymous id cookie on first visit.
		let id = existingId;
		const extra: Record<string, string> = {};
		if (!id) {
			id = crypto.randomUUID();
			extra["set-cookie"] = setCookie(id);
		}

		if (path === "/api/catalog" && request.method === "POST") {
			const body = await readBody(request, MAX_OUTLINE_BYTES);
			if (body === null) return json({ error: "too large" }, 413, extra);
			let outline;
			try {
				outline = cleanOutline(JSON.parse(body));
			} catch {
				return json({ error: "bad JSON" }, 400, extra);
			}
			if (!outline) return json({ error: "bad outline" }, 400, extra);
			const key = await keyOf(outline.topic);
			const result = await ctx.exports.Catalog.getByName("catalog").publish(key, id, outline);
			return result === "ok" ? json({ ok: true, key }, 200, extra) : json({ error: "removed" }, 410, extra);
		}

		const learner = ctx.exports.Learner.getByName(id);

		// The page keeps its learner id beside its local copy, so a browser whose cookies were
		// cleared (or another device given the progress code) can reattach to the same progress.
		if (path === "/api/state" && request.method === "GET")
			return json(Object.assign({ learner: id }, await learner.state()), 200, extra);

		if (path === "/api/profile" && request.method === "PUT") {
			const body = await readBody(request, MAX_PROFILE_BYTES);
			if (body === null) return json({ error: "too large" }, 413, extra);
			try {
				JSON.parse(body);
			} catch {
				return json({ error: "bad JSON" }, 400, extra);
			}
			await learner.saveProfile(body);
			return json({ ok: true }, 200, extra);
		}

		if (path === "/api/forget" && request.method === "POST")
			return json({ ok: true, epoch: await learner.forgetEverything() }, 200, extra);

		const courseMatch = path.match(COURSE_ID);
		if (courseMatch) {
			const courseId = courseMatch[1];
			if (request.method === "GET") {
				const data = await learner.course(courseId);
				return data
					? new Response(data, { headers: { ...JSON_HEADERS, ...extra } })
					: json({ error: "not found" }, 404, extra);
			}
			if (request.method === "DELETE") {
				await learner.deleteCourse(courseId);
				return json({ ok: true }, 200, extra);
			}
			if (request.method === "PUT") {
				const body = await readBody(request, MAX_COURSE_BYTES);
				if (body === null) return json({ error: "course too large" }, 413, extra);
				let course: { id?: unknown; topic?: unknown; progress?: unknown; updatedAt?: unknown };
				try {
					course = JSON.parse(body);
				} catch {
					return json({ error: "bad JSON" }, 400, extra);
				}
				if (course.id !== courseId || typeof course.topic !== "string")
					return json({ error: "bad course" }, 400, extra);
				const progress = typeof course.progress === "number" ? Math.max(0, Math.min(1, course.progress)) : 0;
				// The device's own timestamp orders edits, so sync compares like with like.
				const updatedAt =
					typeof course.updatedAt === "number" && Number.isFinite(course.updatedAt)
						? Math.min(course.updatedAt, Date.now() + 86_400_000)
						: Date.now();
				const result = await learner.saveCourse(courseId, course.topic.slice(0, 200), progress, updatedAt, body);
				if (result === "deleted") return json({ error: "deleted" }, 410, extra);
				return result === "ok" ? json({ ok: true }, 200, extra) : json({ error: "too many courses" }, 409, extra);
			}
		}

		return json({ error: "not found" }, 404);
	},
} satisfies ExportedHandler<Env>;
