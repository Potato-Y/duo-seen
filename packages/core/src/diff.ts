import {
	type CellValue,
	type ColumnId,
	deepEqual,
	type Row,
	type RowId,
	type Sheet,
	type Workbook,
} from "./model.ts";
import type { Op } from "./ops.ts";

function byId<T extends { id: string }>(items: readonly T[]): Map<string, T> {
	return new Map(items.map((item) => [item.id, item]));
}

function diffRow(sheet: Sheet, target: Sheet, current: Row, wanted: Row): Op[] {
	const set: Record<ColumnId, CellValue | null> = {};
	const prev: Record<ColumnId, CellValue | null> = {};
	for (const column of target.columns) {
		// A column that this diff adds starts empty, whatever the row held under that id before.
		const had = sheet.columns.some((existing) => existing.id === column.id);
		const old = (had ? current.cells[column.id] : undefined) ?? null;
		const value = wanted.cells[column.id] ?? null;
		if (deepEqual(old, value)) continue;
		set[column.id] = value;
		prev[column.id] = old;
	}
	if (Object.keys(set).length === 0) return [];
	return [{ op: "row.update", sheetId: target.id, rowId: wanted.id, set, prev }];
}

function diffSheet(sheet: Sheet, target: Sheet): Op[] {
	const ops: Op[] = [];
	const sheetId = target.id;

	const targetColumns = byId(target.columns);
	for (const column of sheet.columns) {
		if (!targetColumns.has(column.id))
			ops.push({ op: "column.delete", sheetId, columnId: column.id });
	}
	const currentColumns = byId(sheet.columns);
	let afterColumn: ColumnId | null = null;
	for (const column of target.columns) {
		const existing = currentColumns.get(column.id);
		if (existing === undefined) {
			ops.push({ op: "column.add", sheetId, column, after: afterColumn });
		} else if (!deepEqual(existing, column)) {
			const set: Extract<Op, { op: "column.update" }>["set"] = {};
			const prev: Extract<Op, { op: "column.update" }>["prev"] = {};
			if (existing.name !== column.name) {
				set.name = column.name;
				prev.name = existing.name;
			}
			if (existing.type !== column.type) {
				set.type = column.type;
				prev.type = existing.type;
			}
			if (!deepEqual(existing.options, column.options)) {
				if (column.options !== undefined) set.options = column.options;
				if (existing.options !== undefined) prev.options = existing.options;
			}
			ops.push({ op: "column.update", sheetId, columnId: column.id, set, prev });
		}
		afterColumn = column.id;
	}

	const targetRows = byId(target.rows);
	for (const row of sheet.rows) {
		if (!targetRows.has(row.id)) ops.push({ op: "row.delete", sheetId, rowId: row.id });
	}
	const currentRows = byId(sheet.rows);
	let afterRow: RowId | null = null;
	for (const row of target.rows) {
		const existing = currentRows.get(row.id);
		if (existing === undefined) ops.push({ op: "row.add", sheetId, row, after: afterRow });
		else ops.push(...diffRow(sheet, target, existing, row));

		// A deleted row lost its body, so a row that comes back starts without one.
		const oldBody = (existing && sheet.bodies[row.id]) ?? null;
		const body = target.bodies[row.id] ?? null;
		if (!deepEqual(oldBody, body)) ops.push({ op: "body.set", sheetId, rowId: row.id, body });
		afterRow = row.id;
	}
	return ops;
}

/**
 * The operations that turn the content of `current` (title, info, sheets) into the content of
 * `target`. Items keep their ids. Notes and id counters are not content and stay as they are.
 *
 * There is no move operation, so items that both states share are already in the same order.
 * When a move operation is added, this function must emit it. The restore test catches that.
 */
export function diff(current: Workbook, target: Workbook): Op[] {
	const ops: Op[] = [];

	const set: { title?: string; info?: string } = {};
	const prev: { title?: string } = {};
	if (current.title !== target.title) {
		set.title = target.title;
		prev.title = current.title;
	}
	if (current.info !== target.info) set.info = target.info;
	if (Object.keys(set).length > 0) ops.push({ op: "workbook.update", set, prev });

	const targetSheets = byId(target.sheets);
	for (const sheet of current.sheets) {
		if (!targetSheets.has(sheet.id)) ops.push({ op: "sheet.delete", sheetId: sheet.id });
	}
	const currentSheets = byId(current.sheets);
	let after: Sheet["id"] | null = null;
	for (const sheet of target.sheets) {
		const existing = currentSheets.get(sheet.id);
		if (existing === undefined) {
			const added = { id: sheet.id, name: sheet.name };
			ops.push({ op: "sheet.add", sheet: added, after });
			ops.push(...diffSheet({ ...added, columns: [], rows: [], bodies: {} }, sheet));
		} else {
			if (existing.name !== sheet.name) {
				ops.push({
					op: "sheet.update",
					sheetId: sheet.id,
					set: { name: sheet.name },
					prev: { name: existing.name },
				});
			}
			ops.push(...diffSheet(existing, sheet));
		}
		after = sheet.id;
	}
	return ops;
}
