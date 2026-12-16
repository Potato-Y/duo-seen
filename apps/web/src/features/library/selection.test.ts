import { WorkbookIdSchema } from "@duo-seen/core";
import { expect, test } from "vitest";
import type { Library, WorkbookSummary } from "../../shared/api.ts";
import { deleteTargets, pruneSelection } from "./selection.ts";

const a = WorkbookIdSchema.parse("a-aaaa");
const b = WorkbookIdSchema.parse("b-bbbb");
const c = WorkbookIdSchema.parse("c-cccc");

test("an item that left the list leaves the selection", () => {
	expect([...pruneSelection(new Set([a, b]), [b, c])]).toEqual([b]);
});

test("the selection is empty once the list is empty", () => {
	expect(pruneSelection(new Set([a, b]), []).size).toBe(0);
});

test("the same set comes back when every checked item is still listed", () => {
	const selected = new Set([a, c]);
	expect(pruneSelection(selected, [a, b, c])).toBe(selected);
});

function workbook(id: WorkbookSummary["id"], folder: string): WorkbookSummary {
	return { id, title: id, folder, rev: 1, updatedAt: "2026-12-17T00:00:00.000Z", sheets: [] };
}

// a in x, b in x/y, c at the top level.
const library: Library = {
	folders: ["x", "x/y", "z"],
	workbooks: [workbook(a, "x"), workbook(b, "x/y"), workbook(c, "")],
};
const ids = (workbooks: readonly WorkbookSummary[]) => workbooks.map((item) => item.id);

test("a checked folder sends neither the folders nor the workbooks inside it at any depth", () => {
	const targets = deleteTargets(library, new Set(["x", "x/y"]), new Set([b]));
	expect(targets.folders).toEqual(["x"]);
	expect(ids(targets.workbooks)).toEqual([]);
	expect(targets.trashed).toBe(2);
});

test("a workbook checked with its folder counts once", () => {
	const targets = deleteTargets(library, new Set(["x/y"]), new Set([b]));
	expect(targets.folders).toEqual(["x/y"]);
	expect(ids(targets.workbooks)).toEqual([]);
	expect(targets.trashed).toBe(1);
});

test("siblings are each sent, and a workbook outside the checked folders is sent itself", () => {
	const targets = deleteTargets(library, new Set(["x/y", "z"]), new Set([a, c]));
	expect(targets.folders).toEqual(["x/y", "z"]);
	expect(ids(targets.workbooks)).toEqual([a, c]);
	expect(targets.trashed).toBe(3);
});
