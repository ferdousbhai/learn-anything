import { expect, it } from "vite-plus/test";
import { levelUps, parseSkillMap, progressOf, visibleText } from "../src/client/skillmap.ts";
import { freshProfile, recordAnswer, settle } from "../src/client/store.ts";

const reply = `Good. Now a harder one.

**Why does a booster shot help?**

\`\`\`skillmap
{"topic":"Vaccines","phase":"learning","target":4,"skills":[{"name":"Antigens","level":3,"focus":true},{"name":"Memory","level":1,"focus":false}]}
\`\`\``;

it("hides the skillmap block, even half-streamed", () => {
	expect(visibleText(reply)).toBe("Good. Now a harder one.\n\n**Why does a booster shot help?**");
	expect(visibleText('Question?\n\n```skillmap\n{"topic":')).toBe("Question?");
});

it("parses the map and measures progress", () => {
	const map = parseSkillMap(reply)!;
	expect(map.skills).toHaveLength(2);
	expect(progressOf(map)).toBeCloseTo(4 / 8);
	expect(parseSkillMap("no map here")).toBeNull();
	expect(parseSkillMap("```skillmap\nnot json\n```")).toBeNull();
});

it("spots level-ups but not diagnostic placement", () => {
	const before = parseSkillMap(reply)!;
	const after = { ...before, skills: before.skills.map((s) => ({ ...s, level: s.level + 1 })) };
	expect(levelUps(before, after)).toHaveLength(2);
	expect(levelUps({ ...before, phase: "diagnostic" }, after)).toEqual([]);
});

it("counts a streak across days and breaks it after a gap", () => {
	let p = freshProfile();
	p = recordAnswer(p, new Date(2026, 11, 1, 9));
	p = recordAnswer(p, new Date(2026, 11, 1, 22));
	expect(p.streak).toBe(1);
	p = recordAnswer(p, new Date(2026, 11, 2, 8));
	expect(p.streak).toBe(2);
	expect(p.answersToday).toBe(1);
	expect(settle(p, new Date(2026, 11, 4)).streak).toBe(0);
	expect(p.best).toBe(2);
});

it("prices a turn at Gemini 4 Neon list prices", async () => {
	const { costOf } = await import("../src/client/gemini.ts");
	// 1,320 prompt tokens, 750 output+thinking tokens: the first turn measured on the real model.
	expect(costOf({ input: 1320, cached: 0, output: 750 })).toBeCloseTo(0.01521, 5);
	expect(costOf({ input: 10_000, cached: 8_000, output: 0 })).toBeCloseTo(0.0072, 5);
});
