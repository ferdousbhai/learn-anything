import type { Content } from "./gemini.ts";
import type { SkillMap } from "./skillmap.ts";
import type { Source } from "./sources.ts";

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
	/** What the tutor teaches from (sources.ts); absent on a course made before there were any. */
	sources?: Source[];
	/** Whether its outline goes to the shared catalog: "pending" until Gemini has checked the topic, then "shared" or
	 * "declined"; "private" when the learner kept it out. Absent on a course made before the catalog: never shared. */
	share?: "pending" | "shared" | "declined" | "private";
	/** The outline last sent to the catalog, so an unchanged one is not sent again. */
	sharedAs?: string;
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
	/** When this profile last changed, for merging copies from several devices. */
	updatedAt?: number;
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
