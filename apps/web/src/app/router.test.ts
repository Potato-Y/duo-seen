import { expect, test } from "vitest";
import { matchRoute } from "./router.ts";

test("the settings page is at /settings, with or without a trailing slash", () => {
	expect(matchRoute("/settings")).toEqual({ page: "settings" });
	expect(matchRoute("/settings/")).toEqual({ page: "settings" });
	expect(matchRoute("/settings/x")).toEqual({ page: "missing" });
});
