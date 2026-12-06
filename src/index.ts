import { Learner, MAX_COURSE_BYTES, MAX_PROFILE_BYTES } from "./learner.ts";

export { Learner };

// Learners are anonymous: a random id in an HttpOnly cookie names their Durable Object.
// The Gemini API key never reaches this Worker; the page talks to Google directly.
const COOKIE = "la_learner";
const ID = /^[A-Za-z0-9_-]{8,64}$/;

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
		const courseMatch = path.match(/^\/api\/courses\/([A-Za-z0-9_-]{8,64})$/);

		if (path === "/api/state" && request.method === "GET") return json(await learner.state(), 200, extra);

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
			await learner.forgetEverything();
			return json({ ok: true }, 200, extra);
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
				let course: { id?: unknown; topic?: unknown; progress?: unknown };
				try {
					course = JSON.parse(body);
				} catch {
					return json({ error: "bad JSON" }, 400, extra);
				}
				if (course.id !== courseId || typeof course.topic !== "string")
					return json({ error: "bad course" }, 400, extra);
				const progress = typeof course.progress === "number" ? Math.max(0, Math.min(1, course.progress)) : 0;
				const result = await learner.saveCourse(courseId, course.topic.slice(0, 200), progress, body);
				return result === "ok" ? json({ ok: true }, 200, extra) : json({ error: "too many courses" }, 409, extra);
			}
		}

		return json({ error: "not found" }, 404, extra);
	},
} satisfies ExportedHandler<Env>;
