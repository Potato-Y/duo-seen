import { WorkbookIdSchema } from "@duo-seen/core";
import { expect, test } from "vitest";
import type { TrashEntry } from "../../shared/api.ts";
import { pruneSelection } from "./trash-selection.ts";

const a = WorkbookIdSchema.parse("a-aaaa");
const b = WorkbookIdSchema.parse("b-bbbb");
const c = WorkbookIdSchema.parse("c-cccc");

function entry(id: TrashEntry["id"]): TrashEntry {
	return {
		id,
		title: id,
		folder: "",
		deletedAt: "2026-12-16T00:00:00.000Z",
		actor: null,
		reason: null,
	};
}

test("an id that left the trash leaves the selection", () => {
	expect([...pruneSelection(new Set([a, b]), [entry(b), entry(c)])]).toEqual([b]);
});

test("the selection is empty once the trash is empty", () => {
	expect(pruneSelection(new Set([a, b]), []).size).toBe(0);
});

test("the same set comes back when every checked id is still in the trash", () => {
	const selected = new Set([a, c]);
	expect(pruneSelection(selected, [entry(a), entry(b), entry(c)])).toBe(selected);
});
