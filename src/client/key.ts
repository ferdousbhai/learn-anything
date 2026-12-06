// The Gemini key lives only in this browser, scoped to this site's origin:
// localStorage when remembered, sessionStorage (gone when the tab closes) otherwise.
// It is read only by gemini.ts, which sends it to Google and nowhere else.
const KEY = "learn-anything.gemini-key";
export const keyStore = {
	get: () => localStorage.getItem(KEY) ?? sessionStorage.getItem(KEY),
	remembered: () => localStorage.getItem(KEY) !== null,
	/** The last four characters, enough to tell keys apart without showing one. */
	hint: () => keyStore.get()?.slice(-4) ?? "",
	set(key: string, remember: boolean) {
		this.clear();
		(remember ? localStorage : sessionStorage).setItem(KEY, key);
	},
	clear() {
		localStorage.removeItem(KEY);
		sessionStorage.removeItem(KEY);
	},
};
