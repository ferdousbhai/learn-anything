export type Skill = { name: string; level: number; focus: boolean };
export type Phase = "diagnostic" | "learning" | "assessment" | "complete";
export type SkillMap = { topic: string; phase: Phase; target: number; skills: Skill[] };

const BLOCK = /```skillmap\s*\n([\s\S]*?)```/g;
const PHASES: Phase[] = ["diagnostic", "learning", "assessment", "complete"];

/** The visible text, with skillmap blocks removed (including one still streaming in). */
export function visibleText(text: string): string {
	const cut = text.indexOf("```skillmap");
	const head = cut === -1 ? text : text.slice(0, cut);
	const tail = cut === -1 ? "" : text.slice(cut).replace(BLOCK, "");
	return (head + (tail.includes("```skillmap") ? "" : tail)).trimEnd();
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
