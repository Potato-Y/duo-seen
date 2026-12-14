import type { OpInput, RowId, Sheet } from "@duo-seen/core";
import { expect, test } from "vitest";
import { type Log, startLog, write } from "../../../../../packages/core/src/fixtures/scenario.ts";
import {
	type Block,
	blockOf,
	blockRecords,
	deleteRowsInputs,
	extended,
	moveRowsInputs,
	pasteInputs,
	type Selection,
} from "./selection.ts";

/** A sheet with the columns Name (text), Count (number), Done (checkbox) and the rows a to e. */
function start(): Log {
	return startLog("t", [
		{ op: "sheet.add", name: "S", columns: [{ name: "Name", type: "text" }] },
		{ op: "column.add", sheetId: "s1", name: "Count", type: "number" },
		{ op: "column.add", sheetId: "s1", name: "Done", type: "checkbox" },
		...["a", "b", "c", "d", "e"].map(
			(name, index): OpInput => ({
				op: "row.add",
				sheetId: "s1",
				cells: { c1: name, c2: index + 1 },
			}),
		),
	]);
}

function sheetOf(log: Log): Sheet {
	const sheet = log.state.sheets[0];
	if (sheet === undefined) throw new Error("The log has no sheet.");
	return sheet;
}

/** The names of the rows in order, as one word. */
function names(sheet: Sheet): string {
	const first = sheet.columns[0];
	return first === undefined ? "" : sheet.rows.map((row) => row.cells[first.id]).join("");
}

function rowId(sheet: Sheet, index: number): RowId {
	const id = sheet.rows[index]?.id;
	if (id === undefined) throw new Error("No such row.");
	return id;
}

function cells(sheet: Sheet, from: [number, number], to: [number, number]): Selection {
	const ref = ([row, column]: [number, number]) => {
		const rowId = sheet.rows[row]?.id;
		const columnId = sheet.columns[column]?.id;
		if (rowId === undefined || columnId === undefined) throw new Error("No such cell.");
		return { rowId, columnId };
	};
	return { kind: "cells", anchor: ref(from), focus: ref(to) };
}

function rows(sheet: Sheet, from: number, to: number): Selection {
	return { kind: "rows", anchor: rowId(sheet, from), focus: rowId(sheet, to) };
}

function block(selection: Selection, sheet: Sheet): Block {
	const found = blockOf(selection, sheet);
	if (found === null) throw new Error("The selection covers nothing.");
	return found;
}

test("a selection covers the rectangle between its two ends, in either direction", () => {
	const sheet = sheetOf(start());
	expect(blockOf(cells(sheet, [3, 2], [1, 0]), sheet)).toEqual({
		top: 1,
		bottom: 3,
		left: 0,
		right: 2,
	});
	expect(blockOf(rows(sheet, 4, 2), sheet)).toEqual({ top: 2, bottom: 4, left: 0, right: 2 });
	expect(blockOf({ kind: "all" }, sheet)).toEqual({ top: 0, bottom: 4, left: 0, right: 2 });
	expect(blockOf(null, sheet)).toBeNull();
});

test("a selection stays on its rows when another row is added above, and ends when its row is deleted", () => {
	const log = start();
	const selection = cells(sheetOf(log), [1, 0], [2, 1]);
	const added = write(log, [{ op: "row.add", sheetId: "s1", cells: { c1: "new" }, after: null }]);
	expect(blockOf(selection, sheetOf(added))).toEqual({ top: 2, bottom: 3, left: 0, right: 1 });
	const deleted = write(log, [{ op: "row.delete", sheetId: "s1", rowId: rowId(sheetOf(log), 1) }]);
	expect(blockOf(selection, sheetOf(deleted))).toBeNull();
});

test("Shift and an arrow key move the far end and stop at the edge of the sheet", () => {
	const sheet = sheetOf(start());
	const selection = cells(sheet, [1, 1], [1, 1]);
	expect(blockOf(extended(selection, sheet, 2, 1), sheet)).toEqual({
		top: 1,
		bottom: 3,
		left: 1,
		right: 2,
	});
	expect(blockOf(extended(selection, sheet, -9, -9), sheet)).toEqual({
		top: 0,
		bottom: 1,
		left: 0,
		right: 1,
	});
	expect(blockOf(extended(rows(sheet, 1, 1), sheet, 1, 5), sheet)).toEqual({
		top: 1,
		bottom: 2,
		left: 0,
		right: 2,
	});
});

test("the copied text is the exact text of the cells", () => {
	const log = write(start(), [
		{ op: "row.update", sheetId: "s1", rowId: "r2", cells: { c1: "=1+1", c3: true } },
	]);
	const sheet = sheetOf(log);
	expect(blockRecords(sheet, block(cells(sheet, [0, 0], [1, 2]), sheet))).toEqual([
		["a", "1", "false"],
		["=1+1", "2", "true"],
	]);
});

test("copied cells pasted in another place give the same cells, and rows past the end are added", () => {
	const log = write(start(), [
		{ op: "row.update", sheetId: "s1", rowId: "r2", cells: { c1: "=1+1", c3: true } },
	]);
	const sheet = sheetOf(log);
	const copied = blockRecords(sheet, block(rows(sheet, 0, 1), sheet));
	const { inputs, cut } = pasteInputs(sheet, block(cells(sheet, [4, 0], [4, 0]), sheet), copied);
	const pasted = sheetOf(write(log, inputs));
	expect(cut).toBe(0);
	expect(pasted.rows).toHaveLength(6);
	expect(blockRecords(pasted, { top: 4, bottom: 5, left: 0, right: 2 })).toEqual(copied);
	expect(pasted.rows[5]?.cells.c1).toBe("=1+1");
});

test("a paste that is wider than the sheet writes the columns that fit and counts the rest", () => {
	const log = start();
	const sheet = sheetOf(log);
	const { inputs, cut } = pasteInputs(sheet, block(cells(sheet, [0, 1], [0, 1]), sheet), [
		["7", "true", "x", "y"],
	]);
	expect(cut).toBe(2);
	expect(sheetOf(write(log, inputs)).rows[0]?.cells).toEqual({ c1: "a", c2: 7, c3: true });
});

test("one copied cell fills the whole selection", () => {
	const log = start();
	const sheet = sheetOf(log);
	const { inputs } = pasteInputs(sheet, block(cells(sheet, [1, 0], [3, 0]), sheet), [["x"]]);
	expect(names(sheetOf(write(log, inputs)))).toBe("axxxe");
});

test("selected rows dropped on a row below land after it, in their order", () => {
	const log = start();
	const sheet = sheetOf(log);
	expect(
		names(sheetOf(write(log, moveRowsInputs(sheet, block(rows(sheet, 0, 1), sheet), 3)))),
	).toBe("cdabe");
});

test("selected rows dropped on a row above land before it, in their order", () => {
	const log = start();
	const sheet = sheetOf(log);
	expect(
		names(sheetOf(write(log, moveRowsInputs(sheet, block(rows(sheet, 2, 4), sheet), 0)))),
	).toBe("cdeab");
});

test("selected rows dropped on one of themselves move nothing", () => {
	const sheet = sheetOf(start());
	expect(moveRowsInputs(sheet, block(rows(sheet, 1, 3), sheet), 2)).toEqual([]);
});

test("a delete of selected rows removes those rows in one change", () => {
	const log = start();
	const sheet = sheetOf(log);
	const deleted = write(log, deleteRowsInputs(sheet, rows(sheet, 3, 1)));
	expect(names(sheetOf(deleted))).toBe("ae");
	expect(deleted.state.rev).toBe(log.state.rev + 1);
	expect(names(sheetOf(write(log, deleteRowsInputs(sheet, { kind: "all" }))))).toBe("");
});

test("a delete of selected cells, or of rows that are gone, removes nothing", () => {
	const log = start();
	const sheet = sheetOf(log);
	expect(deleteRowsInputs(sheet, cells(sheet, [0, 0], [2, 1]))).toEqual([]);
	const gone = sheetOf(write(log, [{ op: "row.delete", sheetId: "s1", rowId: rowId(sheet, 1) }]));
	expect(deleteRowsInputs(gone, rows(sheet, 1, 2))).toEqual([]);
});
