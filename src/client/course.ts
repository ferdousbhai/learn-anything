import "./course.css";
import TUTOR_PROMPT from "./tutor-prompt.md?raw";
import { outlineOf, publish, type Entry } from "./catalog.ts";
import { el, fillBar, finePointer, money, type AppCtx } from "./dom.ts";
import { checkTopic, costOf, GeminiError, streamReply, textOf, type Content } from "./gemini.ts";
import { keyStore } from "./key.ts";
import { renderMarkdown } from "./markdown.ts";
import { levelUps, parseSkillMap, progressOf, visibleText, type SkillMap } from "./skillmap.ts";
import { addSources, applyRetrieval, cleanUrl, MAX_SOURCES, parseSources, shortName, sourcesSection } from "./sources.ts";
import { addSpend, recordAnswer, type Course } from "./store.ts";
import * as sync from "./sync.ts";

// Long courses send only the recent turns; the saved skill map carries the rest.
const HISTORY_LIMIT = 40;

function newId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(12));
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function startCourse(
	ctx: AppCtx,
	topic: string,
	mastery: boolean,
	keepPrivate: boolean,
	from?: Entry,
): Promise<void> {
	const course: Course = {
		id: newId(),
		topic,
		mastery,
		createdAt: Date.now(),
		updatedAt: Date.now(),
		progress: 0,
		map: null,
		sources: from ? addSources([], from.sources, "tutor") : [],
		share: keepPrivate ? "private" : "pending",
		contents: [
			{
				role: "user",
				parts: [
					{
						text:
							`Teach me: ${topic}${mastery ? "\n\nI want full mastery (5/5)." : ""}` +
							(from ? `\n\nOther learners' course on this covered these skills: ${from.skills.join("; ")}. Start from them.` : ""),
					},
				],
			},
		],
	};
	ctx.setOpenCourse(course);
	history.pushState(null, "", `/c/${course.id}`);
	await showCourse(ctx, course.id, true);
}

export async function showCourse(ctx: AppCtx, id: string, fresh = false): Promise<void> {
	const existing = ctx.getOpenCourse();
	let course = existing?.id === id ? existing : null;
	if (!course) {
		ctx.app.replaceChildren(ctx.header(), el("main", { class: "loading" }, "Loading…"));
		try {
			course = await sync.loadCourse(id);
			if (location.pathname !== `/c/${id}`) return;
			if (!course) throw new Error("missing");
		} catch {
			if (location.pathname !== `/c/${id}`) return;
			ctx.app.replaceChildren(
				ctx.header(),
				el(
					"main",
					{ class: "home" },
					el("h1", {}, "Course not found"),
					el(
						"p",
						{ class: "lede" },
						navigator.onLine
							? "It may have been deleted. To bring progress over from another browser, use its progress code in Settings."
							: "You're offline, and this course isn't saved on this device yet.",
					),
					el("a", { class: "go", href: "/", onclick: ctx.nav("/") }, "Back home"),
				),
			);
			return;
		}
	}
	ctx.setOpenCourse(course);
	document.title = `${course.topic} · Learn Anything`;

	const viewAbort = new AbortController();
	ctx.setAbort(viewAbort);

	const thread = el("div", { class: "thread", role: "log", ariaLive: "polite" });
	const mapPanel = el("aside", { class: "map" });
	const sourcesPanel = el("div", { class: "sources" });
	const box = el("textarea", {
		class: "reply",
		rows: 1,
		placeholder: "Your answer…",
		ariaLabel: "Your answer",
		maxLength: 8000,
	});
	const send = el("button", { class: "go send", ariaLabel: "Send" }, "Send");
	const quick = el(
		"div",
		{ class: "quick" },
		...["Just tell me", "Harder", "Easier", "Show progress"].map((q) =>
			el("button", { class: "chip small", onclick: () => submit(q.toLowerCase()) }, q),
		),
	);

	const c = course;
	const spentLabel = el(
		"span",
		{
			class: "spent",
			title: "Estimated Gemini cost of this course, billed to your key (your AI Pro or Ultra credits first)",
		},
		money(c.spent ?? 0),
	);
	const drawSources = () =>
		renderSources(sourcesPanel, c, () => {
			c.updatedAt = Date.now();
			ctx.save(c);
			drawSources();
		});
	const drawMap = () => {
		renderMap(mapPanel, c);
		mapPanel.append(sourcesPanel);
		drawSources();
	};
	const autosize = () => {
		box.style.height = "auto";
		box.style.height = `${Math.min(box.scrollHeight, 220)}px`;
	};
	box.addEventListener("input", autosize);
	box.addEventListener("keydown", (e) => {
		if (e.key === "Enter" && !e.shiftKey && !e.isComposing && finePointer()) {
			e.preventDefault();
			void submit(box.value);
		}
	});
	send.addEventListener("click", () => void submit(box.value));

	ctx.app.replaceChildren(
		ctx.header(),
		el(
			"div",
			{ class: "course" },
			el(
				"div",
				{ class: "course-head" },
				el("a", { class: "back", href: "/", onclick: ctx.nav("/"), ariaLabel: "All courses" }, "←"),
				el("h1", {}, c.topic),
				spentLabel,
				el(
					"button",
					{ class: "icon", title: "Delete course", ariaLabel: "Delete course", onclick: () => removeCourse(ctx, c) },
					"🗑",
				),
			),
			mapPanel,
			el("main", { class: "chat" }, thread, el("div", { class: "composer" }, quick, el("div", { class: "row" }, box, send))),
		),
	);
	drawMap();

	// The opening "Teach me" line is shown as a header, not a bubble.
	c.contents.forEach((msg, n) => {
		if (n === 0) return;
		thread.append(bubble(msg));
	});
	scrollDown();

	let busy = false;
	async function submit(text: string): Promise<void> {
		text = text.trim();
		if (!text || busy) return;
		box.value = "";
		autosize();
		const last = c.contents.at(-1);
		if (last?.role === "user" && c.contents.length > 1) {
			// Still unanswered (offline or an error): add to it, so turns keep alternating.
			last.parts = [{ text: `${last.parts.map((p) => p.text ?? "").join("")}\n\n${text}` }];
			thread.querySelector(".msg.error")?.remove();
			[...thread.querySelectorAll(".msg.me")].at(-1)?.remove();
			thread.append(bubble(last));
		} else {
			c.contents.push({ role: "user", parts: [{ text }] });
			thread.append(bubble(c.contents.at(-1)!));
			ctx.setProfile(recordAnswer(ctx.getProfile()));
		}
		c.updatedAt = Date.now();
		ctx.save(c);
		ctx.refreshHeader();
		await turn();
	}

	let waiting: HTMLElement | null = null;
	function waitForConnection(): void {
		if (waiting) return;
		waiting = el(
			"div",
			{ class: "msg offline" },
			"You're offline. Your answer is saved and goes to the tutor when you reconnect.",
		);
		thread.append(waiting);
		scrollDown();
		addEventListener(
			"online",
			() => {
				waiting?.remove();
				waiting = null;
				if (document.contains(thread)) void turn();
			},
			{ once: true, signal: viewAbort.signal },
		);
	}

	async function turn(): Promise<void> {
		const key = keyStore.get();
		if (!key) {
			if (!(await ctx.askForKey())) return;
			return turn();
		}
		if (!navigator.onLine) return waitForConnection();
		thread.querySelector(".msg.error")?.remove();
		busy = true;
		send.disabled = true;
		const live = el("div", { class: "msg tutor thinking" }, el("span", { class: "dots" }, "Thinking"));
		thread.append(live);
		scrollDown();
		let pendingText: string | null = null;
		let raf = 0;
		const flushLive = () => {
			raf = 0;
			if (pendingText === null) return;
			const shown = visibleText(pendingText);
			pendingText = null;
			if (!shown) return;
			live.className = "msg tutor";
			live.replaceChildren(renderMarkdown(shown));
			scrollDown(true);
		};
		try {
			const { reply, usage, read } = await streamReply(
				key,
				systemFor(c),
				historyFor(c),
				(text) => {
					pendingText = text;
					if (!raf) raf = requestAnimationFrame(flushLive);
				},
				viewAbort.signal,
			);
			if (raf) cancelAnimationFrame(raf);
			c.contents.push(reply);
			const usd = costOf(usage);
			c.spent = (c.spent ?? 0) + usd;
			const profile = ctx.getProfile();
			addSpend(profile, usd);
			spentLabel.textContent = money(c.spent);
			const said = textOf(reply);
			c.sources = addSources(applyRetrieval(c.sources ?? [], read), parseSources(said), "tutor");
			drawSources();
			const map = parseSkillMap(said);
			if (map) {
				for (const up of levelUps(c.map, map)) {
					profile.xp += 25 * (up.to - up.from);
					celebrate(`${up.name}: level ${up.to}`);
				}
				if (map.phase === "complete" && c.map?.phase !== "complete") {
					profile.xp += 200;
					celebrate(`You mastered ${c.topic}`, true);
				}
				c.map = map;
				c.progress = progressOf(map);
				drawMap();
			}
			live.className = "msg tutor";
			live.replaceChildren(renderMarkdown(visibleText(said)));
			scrollDown(true);
			c.updatedAt = Date.now();
			ctx.save(c);
			void share(ctx, c, key);
		} catch (err) {
			if (raf) cancelAnimationFrame(raf);
			live.remove();
			if ((err as Error).name === "AbortError") return;
			if (!navigator.onLine) return waitForConnection();
			// The answer stays saved; "Try again" asks the tutor about it once more.
			const retry = el("button", { class: "chip small", onclick: () => turn() }, "Try again");
			const note = el("div", { class: "msg error" }, explain(err), " ", retry);
			thread.append(note);
			if (keyRefused(err)) note.append(" ", el("button", { class: "chip small", onclick: () => ctx.askForKey() }, "Change key"));
		} finally {
			busy = false;
			send.disabled = false;
			ctx.refreshHeader();
			if (finePointer()) box.focus();
		}
	}

	if (fresh || c.contents.at(-1)?.role === "user") await turn();
}

function bubble(msg: Content): HTMLElement {
	const text = msg.parts.map((p) => p.text ?? "").join("");
	if (msg.role === "user") return el("div", { class: "msg me" }, text);
	return el("div", { class: "msg tutor" }, renderMarkdown(visibleText(text)));
}

function systemFor(c: Course): string {
	const prompt = `${TUTOR_PROMPT}\n\n${sourcesSection(c.sources ?? [])}`;
	if (c.contents.length <= HISTORY_LIMIT || !c.map) return prompt;
	return `${prompt}\n\n## Where this course stands\n\nThe earlier part of this course is not shown. The course is about: ${c.topic}. The latest skill map was:\n\n\`\`\`skillmap\n${JSON.stringify(c.map)}\n\`\`\``;
}

function historyFor(c: Course): Content[] {
	if (c.contents.length <= HISTORY_LIMIT) return c.contents;
	let recent = c.contents.slice(-HISTORY_LIMIT);
	while (recent.length && recent[0].role !== "user") recent = recent.slice(1);
	return recent;
}

const keyRefused = (err: unknown): boolean =>
	err instanceof GeminiError && (err.status === 400 || err.status === 401 || err.status === 403);

function explain(err: unknown): string {
	if (err instanceof GeminiError) {
		if (err.status === 429)
			return "Gemini says the key is out of quota. Gemini 4 Neon needs billing turned on for the key's project.";
		if (keyRefused(err)) return `Gemini refused the key: ${err.message}`;
		return err.message;
	}
	return "Could not reach Gemini. Check your connection.";
}

function scrollDown(onlyIfNear = false): void {
	const doc = document.scrollingElement ?? document.documentElement;
	if (onlyIfNear && doc.scrollHeight - doc.scrollTop - innerHeight > 240) return;
	requestAnimationFrame(() => doc.scrollTo({ top: doc.scrollHeight }));
}

function renderMap(panel: HTMLElement, c: Course): void {
	const map = c.map;
	if (!map) {
		panel.replaceChildren(el("h2", {}, "Skill map"), el("p", { class: "muted" }, "Appears after a few warm-up questions."));
		return;
	}
	const phase: Record<SkillMap["phase"], string> = {
		diagnostic: "Finding your level",
		learning: "Learning",
		assessment: "Final assessment",
		complete: "Mastered",
	};
	panel.replaceChildren(
		el("div", { class: "map-head" }, el("h2", {}, "Skill map"), el("span", { class: `phase ${map.phase}` }, phase[map.phase])),
		el("div", { class: "overall" }, fillBar(progressOf(map))),
		el("p", { class: "muted" }, `${Math.round(progressOf(map) * 100)}% to ${map.target}/5 on every skill`),
		el(
			"ul",
			{ class: "skills" },
			...map.skills.map((s) =>
				el(
					"li",
					{ class: `${s.focus ? "focus" : ""}${s.level >= map.target ? " earned" : ""}` },
					el("span", { class: "skill-name" }, s.name),
					el(
						"span",
						{ class: "pips", ariaLabel: `level ${s.level} of 5` },
						...[1, 2, 3, 4, 5].map((n) => el("i", { class: n <= s.level ? "on" : n <= map.target ? "" : "extra" })),
					),
				),
			),
		),
	);
}

/** Send a course's outline to the shared catalog, once Gemini has said its topic can be listed: on the first turn
 * with a skill map, and again when the skills or the read sources change. A private course, and one made before the
 * catalog, is never sent. */
const sharing = new Set<string>();

async function share(ctx: AppCtx, c: Course, key: string): Promise<void> {
	const outline = outlineOf(c);
	if (!outline || !navigator.onLine || sharing.has(c.id) || (c.share !== "pending" && c.share !== "shared")) return;
	const as = JSON.stringify(outline);
	if (c.share === "shared" && c.sharedAs === as) return;
	// One at a time per course: a turn that ends while the topic is being checked leaves it to this one.
	sharing.add(c.id);
	try {
		if (c.share === "pending") {
			const { ok, usage } = await checkTopic(key, outline.topic, outline.skills);
			c.spent = (c.spent ?? 0) + costOf(usage);
			if (!ok) {
				c.share = "declined";
				ctx.save(c);
				return;
			}
		}
		const result = await publish(outline);
		c.share = result === "ok" ? "shared" : "declined";
		c.sharedAs = as;
		ctx.save(c);
	} catch {
		// Not shared this time; the next turn tries again.
	} finally {
		sharing.delete(c.id);
	}
}

/** The course's sources under its skill map: each with whether the tutor could read it, a way to remove it, and a
 * field to add one. `changed` saves the course and draws the list again. */
function renderSources(panel: HTMLElement, c: Course, changed: () => void): void {
	const list = c.sources ?? [];
	const field = el("input", { class: "source-url", type: "url", placeholder: "Add a link", ariaLabel: "Add a source link" });
	const add = () => {
		const url = cleanUrl(field.value);
		if (!url) {
			field.setCustomValidity("Paste a link that starts with https://");
			field.reportValidity();
			return;
		}
		c.sources = addSources(list, [url], "learner");
		changed();
	};
	field.addEventListener("input", () => field.setCustomValidity(""));
	field.addEventListener("keydown", (e) => {
		if (e.key === "Enter") {
			e.preventDefault();
			add();
		}
	});
	const state = { unread: "Not read yet", read: "Read", failed: "Could not be read" };
	panel.replaceChildren(
		el("h2", {}, "Sources"),
		list.length
			? el(
					"ul",
					{ class: "source-list" },
					...list.map((s) =>
						el(
							"li",
							{ class: s.status },
							el("a", { href: s.url, target: "_blank", rel: "noopener", title: state[s.status] }, shortName(s.url)),
							el(
								"button",
								{
									class: "icon small",
									title: "Remove",
									ariaLabel: `Remove ${shortName(s.url)}`,
									onclick: () => {
										c.sources = list.filter((x) => x.url !== s.url);
										changed();
									},
								},
								"×",
							),
						),
					),
				)
			: el("p", { class: "muted" }, "The tutor suggests some in its first reply."),
		list.length < MAX_SOURCES
			? el("div", { class: "source-add" }, field, el("button", { class: "chip small", onclick: add }, "Add"))
			: el("p", { class: "muted" }, `${MAX_SOURCES} is the most it can read.`),
	);
}

async function removeCourse(ctx: AppCtx, c: Course): Promise<void> {
	if (!(await ctx.confirmDialog(`Delete “${c.topic}” and its progress?`, "Delete"))) return;
	await sync.deleteCourse(c.id).catch(() => {});
	ctx.setCourses(ctx.getCourses().filter((x) => x.id !== c.id));
	ctx.setOpenCourse(null);
	ctx.nav("/")();
}

function celebrate(text: string, big = false): void {
	const t = el("div", { class: `levelup${big ? " big" : ""}` }, el("strong", {}, big ? "Mastered" : "Level up"), text);
	const burst = el("div", { class: "burst", ariaHidden: "true" });
	const count = big ? 36 : 18;
	for (let i = 0; i < count; i++) {
		const bit = el("i");
		bit.style.setProperty("--a", `${(360 / count) * i}deg`);
		bit.style.setProperty("--d", `${60 + Math.random() * (big ? 140 : 70)}px`);
		bit.style.setProperty("--h", `${Math.floor(Math.random() * 360)}`);
		burst.append(bit);
	}
	t.prepend(burst);
	document.body.append(t);
	navigator.vibrate?.(big ? [30, 60, 30] : 20);
	setTimeout(() => t.remove(), big ? 4200 : 2600);
}
