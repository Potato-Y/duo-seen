import { expect, test } from "vitest";
import { matchRoute } from "./router.ts";

test("the trash page is at /trash, with or without a trailing slash", () => {
	expect(matchRoute("/trash")).toEqual({ page: "trash" });
	expect(matchRoute("/trash/")).toEqual({ page: "trash" });
	expect(matchRoute("/trash/x")).toEqual({ page: "missing" });
});

test("the settings page is at /settings, with or without a trailing slash", () => {
	expect(matchRoute("/settings")).toEqual({ page: "settings" });
	expect(matchRoute("/settings/")).toEqual({ page: "settings" });
	expect(matchRoute("/settings/x")).toEqual({ page: "missing" });
});
