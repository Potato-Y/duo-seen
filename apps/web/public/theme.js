// Applies the theme stored on the settings page before the first paint, so a choice that differs
// from the system never shows the other theme first. A file, because the content security policy
// blocks inline scripts. `src/shared/theme.ts` holds the same key and attribute.
try {
	const theme = localStorage.getItem("duo-seen:theme");
	if (theme === "light" || theme === "dark")
		document.documentElement.setAttribute("data-theme", theme);
} catch {
	// Storage is disabled: the page follows the system.
}
