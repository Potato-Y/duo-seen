import { expect, test } from "vitest";
import { pickLanguage } from "./language.ts";

test("the stored choice wins over the preferred languages", () => {
	expect(pickLanguage("en", ["ko-KR", "ko"])).toBe("en");
	expect(pickLanguage("ko", ["en-US"])).toBe("ko");
});

test("a stored value that the app does not have is ignored", () => {
	expect(pickLanguage("fr", ["ko-KR"])).toBe("ko");
	expect(pickLanguage("", [])).toBe("en");
});

test("the first preferred language that the app has decides, by its primary subtag", () => {
	expect(pickLanguage(null, ["ko-KR"])).toBe("ko");
	expect(pickLanguage(null, ["EN-us"])).toBe("en");
	expect(pickLanguage(null, ["ja", "ko", "en"])).toBe("ko");
});

test("without a language that the app has, the page is in English", () => {
	expect(pickLanguage(null, ["fr"])).toBe("en");
	expect(pickLanguage(null, [])).toBe("en");
});
