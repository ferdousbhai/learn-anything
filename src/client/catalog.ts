// The shared catalog (src/catalog.ts on the Worker): course outlines other learners let be shared. Only an outline
// goes there, the topic, the skills' names and the sources the tutor could read, never what was said.
import type { Course } from "./store.ts";

export type Entry = { key: string; topic: string; skills: string[]; sources: string[]; learners: number };

async function call<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, { credentials: "same-origin", ...init });
	if (!res.ok) throw new Error(`catalog ${res.status}`);
	return res.json() as Promise<T>;
}

export async function list(q = ""): Promise<Entry[]> {
	return (await call<{ entries: Entry[] }>(`/api/catalog?q=${encodeURIComponent(q)}`)).entries;
}

export async function get(key: string): Promise<Entry> {
	return call<Entry>(`/api/catalog/${encodeURIComponent(key)}`);
}

/** A course's outline, as it is shared: nothing of the conversation. Null until the tutor has drawn a skill map. */
export function outlineOf(c: Course): { topic: string; skills: string[]; sources: string[] } | null {
	if (!c.map?.skills.length) return null;
	return {
		topic: c.topic,
		skills: c.map.skills.map((s) => s.name),
		sources: (c.sources ?? []).filter((s) => s.status === "read").map((s) => s.url),
	};
}

export async function publish(outline: { topic: string; skills: string[]; sources: string[] }): Promise<"ok" | "removed"> {
	const res = await fetch("/api/catalog", {
		method: "POST",
		credentials: "same-origin",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(outline),
	});
	if (res.status === 410) return "removed";
	if (!res.ok) throw new Error(`catalog ${res.status}`);
	return "ok";
}

/** The owner's removal of an entry, with the admin token. */
export async function remove(key: string, token: string): Promise<void> {
	const res = await fetch(`/api/catalog/${encodeURIComponent(key)}`, {
		method: "DELETE",
		credentials: "same-origin",
		headers: { authorization: `Bearer ${token}` },
	});
	if (!res.ok) throw new Error(res.status === 403 ? "That admin token is not right." : `catalog ${res.status}`);
}

export async function isOwner(token: string): Promise<boolean> {
	const res = await fetch("/api/admin", { credentials: "same-origin", headers: { authorization: `Bearer ${token}` } });
	return res.ok;
}
