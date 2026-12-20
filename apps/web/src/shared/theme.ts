// The theme of the page. CSS decides the look from `data-theme` on `<html>`, and without it the
// page follows the system. `public/theme.js` applies the stored choice before the first paint.

export const THEMES = ["auto", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

const THEME_KEY = "duo-seen:theme";

export function pickTheme(stored: string | null): Theme {
	return THEMES.find((theme) => theme === stored) ?? "auto";
}

export function appliedTheme(): Theme {
	return pickTheme(document.documentElement.getAttribute("data-theme"));
}

export function storeTheme(theme: Theme): boolean {
	try {
		localStorage.setItem(THEME_KEY, theme);
		return true;
	} catch {
		return false;
	}
}

export function applyTheme(theme: Theme): void {
	if (theme === "auto") document.documentElement.removeAttribute("data-theme");
	else document.documentElement.setAttribute("data-theme", theme);
}
