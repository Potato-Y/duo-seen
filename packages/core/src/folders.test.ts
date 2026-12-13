import { expect, test } from "vitest";
import {
	FolderPathSchema,
	folderName,
	folderNameProblem,
	isInFolder,
	parentFolder,
	ROOT_FOLDER,
} from "./index.ts";

const parse = (path: string) => FolderPathSchema.safeParse(path);

test("a folder path is normalized: trimmed names, no empty names, the root is empty", () => {
	expect(parse(" 연구 / 배터리 /").data).toBe("연구/배터리");
	expect(parse("").data).toBe(ROOT_FOLDER);
	expect(parse("/").data).toBe(ROOT_FOLDER);
	expect(parse("a//b").data).toBe("a/b");
});

test("a path that could leave the data directory is rejected", () => {
	for (const path of ["..", "../etc", "a/../b", "a/./b", ".hidden", "a\\b", "C:", "a/b.", "nul"]) {
		expect(parse(path).success, path).toBe(false);
	}
});

test("a name with a control character or a reserved character is rejected", () => {
	expect(folderNameProblem(`tab${String.fromCharCode(9)}name`)).toBe("character");
	expect(folderNameProblem("what?")).toBe("character");
	expect(folderNameProblem("x".repeat(61))).toBe("too_long");
	expect(folderNameProblem(".hidden")).toBe("period");
	expect(folderNameProblem("NUL")).toBe("reserved");
	expect(folderNameProblem("")).toBe("empty");
	expect(folderNameProblem("2026 조사 (1차)")).toBeNull();
});

test("folders nest at most eight levels deep", () => {
	expect(parse("1/2/3/4/5/6/7/8").success).toBe(true);
	expect(parse("1/2/3/4/5/6/7/8/9").success).toBe(false);
});

test("the parent and the name of a path", () => {
	expect(parentFolder("연구/배터리")).toBe("연구");
	expect(parentFolder("연구")).toBe(ROOT_FOLDER);
	expect(folderName("연구/배터리")).toBe("배터리");
	expect(folderName(ROOT_FOLDER)).toBe("");
});

test("a folder is inside itself and inside its ancestors, without regard to case", () => {
	expect(isInFolder("a/b/c", "a/b")).toBe(true);
	expect(isInFolder("A/B", "a/b")).toBe(true);
	expect(isInFolder("a/bc", "a/b")).toBe(false);
	expect(isInFolder("a", "a/b")).toBe(false);
	expect(isInFolder("anything", ROOT_FOLDER)).toBe(true);
});
