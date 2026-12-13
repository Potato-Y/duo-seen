import { expect, test } from "vitest";
import { isSameBuild, ownBuild } from "./build-check.ts";

test("a built page knows its entry script, and a page from the dev server has none", () => {
	expect(ownBuild("/assets/index-C5mAuUAl.js")).toBe("index-C5mAuUAl.js");
	expect(ownBuild("/src/app/main.tsx")).toBeNull();
	expect(ownBuild(null)).toBeNull();
});

test("a page and a server from different builds are told apart", () => {
	expect(isSameBuild("index-new.js", "index-new.js")).toBe(true);
	// The server process is older than the files on disk, or the tab is older than the server.
	expect(isSameBuild("index-new.js", "index-old.js")).toBe(false);
	// A server from before the check does not report a build at all.
	expect(isSameBuild("index-new.js", undefined)).toBe(false);
	expect(isSameBuild("index-new.js", null)).toBe(false);
	// Under the dev server there is nothing to compare.
	expect(isSameBuild(null, null)).toBe(true);
	expect(isSameBuild(null, "index-new.js")).toBe(true);
});
