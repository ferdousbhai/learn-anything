import type { Course, CourseSummary, Profile } from "./store.ts";

export function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
	...children: (Node | string | null | false)[]
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	const { class: cls, ...rest } = props;
	if (cls) node.className = cls;
	Object.assign(node, rest);
	for (const c of children) if (c !== null && c !== false) node.append(c);
	return node;
}

export function fillBar(fraction: number): HTMLElement {
	const bar = el("span");
	bar.style.width = `${Math.round(fraction * 100)}%`;
	return bar;
}

export function money(usd: number): string {
	if (usd < 0.995) return `${Math.max(0, Math.round(usd * 100))}¢`;
	return `$${usd.toFixed(2)}`;
}

export function toast(text: string): void {
	const t = el("div", { class: "toast" }, text);
	document.body.append(t);
	setTimeout(() => t.remove(), 4000);
}

export function link(href: string, text: string): HTMLAnchorElement {
	return el("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
}

export const finePointer = (): boolean => matchMedia("(pointer: fine)").matches;

export type AppCtx = {
	app: HTMLElement;
	getProfile(): Profile;
	setProfile(p: Profile): void;
	getCourses(): CourseSummary[];
	setCourses(c: CourseSummary[]): void;
	getOpenCourse(): Course | null;
	setOpenCourse(c: Course | null): void;
	setAbort(a: AbortController | null): void;
	header(): HTMLElement;
	refreshHeader(saveProfile?: boolean): void;
	save(c: Course): void;
	nav(path: string): (e?: Event) => void;
	askForKey(): Promise<boolean>;
	confirmDialog(text: string, action: string): Promise<boolean>;
};
