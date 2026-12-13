// The language of the page. A choice made on the settings page is kept in this browser. Without
// one, the browser's preferred languages decide.

export const LANGUAGES = ["en", "ko"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Each name is in its own language, so a reader finds theirs in any page language. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: "English", ko: "한국어" };

const LANGUAGE_KEY = "duo-seen:language";

/** The stored choice wins. Otherwise the first preferred language that the app has. Otherwise English. */
export function pickLanguage(stored: string | null, preferred: readonly string[]): Language {
	for (const tag of stored === null ? preferred : [stored, ...preferred]) {
		const primary = tag.split("-")[0]?.toLowerCase();
		const language = LANGUAGES.find((known) => known === primary);
		if (language !== undefined) return language;
	}
	return "en";
}

export function currentLanguage(): Language {
	let stored: string | null = null;
	try {
		stored = localStorage.getItem(LANGUAGE_KEY);
	} catch {
		// Storage is disabled, or this is not a browser. The preferred languages decide.
	}
	const preferred =
		typeof navigator === "undefined"
			? []
			: navigator.languages.length > 0
				? navigator.languages
				: [navigator.language];
	return pickLanguage(stored, preferred);
}

/** Returns false when the browser refuses to store the choice. */
export function storeLanguage(language: Language): boolean {
	try {
		localStorage.setItem(LANGUAGE_KEY, language);
		return true;
	} catch {
		return false;
	}
}
