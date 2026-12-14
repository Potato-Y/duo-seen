import {
	type ColumnId,
	type OpInput,
	type RowId,
	type Sheet,
	sheetToRecords,
} from "@duo-seen/core";
import { moveAfter } from "../../shared/move.ts";

export type CellRef = { readonly rowId: RowId; readonly columnId: ColumnId };

/**
 * What a person selected in the grid. It holds ids, so it stays on the same cells when an
 * agent adds, deletes, or moves rows while the selection is on the page.
 */
export type Selection =
	| { readonly kind: "cells"; readonly anchor: CellRef; readonly focus: CellRef }
	| { readonly kind: "rows"; readonly anchor: RowId; readonly focus: RowId }
	| { readonly kind: "all" };

/** The rectangle that a selection covers now, as row and column indexes with both ends included. */
export type Block = {
	readonly top: number;
	readonly bottom: number;
	readonly left: number;
	readonly right: number;
};

/** `null` when nothing is selected, the sheet has no cell, or a selected row or column is gone. */
export function blockOf(selection: Selection | null, sheet: Sheet): Block | null {
	const lastRow = sheet.rows.length - 1;
	const lastColumn = sheet.columns.length - 1;
	if (selection === null || lastRow < 0 || lastColumn < 0) return null;
	if (selection.kind === "all") return { top: 0, bottom: lastRow, left: 0, right: lastColumn };
	const rowOf = (id: RowId) => sheet.rows.findIndex((row) => row.id === id);
	const columnOf = (id: ColumnId) => sheet.columns.findIndex((column) => column.id === id);
	const [rowA, rowB, columnA, columnB] =
		selection.kind === "rows"
			? [rowOf(selection.anchor), rowOf(selection.focus), 0, lastColumn]
			: [
					rowOf(selection.anchor.rowId),
					rowOf(selection.focus.rowId),
					columnOf(selection.anchor.columnId),
					columnOf(selection.focus.columnId),
				];
	if (rowA === -1 || rowB === -1 || columnA === -1 || columnB === -1) return null;
	return {
		top: Math.min(rowA, rowB),
		bottom: Math.max(rowA, rowB),
		left: Math.min(columnA, columnB),
		right: Math.max(columnA, columnB),
	};
}

/**
 * The selection with its far end moved by `rows` and `columns` cells: what Shift and an arrow
 * key do. The far end stays inside the sheet. A row selection moves by rows only.
 */
export function extended(
	selection: Selection,
	sheet: Sheet,
	rows: number,
	columns: number,
): Selection {
	if (selection.kind === "all") return selection;
	const clamp = (index: number, length: number) => Math.min(Math.max(index, 0), length - 1);
	const rowAt = (from: RowId) =>
		sheet.rows[clamp(sheet.rows.findIndex((row) => row.id === from) + rows, sheet.rows.length)]?.id;
	if (selection.kind === "rows") {
		const focus = rowAt(selection.focus);
		return focus === undefined ? selection : { ...selection, focus };
	}
	const rowId = rowAt(selection.focus.rowId);
	const at = sheet.columns.findIndex((column) => column.id === selection.focus.columnId);
	const columnId = sheet.columns[clamp(at + columns, sheet.columns.length)]?.id;
	if (rowId === undefined || columnId === undefined) return selection;
	return { ...selection, focus: { rowId, columnId } };
}

/**
 * The cells of `block` as text, a list of cells for each row. The text is exact: a copy goes to
 * chat and notes as often as to a spreadsheet, and a guard before `-` or `=` would show there.
 */
export function blockRecords(sheet: Sheet, block: Block): string[][] {
	return sheetToRecords(sheet, { rowIds: false, guardFormulas: false })
		.slice(1 + block.top, 2 + block.bottom)
		.map((record) => record.slice(block.left, block.right + 1));
}

/**
 * The inputs that write `records` into the sheet from the top left cell of `block`. Rows past
 * the last row are added. `cut` counts the columns of `records` that have no column to go to.
 */
export function pasteInputs(
	sheet: Sheet,
	block: Block,
	records: readonly (readonly string[])[],
): { inputs: OpInput[]; cut: number } {
	const single = records.length === 1 && records[0]?.length === 1 ? records[0][0] : undefined;
	// One copied cell fills the whole selection, as in a spreadsheet.
	const source =
		single === undefined
			? records
			: Array.from({ length: block.bottom - block.top + 1 }, () =>
					Array.from({ length: block.right - block.left + 1 }, () => single),
				);
	const room = sheet.columns.length - block.left;
	const inputs = source.flatMap((record, offset): OpInput[] => {
		const cells: Record<string, string> = {};
		for (const [index, text] of record.slice(0, room).entries()) {
			const column = sheet.columns[block.left + index];
			if (column !== undefined) cells[column.id] = text;
		}
		const row = sheet.rows[block.top + offset];
		return [
			row === undefined
				? { op: "row.add", sheetId: sheet.id, cells }
				: { op: "row.update", sheetId: sheet.id, rowId: row.id, cells },
		];
	});
	const widest = Math.max(0, ...source.map((record) => record.length));
	return { inputs, cut: Math.max(0, widest - room) };
}

/**
 * The `row.move` inputs that put the rows of `block` in the place of the row at `target`, in
 * their order. Nothing when the target is one of the rows.
 */
export function moveRowsInputs(sheet: Sheet, block: Block, target: number): OpInput[] {
	const ids = sheet.rows.map((row) => row.id);
	const moved = ids.slice(block.top, block.bottom + 1);
	const edge = target > block.bottom ? moved.at(-1) : moved[0];
	const targetId = ids[target];
	if (edge === undefined || targetId === undefined || moved.includes(targetId)) return [];
	let after = moveAfter(ids, edge, targetId);
	if (after === undefined) return [];
	return moved.map((rowId): OpInput => {
		const input = { op: "row.move" as const, sheetId: sheet.id, rowId, after: after ?? null };
		after = rowId;
		return input;
	});
}

/** The `row.delete` inputs for the whole rows that `selection` covers. Nothing for a selection of cells. */
export function deleteRowsInputs(sheet: Sheet, selection: Selection): OpInput[] {
	const block = selection.kind === "cells" ? null : blockOf(selection, sheet);
	if (block === null) return [];
	return sheet.rows
		.slice(block.top, block.bottom + 1)
		.map((row): OpInput => ({ op: "row.delete", sheetId: sheet.id, rowId: row.id }));
}
