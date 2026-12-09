import { expect, it } from "vite-plus/test";
import { visibleText } from "../src/client/skillmap.ts";
import { addSources, applyRetrieval, MAX_SOURCES, parseSources, sourcesSection, usable } from "../src/client/sources.ts";

const reply = `Let's start from the reference.

**What does a base case do?**

\`\`\`sources
["https://docs.python.org/3/tutorial/controlflow.html#defining-functions", "javascript:alert(1)", "https://docs.python.org/3/tutorial/controlflow.html#defining-functions", {"url": "https://en.wikipedia.org/wiki/Recursion_(computer_science)"}]
\`\`\``;

it("reads proposed sources, keeps only http(s) and drops duplicates", () => {
	expect(parseSources(reply)).toEqual([
		"https://docs.python.org/3/tutorial/controlflow.html",
		"https://en.wikipedia.org/wiki/Recursion_(computer_science)",
	]);
	expect(parseSources("```sources\nnot json\n```")).toEqual([]);
	expect(parseSources("no block")).toEqual([]);
});

it("hides a sources block, even half-streamed, as it hides the skill map", () => {
	expect(visibleText(reply)).toBe("Let's start from the reference.\n\n**What does a base case do?**");
	expect(visibleText('Question?\n\n```sources\n["https://')).toBe("Question?");
	expect(visibleText("A\n\n```sources\n[]\n```\n\nB\n\n```skillmap\n{")).toBe("A\n\n\n\nB");
});

it("adds up to the limit and keeps what is already there", () => {
	const one = addSources([], ["https://a.example/"], "tutor");
	expect(addSources(one, ["https://a.example/"], "learner")).toEqual(one);
	const many = Array.from({ length: 30 }, (_, i) => `https://s${i}.example/`);
	expect(addSources([], many, "learner")).toHaveLength(MAX_SOURCES);
});

it("marks what Gemini read and leaves out what it could not", () => {
	const list = addSources([], ["https://a.example/", "https://b.example/", "https://c.example/"], "tutor");
	const after = applyRetrieval(list, [
		{ retrievedUrl: "https://a.example/", urlRetrievalStatus: "URL_RETRIEVAL_STATUS_SUCCESS" },
		{ retrievedUrl: "https://b.example/", urlRetrievalStatus: "URL_RETRIEVAL_STATUS_ERROR" },
	]);
	expect(after.map((s) => s.status)).toEqual(["read", "failed", "unread"]);
	expect(usable(after).map((s) => s.url)).toEqual(["https://a.example/", "https://c.example/"]);
	expect(sourcesSection(after)).toContain("- https://c.example/");
	expect(sourcesSection(after)).not.toContain("b.example");
	expect(sourcesSection([])).toContain("None yet");
});
