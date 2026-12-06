import type { Content } from "./gemini.ts";
import type { SkillMap } from "./skillmap.ts";

export type Course = {
	id: string;
	topic: string;
	mastery: boolean;
	createdAt: number;
	updatedAt: number;
	progress: number;
	map: SkillMap | null;
	contents: Content[];
	/** Estimated Gemini spend on this course, in USD. */
	spent?: number;
};

export type CourseSummary = { id: string; topic: string; progress: number; updatedAt: number };

export type Profile = {
	xp: number;
	streak: number;
	best: number;
	lastDay: string;
	today: string;
	answersToday: number;
	goal: number;
	/** Estimated Gemini spend per calendar month ("2026-12"), in USD. */
	spend?: Record<string, number>;
};

export const freshProfile = (): Profile => ({
	xp: 0,
	streak: 0,
	best: 0,
	lastDay: "",
	today: dayOf(new Date()),
	answersToday: 0,
	goal: 10,
});

/** The learner's local calendar day, so streaks follow their own clock. */
export function dayOf(d: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Rolls the daily counter over and breaks a streak that missed a day. */
export function settle(p: Profile, now = new Date()): Profile {
	const today = dayOf(now);
	const yesterday = dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
	const next = { ...p };
	if (next.today !== today) {
		next.today = today;
		next.answersToday = 0;
	}
	if (next.lastDay && next.lastDay !== today && next.lastDay !== yesterday) next.streak = 0;
	return next;
}

export function addSpend(p: Profile, usd: number, now = new Date()): void {
	const month = dayOf(now).slice(0, 7);
	p.spend = { [month]: (p.spend?.[month] ?? 0) + usd };
}

export const monthSpend = (p: Profile, now = new Date()) => p.spend?.[dayOf(now).slice(0, 7)] ?? 0;

/** Records one answered question. */
export function recordAnswer(p: Profile, now = new Date()): Profile {
	const next = settle(p, now);
	const today = dayOf(now);
	if (next.lastDay !== today) {
		next.streak += 1;
		next.lastDay = today;
	}
	next.best = Math.max(next.best, next.streak);
	next.answersToday += 1;
	next.xp += 10;
	return next;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, {
		...init,
		credentials: "same-origin",
		headers: init?.body ? { "content-type": "application/json" } : undefined,
	});
	if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
	return res.json() as Promise<T>;
}

export const api = {
	state: () => call<{ profile: Profile | null; courses: CourseSummary[] }>("/api/state"),
	course: (id: string) => call<Course>(`/api/courses/${id}`),
	saveCourse: (c: Course) => call(`/api/courses/${c.id}`, { method: "PUT", body: JSON.stringify(c) }),
	deleteCourse: (id: string) => call(`/api/courses/${id}`, { method: "DELETE" }),
	saveProfile: (p: Profile) => call("/api/profile", { method: "PUT", body: JSON.stringify(p) }),
	forget: () => call("/api/forget", { method: "POST", body: "{}" }),
};
