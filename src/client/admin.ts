import "./admin.css";
import { isOwner, list as listCatalog, remove as removeCatalog } from "./catalog.ts";
import { el, type AppCtx } from "./dom.ts";

const ADMIN_KEY = "learn-anything.admin";

/** The owner's view of the catalog, at /admin: with the admin token, each entry can be removed for good. */
export async function showAdmin(ctx: AppCtx): Promise<void> {
	document.title = "Catalog · Learn Anything";
	const token = localStorage.getItem(ADMIN_KEY);
	const main = el("main", { class: "home" }, el("h1", {}, "Catalog"));
	ctx.app.replaceChildren(ctx.header(), main);
	if (!token || !(await isOwner(token).catch(() => false))) {
		const field = el("input", {
			class: "topic",
			type: "password",
			ariaLabel: "Admin token",
			placeholder: "Admin token",
			autocomplete: "off",
		});
		const enter = async () => {
			const candidate = field.value.trim();
			if (candidate && (await isOwner(candidate).catch(() => false))) {
				localStorage.setItem(ADMIN_KEY, candidate);
				void showAdmin(ctx);
			} else {
				field.setCustomValidity("That admin token is not right.");
				field.reportValidity();
			}
		};
		field.addEventListener("input", () => field.setCustomValidity(""));
		field.addEventListener("keydown", (e) => e.key === "Enter" && void enter());
		main.append(el("div", { class: "ask" }, field, el("button", { class: "go", onclick: () => void enter() }, "Open")));
		return;
	}
	const entries = await listCatalog().catch(() => []);
	main.append(
		el("p", { class: "muted" }, `${entries.length} listed. A removed topic is not listed again.`),
		...entries.map((e) =>
			el(
				"div",
				{ class: "course-card admin-row" },
				el("span", { class: "course-name" }, e.topic),
				el("span", { class: "course-sub" }, `${e.learners} · ${e.skills.join(", ")}`),
				el(
					"button",
					{
						class: "chip small",
						onclick: async () => {
							await removeCatalog(e.key, token);
							void showAdmin(ctx);
						},
					},
					"Remove",
				),
			),
		),
		el(
			"button",
			{
				class: "chip small",
				onclick: () => {
					localStorage.removeItem(ADMIN_KEY);
					void showAdmin(ctx);
				},
			},
			"Forget the token on this device",
		),
	);
}
