import { formatCell } from "./column-types.ts";
import {
	type CellValue,
	type Column,
	findColumn,
	findSheet,
	type Row,
	type RowId,
	type Sheet,
	type Workbook,
} from "./model.ts";
import type { Op } from "./ops.ts";

const MAX_LABEL_LENGTH = 60;

/** The display name of a row: the text of its first column, or its id when that is empty. */
export function rowLabel(sheet: Sheet, row: Row): string {
	const first = sheet.columns[0];
	// A label is one line, so a line break in the cell becomes a space.
	const text =
		first === undefined ? "" : formatCell(row.cells[first.id], first).replace(/\s+/g, " ").trim();
	if (text === "") return row.id;
	return text.length > MAX_LABEL_LENGTH ? `${text.slice(0, MAX_LABEL_LENGTH)}…` : text;
}

/** The key under which `names` stores the name of a select option of one column. */
export function optionNameKey(columnId: string, optionId: string): string {
	return `${columnId}/${optionId}`;
}

/**
 * Records the display name of every id that the operations mention, as it was at the time,
 * so the timeline can describe a change after the items are renamed or deleted (ADR 0004).
 */
export function collectNames(
	before: Workbook,
	after: Workbook,
	ops: readonly Op[],
): Record<string, string> {
	const names: Record<string, string> = {};
	const rowIndexes = new Map<Sheet, Map<RowId, Row>>();

	function rowIn(sheet: Sheet | undefined, rowId: RowId): Row | undefined {
		if (sheet === undefined) return undefined;
		let index = rowIndexes.get(sheet);
		if (index === undefined) {
			index = new Map(sheet.rows.map((row) => [row.id, row]));
			rowIndexes.set(sheet, index);
		}
		return index.get(rowId);
	}

	function nameOptions(column: Column | undefined, value: CellValue | null | undefined): void {
		if (column?.options === undefined || value === null || value === undefined) return;
		const ids = Array.isArray(value) ? value : [value];
		for (const option of column.options) {
			if (ids.includes(option.id)) names[optionNameKey(column.id, option.id)] = option.name;
		}
	}

	for (const op of ops) {
		if (op.op === "sheet.add") names[op.sheet.id] = op.sheet.name;
		if (!("sheetId" in op)) continue;

		const sheetAfter = findSheet(after, op.sheetId);
		const sheetBefore = findSheet(before, op.sheetId);
		const sheet = sheetAfter ?? sheetBefore;
		if (sheet !== undefined) names[op.sheetId] = sheet.name;

		if ("rowId" in op || op.op === "row.add") {
			const rowId = op.op === "row.add" ? op.row.id : op.rowId;
			const rowAfter = rowIn(sheetAfter, rowId);
			const rowBefore = rowIn(sheetBefore, rowId);
			if (sheetAfter !== undefined && rowAfter !== undefined) {
				names[rowId] = rowLabel(sheetAfter, rowAfter);
			} else if (sheetBefore !== undefined && rowBefore !== undefined) {
				names[rowId] = rowLabel(sheetBefore, rowBefore);
			}
		}

		if (op.op === "column.add") names[op.column.id] = op.column.name;
		if (op.op === "column.update" || op.op === "column.delete" || op.op === "column.move") {
			const column =
				(sheetAfter && findColumn(sheetAfter, op.columnId)) ??
				(sheetBefore && findColumn(sheetBefore, op.columnId));
			if (column) names[op.columnId] = column.name;
		}
		if (op.op === "row.update") {
			for (const column of [...(sheetAfter?.columns ?? []), ...(sheetBefore?.columns ?? [])]) {
				if (!(column.id in op.set)) continue;
				names[column.id] ??= column.name;
			}
			for (const column of sheetAfter?.columns ?? []) nameOptions(column, op.set[column.id]);
			for (const column of sheetBefore?.columns ?? []) nameOptions(column, op.prev[column.id]);
		}
	}
	return names;
}
