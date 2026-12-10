// The browser's own copy of everything (IndexedDB), so progress loads instantly,
// works offline, and outlives cleared cookies.
import type { Course, CourseSummary, Profile } from "./store.ts";

type Meta = {
	learner?: string;
	epoch?: number;
	profile?: Profile;
	profileDirty?: boolean;
	dirty?: string[];
	pendingDeletes?: string[];
	summaries?: CourseSummary[];
};

let db: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
	db ??= new Promise((resolve, reject) => {
		const req = indexedDB.open("learn-anything", 1);
		req.onupgradeneeded = () => {
			req.result.createObjectStore("courses", { keyPath: "id" });
			req.result.createObjectStore("meta");
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
	return db;
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const tx = (await open()).transaction(store, mode);
	const req = fn(tx.objectStore(store));
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve(req.result);
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error);
	});
}

export const local = {
	course: (id: string) => run<Course | undefined>("courses", "readonly", (s) => s.get(id)),
	courses: () => run<Course[]>("courses", "readonly", (s) => s.getAll()),
	courseKeys: () => run<string[]>("courses", "readonly", (s) => s.getAllKeys() as IDBRequest<string[]>),
	putCourse: (c: Course) => run("courses", "readwrite", (s) => s.put(c)),
	deleteCourse: (id: string) => run("courses", "readwrite", (s) => s.delete(id)),
	clearCourses: () => run("courses", "readwrite", (s) => s.clear()),
	async meta(): Promise<Meta> {
		return (await run<Meta | undefined>("meta", "readonly", (s) => s.get("meta"))) ?? {};
	},
	/** Atomic read-modify-write of the meta record in a single transaction. */
	async updateMeta(fn: (m: Meta) => void): Promise<void> {
		const tx = (await open()).transaction("meta", "readwrite");
		const store = tx.objectStore("meta");
		return new Promise((resolve, reject) => {
			const req = store.get("meta");
			req.onsuccess = () => {
				const m: Meta = (req.result as Meta | undefined) ?? {};
				fn(m);
				store.put(m, "meta");
			};
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error);
		});
	},
};
