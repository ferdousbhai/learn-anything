import { Catalog, cleanOutline, keyOf } from "./catalog.ts";
import { Learner, MAX_COURSE_BYTES, MAX_PROFILE_BYTES } from "./learner.ts";

export { Catalog, Learner };

const MAX_OUTLINE_BYTES = 20_000;
const KEY = /^[0-9a-f]{16}$/;

/** Whether the request carries the owner's admin token (the ADMIN_TOKEN secret), compared in constant time. */
function isOwner(request: Request, env: Env): boolean {
	const token = env.ADMIN_TOKEN;
	const given = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
	if (!token || !given) return false;
	const [a, b] = [new TextEncoder().encode(given), new TextEncoder().encode(token)];
	return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}

// Learners are anonymous: a random id in an HttpOnly cookie names their Durable Object.
// The Gemini API key never reaches this Worker; the page talks to Google directly.
const COOKIE = "la_learner";
const ID = /^[A-Za-z0-9_-]{8,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
			"x-content-type-options": "nosniff",
			...headers,
		},
	});

function learnerId(request: Request): string | null {
	const match = request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
	return match && ID.test(match[1]) ? match[1] : null;
}

function setCookie(id: string): string {
	return `${COOKIE}=${id}; Path=/api; Max-Age=34560000; HttpOnly; Secure; SameSite=Strict`;
}

async function readBody(request: Request, limit: number): Promise<string | null> {
	const text = await request.text();
	return new TextEncoder().encode(text).length <= limit ? text : null;
}

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url);
		if (!url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });

		// Writes must come from this site's own page.
		if (request.method !== "GET") {
			const origin = request.headers.get("origin");
			if (origin !== url.origin) return json({ error: "cross-site request" }, 403);
			if (!request.headers.get("content-type")?.startsWith("application/json") && request.method !== "DELETE")
				return json({ error: "expected JSON" }, 415);
		}

		let id = learnerId(request);
		const extra: Record<string, string> = {};
		if (!id) {
			id = crypto.randomUUID();
			extra["set-cookie"] = setCookie(id);
		}

		const { success } = await env.API_RATE_LIMITER.limit({ key: id });
		if (!success) return json({ error: "slow down" }, 429, extra);

		const learner = ctx.exports.Learner.getByName(id);
		const path = url.pathname;
		const catalog = ctx.exports.Catalog.getByName("catalog");
		const entryMatch = path.match(/^\/api\/catalog\/([0-9a-f]+)$/);

		// The shared catalog: outlines only (catalog.ts). Anyone lists and reads it; a learner adds their course's
		// outline; only the owner removes an entry.
		if (path === "/api/catalog" && request.method === "GET")
			return json({ entries: await catalog.list((url.searchParams.get("q") ?? "").slice(0, 120)) }, 200, extra);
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
			const result = await catalog.publish(key, id, outline);
			return result === "ok" ? json({ ok: true, key }, 200, extra) : json({ error: "removed" }, 410, extra);
		}
		if (entryMatch && KEY.test(entryMatch[1])) {
			if (request.method === "GET") {
				const entry = await catalog.get(entryMatch[1]);
				return entry ? json(entry, 200, extra) : json({ error: "not found" }, 404, extra);
			}
			if (request.method === "DELETE") {
				if (!isOwner(request, env)) return json({ error: "not allowed" }, 403, extra);
				await catalog.remove(entryMatch[1]);
				return json({ ok: true }, 200, extra);
			}
		}
		if (path === "/api/admin" && request.method === "GET")
			return isOwner(request, env) ? json({ ok: true }, 200, extra) : json({ error: "not allowed" }, 403, extra);
		const courseMatch = path.match(/^\/api\/courses\/([A-Za-z0-9_-]{8,64})$/);

		// The page keeps its learner id beside its local copy, so a browser whose cookies were
		// cleared (or another device given the progress code) can reattach to the same progress.
		if (path === "/api/state" && request.method === "GET")
			return json(Object.assign({ learner: id }, await learner.state()), 200, extra);

		if (path === "/api/restore" && request.method === "POST") {
			let code: unknown;
			try {
				code = ((await request.json()) as { code?: unknown }).code;
			} catch {
				return json({ error: "bad JSON" }, 400, extra);
			}
			if (typeof code !== "string" || !UUID.test(code.trim().toLowerCase()))
				return json({ error: "That is not a progress code." }, 400, extra);
			const restored = code.trim().toLowerCase();
			const state = await ctx.exports.Learner.getByName(restored).state();
			return json(Object.assign({ learner: restored }, state), 200, { "set-cookie": setCookie(restored) });
		}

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

		if (path === "/api/forget" && request.method === "POST") {
			return json({ ok: true, epoch: await learner.forgetEverything() }, 200, extra);
		}

		if (courseMatch) {
			const courseId = courseMatch[1];
			if (request.method === "GET") {
				const data = await learner.course(courseId);
				return data
					? new Response(data, { headers: { "content-type": "application/json", "cache-control": "no-store", ...extra } })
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

		return json({ error: "not found" }, 404, extra);
	},
} satisfies ExportedHandler<Env>;
