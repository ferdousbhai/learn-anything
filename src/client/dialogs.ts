import "./dialogs.css";
import { el, finePointer, link, money, toast, type AppCtx } from "./dom.ts";
import { checkKey, GeminiError } from "./gemini.ts";
import { keyStore } from "./key.ts";
import { freshProfile, monthSpend } from "./store.ts";
import * as sync from "./sync.ts";

const AI_STUDIO = "https://aistudio.google.com";

function dialog(...children: Node[]): HTMLDialogElement {
	const d = el("dialog", { class: "sheet" }, ...children);
	d.addEventListener("close", () => d.remove());
	document.body.append(d);
	d.showModal();
	return d;
}

export function confirmDialog(text: string, action: string): Promise<boolean> {
	return new Promise((resolve) => {
		const d = dialog(
			el("p", {}, text),
			el(
				"div",
				{ class: "actions" },
				el("button", { class: "chip", onclick: () => d.close("no") }, "Cancel"),
				el("button", { class: "go danger", onclick: () => d.close("yes") }, action),
			),
		);
		d.addEventListener("close", () => resolve(d.returnValue === "yes"));
	});
}

function creditSteps(): HTMLElement {
	return el(
		"ol",
		{ class: "steps" },
		el(
			"li",
			{},
			"Open ",
			link(AI_STUDIO, "Google AI Studio"),
			" with the Google account that pays for AI Pro or Ultra, and click ",
			el("strong", {}, "Claim monthly credits"),
			" in the left menu.",
		),
		el(
			"li",
			{},
			"Keep the ",
			el("strong", {}, "Default Gemini Project"),
			", click ",
			el("strong", {}, "Set up billing"),
			" and buy the $5 minimum. Your credits are spent before that $5, but it has to stay above $0 or the credits pause.",
		),
		el(
			"li",
			{},
			"Click ",
			el("strong", {}, "Redeem and Continue"),
			" with ",
			el("strong", {}, "Auto-apply future credits"),
			" left on, so each month's grant lands by itself: $10 on Pro, $40 or $100 on Ultra.",
		),
		el(
			"li",
			{},
			"Open ",
			link(`${AI_STUDIO}/api-keys`, "API keys"),
			", copy the key of that project and paste it below.",
		),
	);
}

function keySafety(): HTMLElement {
	return el(
		"details",
		{ class: "fineprint" },
		el("summary", {}, "How your key is kept"),
		el(
			"ul",
			{},
			el("li", {}, "It is stored in this browser for this site only, and sent only to Google. This site's server never receives it."),
			el("li", {}, "The page loads no outside scripts, and the browser refuses to run any injected HTML or script."),
			el("li", {}, "Untick “Remember on this device” on a shared computer: the key is then forgotten when the tab closes."),
			el(
				"li",
				{},
				"Cap the damage if it ever leaks: set a ",
				link(`${AI_STUDIO}/spend`, "monthly spend cap"),
				", and in Google Cloud restrict the key to the Generative Language API and the website learn.ferdousbhai.com.",
			),
		),
	);
}

export function askForKey(): Promise<boolean> {
	return new Promise((resolve) => {
		const had = keyStore.hint();
		const input = el("input", {
			type: "password",
			class: "topic",
			placeholder: had ? `Saved key ending in ${had}. Paste a new one to replace it` : "Paste your Gemini API key",
			autocomplete: "off",
			spellcheck: false,
		});
		input.setAttribute("autocapitalize", "off");
		const remember = el("input", { type: "checkbox", id: "remember", checked: had ? keyStore.remembered() : true });
		const status = el("p", { class: "muted status" });
		const saveBtn = el("button", { class: "go" }, "Save key");
		const d = dialog(
			el("h2", {}, "Use your Google AI credits"),
			el(
				"p",
				{},
				"The tutor runs on Gemini 4 Neon with your own Gemini API key. Google AI Pro and Ultra include monthly API credits that pay for it. A few cents a turn, so $100 a month covers thousands of questions.",
			),
			el(
				"details",
				{ class: "how", open: !had },
				el("summary", {}, "Point your AI Pro or Ultra credits at this app (2 minutes)"),
				creditSteps(),
				el(
					"p",
					{ class: "muted" },
					"Credits go to the main subscriber of a personal Google account; family members and Workspace accounts don't get them. Already have a key with billing? Paste it below.",
				),
			),
			input,
			el("label", { class: "mastery", htmlFor: "remember" }, remember, "Remember on this device"),
			keySafety(),
			status,
			el(
				"div",
				{ class: "actions" },
				el("button", { class: "chip", onclick: () => d.close("no") }, "Cancel"),
				saveBtn,
			),
		);
		const go = async () => {
			const key = input.value.replace(/\s+/g, "");
			if (!key) {
				if (had) {
					keyStore.set(keyStore.get()!, remember.checked);
					d.close("yes");
				}
				return;
			}
			saveBtn.disabled = true;
			status.textContent = "Checking the key with Google…";
			try {
				await checkKey(key);
				keyStore.set(key, remember.checked);
				input.value = "";
				d.close("yes");
				toast("Key saved. Gemini usage now draws on your credits.");
			} catch (e) {
				status.textContent = e instanceof GeminiError ? `Google says: ${e.message}` : "Could not reach Google.";
				saveBtn.disabled = false;
			}
		};
		saveBtn.onclick = go;
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") void go();
		});
		d.addEventListener("close", () => {
			input.value = "";
			resolve(d.returnValue === "yes");
		});
		if (finePointer()) input.focus();
	});
}

function progressCodeBlock(ctx: AppCtx, d: () => HTMLDialogElement): HTMLElement {
	const shown = el("code", { class: "code" }, "••••••••-••••-••••-••••-••••••••••••");
	const reveal = el("button", { class: "chip small" }, "Show");
	const copy = el("button", { class: "chip small" }, "Copy");
	void sync.progressCode().then((code) => {
		if (!code) {
			shown.textContent = navigator.onLine ? "Not assigned yet" : "Assigned when you're online";
			reveal.disabled = copy.disabled = true;
			return;
		}
		reveal.onclick = () => {
			shown.textContent = code;
			reveal.remove();
		};
		copy.onclick = async () => {
			await navigator.clipboard.writeText(code);
			copy.textContent = "Copied";
		};
	});
	const input = el("input", { class: "topic small", placeholder: "Paste a progress code", autocomplete: "off", spellcheck: false });
	const use = el("button", { class: "chip small" }, "Restore");
	use.onclick = async () => {
		const code = input.value.trim();
		if (!code) return;
		use.disabled = true;
		try {
			await sync.restore(code);
			const data = await sync.loadLocal();
			ctx.setProfile(data.profile);
			ctx.setCourses(data.courses);
			ctx.setOpenCourse(null);
			d().close();
			toast("Progress restored.");
			ctx.nav("/")();
		} catch (e) {
			toast(navigator.onLine ? (e as Error).message : "Restoring needs a connection.");
			use.disabled = false;
		}
	};
	return el(
		"div",
		{ class: "codebox" },
		el("div", { class: "row-inline" }, shown, reveal, copy),
		el("div", { class: "row-inline" }, input, use),
	);
}

export function openSettings(ctx: AppCtx): void {
	const has = !!keyStore.get();
	const profile = ctx.getProfile();
	const goal = el("select", { ariaLabel: "Daily goal" });
	for (const n of [5, 10, 20, 40]) goal.append(el("option", { value: String(n), selected: profile.goal === n }, `${n} answers a day`));
	goal.onchange = () => {
		ctx.getProfile().goal = Number(goal.value);
		ctx.refreshHeader();
	};
	const d = dialog(
		el("h2", {}, "Settings"),
		el("label", { class: "field" }, "Daily goal", goal),
		el("h3", {}, "Gemini key"),
		el(
			"p",
			{ class: "muted" },
			has
				? `Key ending in ${keyStore.hint()}, ${keyStore.remembered() ? "remembered on this device" : "kept until this tab closes"}.`
				: "No key saved yet.",
		),
		el(
			"p",
			{ class: "muted" },
			`About ${money(monthSpend(profile))} of Gemini usage this month from this browser. `,
			link(`${AI_STUDIO}/billing`, "Credits left"),
			" · ",
			link(`${AI_STUDIO}/spend`, "Spend cap"),
		),
		el(
			"div",
			{ class: "actions left" },
			el("button", { class: "chip", onclick: () => (d.close(), void askForKey()) }, has ? "Change key" : "Add key"),
			has
				? el(
						"button",
						{
							class: "chip",
							onclick: () => {
								keyStore.clear();
								d.close();
								toast("Key removed from this browser.");
							},
						},
						"Remove key",
					)
				: null,
		),
		el("h3", {}, "Your progress"),
		el(
			"p",
			{ class: "muted" },
			"Saved on this device and synced to this site under an anonymous ID. Keep your progress code somewhere safe: it brings everything back after clearing browser data, or onto another device.",
		),
		progressCodeBlock(ctx, () => d),
		el(
			"div",
			{ class: "actions left" },
			el(
				"button",
				{
					class: "chip danger-text",
					onclick: async () => {
						d.close();
						if (!(await confirmDialog("Delete every course, your streak and your XP?", "Delete all"))) return;
						try {
							await sync.forgetAll();
						} catch {
							toast("Deleting needs a connection. Try again when you're online.");
							return;
						}
						ctx.setProfile(freshProfile());
						ctx.setCourses([]);
						ctx.setOpenCourse(null);
						ctx.nav("/")();
					},
				},
				"Delete all my progress",
			),
		),
		el("div", { class: "actions" }, el("button", { class: "go", onclick: () => d.close() }, "Done")),
	);
}
