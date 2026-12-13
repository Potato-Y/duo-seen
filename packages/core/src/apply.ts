import {
	type Cells,
	type CellValue,
	type Column,
	hasOptions,
	type IdCounters,
	type Row,
	type RowId,
	type Sheet,
	type SheetId,
	type Workbook,
	type WorkbookId,
} from "./model.ts";
import type { Change, Op } from "./ops.ts";

// Replay runs this file and nothing else, so it is part of the file format (ADR 0004).
// It only assigns, inserts, and removes. It never parses, converts, or picks a default.

/** Thrown when an operation does not fit the state. The log is corrupt or from a newer version. */
export class ReplayError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ReplayError";
	}
}

function numberOf(id: string): number {
	return Number(id.slice(1));
}

function bump(next: IdCounters, kind: keyof IdCounters, id: string): IdCounters {
	const needed = numberOf(id) + 1;
	return next[kind] >= needed ? next : { ...next, [kind]: needed };
}

function bumpOptions(next: IdCounters, column: Pick<Column, "options">): IdCounters {
	return (column.options ?? []).reduce((acc, option) => bump(acc, "option", option.id), next);
}

function insertAfter<T extends { id: string }>(
	list: readonly T[],
	item: T,
	after: string | null,
	what: string,
): T[] {
	if (list.some((existing) => existing.id === item.id)) {
		throw new ReplayError(`${what} ${item.id} already exists.`);
	}
	if (after === null) return [item, ...list];
	const index = list.findIndex((existing) => existing.id === after);
	if (index === -1) throw new ReplayError(`Cannot insert ${what} after unknown ${after}.`);
	return [...list.slice(0, index + 1), item, ...list.slice(index + 1)];
}

/** Moves the item with `id` to follow `after`, or to the front when `after` is `null`. */
function moveAfter<T extends { id: string }>(
	list: readonly T[],
	id: string,
	after: string | null,
	what: string,
): T[] {
	const item = list.find((existing) => existing.id === id);
	if (item === undefined) throw new ReplayError(`Unknown ${what} ${id}.`);
	if (after === id) throw new ReplayError(`Cannot move ${what} ${id} after itself.`);
	return insertAfter(
		list.filter((existing) => existing.id !== id),
		item,
		after,
		what,
	);
}

function without<V>(record: Readonly<Record<string, V>>, key: string): Record<string, V> {
	const { [key]: _removed, ...rest } = record;
	return rest;
}

function updateSheet(state: Workbook, sheetId: SheetId, update: (sheet: Sheet) => Sheet): Workbook {
	let found = false;
	const sheets = state.sheets.map((sheet) => {
		if (sheet.id !== sheetId) return sheet;
		found = true;
		return update(sheet);
	});
	if (!found) throw new ReplayError(`Unknown sheet ${sheetId}.`);
	return { ...state, sheets };
}

function updateRow(sheet: Sheet, rowId: RowId, update: (row: Row) => Row): Sheet {
	let found = false;
	const rows = sheet.rows.map((row) => {
		if (row.id !== rowId) return row;
		found = true;
		return update(row);
	});
	if (!found) throw new ReplayError(`Unknown row ${rowId} in sheet ${sheet.id}.`);
	return { ...sheet, rows };
}

export function applyOp(state: Workbook, op: Op): Workbook {
	switch (op.op) {
		case "workbook.create":
			throw new ReplayError("workbook.create is valid only as the first operation of revision 1.");
		case "workbook.update":
			return {
				...state,
				title: op.set.title ?? state.title,
				info: op.set.info ?? state.info,
			};
		case "sheet.add": {
			const sheet: Sheet = { ...op.sheet, columns: [], rows: [], bodies: {} };
			return {
				...state,
				sheets: insertAfter(state.sheets, sheet, op.after, "sheet"),
				next: bump(state.next, "sheet", sheet.id),
			};
		}
		case "sheet.update":
			return updateSheet(state, op.sheetId, (sheet) => ({ ...sheet, name: op.set.name }));
		case "sheet.delete": {
			const sheets = state.sheets.filter((sheet) => sheet.id !== op.sheetId);
			if (sheets.length === state.sheets.length) {
				throw new ReplayError(`Unknown sheet ${op.sheetId}.`);
			}
			return { ...state, sheets };
		}
		case "sheet.move":
			return { ...state, sheets: moveAfter(state.sheets, op.sheetId, op.after, "sheet") };
		case "column.add": {
			const next = bumpOptions(bump(state.next, "column", op.column.id), op.column);
			const updated = updateSheet(state, op.sheetId, (sheet) => ({
				...sheet,
				columns: insertAfter(sheet.columns, op.column, op.after, "column"),
			}));
			return { ...updated, next };
		}
		case "column.update": {
			const updated = updateSheet(state, op.sheetId, (sheet) => {
				let found = false;
				const columns = sheet.columns.map((column) => {
					if (column.id !== op.columnId) return column;
					found = true;
					const { options: oldOptions, ...rest } = column;
					const type = op.set.type ?? column.type;
					const options = op.set.options ?? oldOptions;
					const merged: Column = { ...rest, name: op.set.name ?? column.name, type };
					// A column that is not a select type has no options.
					return hasOptions(type) && options !== undefined ? { ...merged, options } : merged;
				});
				if (!found) throw new ReplayError(`Unknown column ${op.columnId}.`);
				return { ...sheet, columns };
			});
			return { ...updated, next: bumpOptions(state.next, op.set) };
		}
		case "column.delete":
			return updateSheet(state, op.sheetId, (sheet) => {
				const columns = sheet.columns.filter((column) => column.id !== op.columnId);
				if (columns.length === sheet.columns.length) {
					throw new ReplayError(`Unknown column ${op.columnId}.`);
				}
				const rows = sheet.rows.map((row) =>
					op.columnId in row.cells ? { ...row, cells: without(row.cells, op.columnId) } : row,
				);
				return { ...sheet, columns, rows };
			});
		case "column.move":
			return updateSheet(state, op.sheetId, (sheet) => ({
				...sheet,
				columns: moveAfter(sheet.columns, op.columnId, op.after, "column"),
			}));
		case "row.add": {
			const updated = updateSheet(state, op.sheetId, (sheet) => ({
				...sheet,
				rows: insertAfter(sheet.rows, op.row, op.after, "row"),
			}));
			return { ...updated, next: bump(state.next, "row", op.row.id) };
		}
		case "row.update":
			return updateSheet(state, op.sheetId, (sheet) =>
				updateRow(sheet, op.rowId, (row) => {
					const merged = Object.entries({ ...row.cells, ...op.set });
					const cells: Cells = Object.fromEntries(
						merged.filter((entry): entry is [string, CellValue] => entry[1] !== null),
					);
					return { ...row, cells };
				}),
			);
		case "row.delete":
			return updateSheet(state, op.sheetId, (sheet) => {
				const rows = sheet.rows.filter((row) => row.id !== op.rowId);
				if (rows.length === sheet.rows.length) {
					throw new ReplayError(`Unknown row ${op.rowId} in sheet ${sheet.id}.`);
				}
				const bodies = op.rowId in sheet.bodies ? without(sheet.bodies, op.rowId) : sheet.bodies;
				return { ...sheet, rows, bodies };
			});
		case "row.move":
			return updateSheet(state, op.sheetId, (sheet) => ({
				...sheet,
				rows: moveAfter(sheet.rows, op.rowId, op.after, "row"),
			}));
		case "body.set":
			return updateSheet(state, op.sheetId, (sheet) => {
				if (!sheet.rows.some((row) => row.id === op.rowId)) {
					throw new ReplayError(`Unknown row ${op.rowId} in sheet ${sheet.id}.`);
				}
				const bodies =
					op.body === null
						? without(sheet.bodies, op.rowId)
						: { ...sheet.bodies, [op.rowId]: op.body };
				return { ...sheet, bodies };
			});
		case "change.annotate":
			return { ...state, notes: { ...state.notes, [op.rev]: op.reason } };
		default: {
			const unknown: never = op;
			throw new ReplayError(`Unknown operation: ${JSON.stringify(unknown)}`);
		}
	}
}

function applyOps(state: Workbook, ops: readonly Op[]): Workbook {
	return ops.reduce(applyOp, state);
}

/** The state before any change, used to build revision 1. */
export function emptyWorkbook(id: WorkbookId, title: string, ts: string): Workbook {
	return {
		id,
		title,
		info: "",
		rev: 0,
		createdAt: ts,
		updatedAt: ts,
		sheets: [],
		next: { sheet: 1, column: 1, row: 1, option: 1 },
		notes: {},
	};
}

/** Applies one change. The change must be the next revision. */
export function applyChange(state: Workbook, change: Change): Workbook {
	if (change.rev !== state.rev + 1) {
		throw new ReplayError(`Expected revision ${state.rev + 1} but got ${change.rev}.`);
	}
	return { ...applyOps(state, change.ops), rev: change.rev, updatedAt: change.ts };
}

/** Builds the workbook from its change log, up to and including revision `upTo`. */
export function replay(
	id: WorkbookId,
	changes: readonly Change[],
	upTo = changes.length,
): Workbook {
	const [first, ...rest] = changes.slice(0, upTo);
	const create = first?.ops[0];
	if (first === undefined || first.rev !== 1 || create?.op !== "workbook.create") {
		throw new ReplayError("A change log must start with workbook.create at revision 1.");
	}
	const created = applyOps(emptyWorkbook(id, create.title, first.ts), first.ops.slice(1));
	return rest.reduce(applyChange, { ...created, rev: 1 });
}
