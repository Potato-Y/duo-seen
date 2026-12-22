import { expect, test } from "vitest";
import { pickTheme } from "./theme.ts";

test("a stored theme is the theme", () => {
	expect(pickTheme("auto")).toBe("auto");
	expect(pickTheme("light")).toBe("light");
	expect(pickTheme("dark")).toBe("dark");
});

test("without a stored theme, the page follows the system", () => {
	expect(pickTheme(null)).toBe("auto");
});

test("a stored value that is not a theme is ignored", () => {
	expect(pickTheme("Dark")).toBe("auto");
	expect(pickTheme("")).toBe("auto");
	expect(pickTheme("sepia")).toBe("auto");
});
