import { WorkbookIdSchema } from "@duo-seen/core";
import { expect, test } from "vitest";
import type { WorkbookSummary } from "../../shared/api.ts";
import {
	buildTree,
	folderToMove,
	moveTargets,
	type TreeNode,
	workbookToMove,
} from "./build-tree.ts";

function workbook(id: string, title: string, folder: string): WorkbookSummary {
	return {
		id: WorkbookIdSchema.parse(id),
		title,
		folder,
		rev: 1,
		updatedAt: "2026-12-13T00:00:00.000Z",
		sheets: [],
	};
}

/** Each node as one line, indented by depth: `/name` for a folder, the title for a workbook. */
function outline(nodes: readonly TreeNode[], depth = 0): string[] {
	return nodes.flatMap((node) =>
		node.kind === "folder"
			? [`${"  ".repeat(depth)}/${node.name}`, ...outline(node.children, depth + 1)]
			: [`${"  ".repeat(depth)}${node.workbook.title}`],
	);
}

test("nests folders and workbooks, and keeps empty folders", () => {
	const tree = buildTree({
		folders: ["연구", "연구/배터리", "연구/빈 폴더"],
		workbooks: [workbook("ev-3f9k", "전기차 조사", "연구/배터리")],
	});
	expect(outline(tree)).toEqual(["/연구", "  /배터리", "    전기차 조사", "  /빈 폴더"]);
	const research = tree[0];
	expect(research?.kind === "folder" && research.path).toBe("연구");
});

test("puts folders before workbooks and sorts each by name, 10 after 9", () => {
	const tree = buildTree({
		folders: ["Folder 10", "Folder 9", "b", "A"],
		workbooks: [
			workbook("w10-aaaa", "Note 10", ""),
			workbook("w2-aaaa", "Note 2", ""),
			workbook("w9-aaaa", "Note 9", ""),
			workbook("wa-aaaa", "a note", ""),
		],
	});
	expect(outline(tree)).toEqual([
		"/A",
		"/b",
		"/Folder 9",
		"/Folder 10",
		"a note",
		"Note 2",
		"Note 9",
		"Note 10",
	]);
});

test("a workbook in the root sits beside the top-level folders", () => {
	const tree = buildTree({
		folders: ["메모"],
		workbooks: [workbook("memo-x7q2", "메모 하나", "")],
	});
	expect(outline(tree)).toEqual(["/메모", "메모 하나"]);
});

test("a folder that the listing leaves out still holds its workbook", () => {
	const tree = buildTree({ folders: [], workbooks: [workbook("deep-aaaa", "Deep", "a/b")] });
	expect(outline(tree)).toEqual(["/a", "  /b", "    Deep"]);
});

test("an empty library is an empty tree", () => {
	expect(buildTree({ folders: [], workbooks: [] })).toEqual([]);
});

const LIBRARY = buildTree({
	folders: ["a", "a/b", "a/b/c", "ab", "z"],
	workbooks: [workbook("one-aaaa", "One", "a/b")],
});

test("a workbook can move to the root and to every folder, in tree order", () => {
	expect(moveTargets(LIBRARY, null).map((target) => target.path)).toEqual([
		"",
		"a",
		"a/b",
		"a/b/c",
		"ab",
		"z",
	]);
	expect(moveTargets(LIBRARY, null).map((target) => target.depth)).toEqual([0, 1, 2, 3, 1, 1]);
});

test("a folder cannot move into itself or below itself", () => {
	expect(moveTargets(LIBRARY, "a/b").map((target) => target.path)).toEqual(["", "a", "ab", "z"]);
	expect(moveTargets(LIBRARY, "a").map((target) => target.path)).toEqual(["", "ab", "z"]);
	expect(moveTargets(LIBRARY, "A").map((target) => target.path)).toEqual(["", "ab", "z"]);
});

const DRAGGED = [workbook("one-aaaa", "One", "a/b"), workbook("top-aaaa", "Top", "")];

test("a dropped workbook moves to another folder or to the root", () => {
	expect(workbookToMove(DRAGGED, "one-aaaa", "z")?.title).toBe("One");
	expect(workbookToMove(DRAGGED, "one-aaaa", "")?.title).toBe("One");
	expect(workbookToMove(DRAGGED, "top-aaaa", "a/b")?.title).toBe("Top");
});

test("a drop on the folder that holds the workbook, or of an unknown id, moves nothing", () => {
	expect(workbookToMove(DRAGGED, "one-aaaa", "a/b")).toBeNull();
	expect(workbookToMove(DRAGGED, "top-aaaa", "")).toBeNull();
	expect(workbookToMove(DRAGGED, "gone-aaaa", "z")).toBeNull();
	expect(workbookToMove(DRAGGED, "", "z")).toBeNull();
});

test("a dropped folder moves into another folder or to the root", () => {
	expect(folderToMove("b", "a")).toBe("b");
	expect(folderToMove("a/b", "c")).toBe("a/b");
	expect(folderToMove("a/b", "")).toBe("a/b");
	expect(folderToMove("a/b/c", "a")).toBe("a/b/c");
});

test("a folder dropped where it is, on itself, or below itself moves nothing", () => {
	expect(folderToMove("a/b", "a")).toBeNull();
	expect(folderToMove("b", "")).toBeNull();
	expect(folderToMove("a", "a")).toBeNull();
	expect(folderToMove("a", "a/b")).toBeNull();
	expect(folderToMove("a", "A/b")).toBeNull();
	expect(folderToMove("", "a")).toBeNull();
});
