export type Skill = { name: string; level: number; focus: boolean };
export type Phase = "diagnostic" | "learning" | "assessment" | "complete";
export type SkillMap = { topic: string; phase: Phase; target: number; skills: Skill[] };

const BLOCK = /```skillmap\s*\n([\s\S]*?)```/g;
const PHASES: Phase[] = ["diagnostic", "learning", "assessment", "complete"];

/** The app's own blocks in a reply: the skill map, and the sources it proposes (sources.ts). */
const APP_BLOCK = /```(?:skillmap|sources)\s*\n[\s\S]*?```/g;

/** The visible text, with the app's blocks removed (including one still streaming in). */
export function visibleText(text: string): string {
	const done = text.replace(APP_BLOCK, "");
	const open = done.search(/```(?:skillmap|sources)/);
	return (open === -1 ? done : done.slice(0, open)).trimEnd();
}

/** The last valid skillmap block in a message, if any. */
export function parseSkillMap(text: string): SkillMap | null {
	let found: SkillMap | null = null;
	for (const m of text.matchAll(BLOCK)) {
		try {
			const raw = JSON.parse(m[1]);
			if (!Array.isArray(raw?.skills) || !raw.skills.length) continue;
			const target = raw.target === 5 ? 5 : 4;
			found = {
				topic: String(raw.topic ?? "").slice(0, 200),
				phase: PHASES.includes(raw.phase) ? raw.phase : "learning",
				target,
				skills: raw.skills.slice(0, 20).map((s: Partial<Skill>) => ({
					name: String(s?.name ?? "?").slice(0, 60),
					level: Math.max(0, Math.min(5, Math.round(Number(s?.level) || 0))),
					focus: s?.focus === true,
				})),
			};
		} catch {
			// A malformed block is ignored; the previous map stays.
		}
	}
	return found;
}

export function progressOf(map: SkillMap | null): number {
	if (!map) return 0;
	if (map.phase === "complete") return 1;
	const total = map.skills.length * map.target;
	const have = map.skills.reduce((sum, s) => sum + Math.min(s.level, map.target), 0);
	return total ? have / total : 0;
}

/** Skills whose level went up between two maps, matched by name. */
export function levelUps(before: SkillMap | null, after: SkillMap): { name: string; from: number; to: number }[] {
	if (!before || after.phase === "diagnostic" || before.phase === "diagnostic") return [];
	const old = new Map(before.skills.map((s) => [s.name, s.level]));
	return after.skills
		.filter((s) => old.has(s.name) && s.level > (old.get(s.name) ?? 0))
		.map((s) => ({ name: s.name, from: old.get(s.name) ?? 0, to: s.level }));
}
