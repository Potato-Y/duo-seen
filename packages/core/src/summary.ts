import type { CellValue } from "./model.ts";
import { optionNameKey } from "./names.ts";
import type { Change, Op } from "./ops.ts";

/** The words of a change summary. The web client supplies Korean. MCP results use `EN_SUMMARY`. */
export type SummaryMessages = {
	workbookCreated(title: string): string;
	titleChanged(from: string, to: string): string;
	infoChanged(): string;
	sheetAdded(sheet: string): string;
	sheetRenamed(from: string, to: string): string;
	sheetDeleted(sheet: string): string;
	sheetMoved(sheet: string): string;
	columnAdded(sheet: string, column: string): string;
	columnChanged(sheet: string, column: string): string;
	columnDeleted(sheet: string, column: string): string;
	columnMoved(sheet: string, column: string): string;
	rowsAdded(sheet: string, rows: readonly string[]): string;
	rowUpdated(sheet: string, row: string, fields: string): string;
	rowsDeleted(sheet: string, rows: readonly string[]): string;
	rowsMoved(sheet: string, rows: readonly string[]): string;
	bodySet(sheet: string, row: string): string;
	bodyRemoved(sheet: string, row: string): string;
	descriptionEdited(rev: number): string;
	restored(rev: number): string;
	more(count: number): string;
	emptyValue: string;
};

function rowList(rows: readonly string[], noun: string): string {
	return rows.length === 1 ? `${noun} "${rows[0]}"` : `${rows.length} ${noun}s`;
}

export const EN_SUMMARY: SummaryMessages = {
	workbookCreated: (title) => `Created the workbook "${title}"`,
	titleChanged: (from, to) => `Renamed the workbook from "${from}" to "${to}"`,
	infoChanged: () => "Edited the info text",
	sheetAdded: (sheet) => `Added the sheet "${sheet}"`,
	sheetRenamed: (from, to) => `Renamed the sheet "${from}" to "${to}"`,
	sheetDeleted: (sheet) => `Deleted the sheet "${sheet}"`,
	sheetMoved: (sheet) => `Moved the sheet "${sheet}"`,
	columnAdded: (sheet, column) => `${sheet}: added the column "${column}"`,
	columnChanged: (sheet, column) => `${sheet}: changed the column "${column}"`,
	columnDeleted: (sheet, column) => `${sheet}: deleted the column "${column}"`,
	columnMoved: (sheet, column) => `${sheet}: moved the column "${column}"`,
	rowsAdded: (sheet, rows) => `${sheet}: added ${rowList(rows, "row")}`,
	rowUpdated: (sheet, row, fields) => `${sheet}: updated "${row}" (${fields})`,
	rowsDeleted: (sheet, rows) => `${sheet}: deleted ${rowList(rows, "row")}`,
	rowsMoved: (sheet, rows) => `${sheet}: moved ${rowList(rows, "row")}`,
	bodySet: (sheet, row) => `${sheet}: wrote the body of "${row}"`,
	bodyRemoved: (sheet, row) => `${sheet}: removed the body of "${row}"`,
	descriptionEdited: (rev) => `Edited the description of revision ${rev}`,
	restored: (rev) => `Restored revision ${rev}`,
	more: (count) => `and ${count} more`,
	emptyValue: "empty",
};

const MAX_VALUE_LENGTH = 40;
const MAX_FIELDS = 3;

function clip(text: string): string {
	return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text;
}

function valueText(
	value: CellValue | null | undefined,
	columnId: string,
	change: Change,
	m: SummaryMessages,
): string {
	if (value === null || value === undefined) return m.emptyValue;
	const one = (v: string | number | boolean) =>
		change.names[optionNameKey(columnId, String(v))] ?? String(v);
	return clip(Array.isArray(value) ? value.map(one).join(", ") : one(value));
}

type Line = { readonly text: string; readonly minor: boolean };
type RowRunOp = Extract<Op, { op: "row.add" | "row.delete" | "row.move" }>;

function describeOp(
	op: Exclude<Op, RowRunOp>,
	change: Change,
	m: SummaryMessages,
	name: (id: string) => string,
): Line[] {
	const major = (text: string): Line[] => [{ text, minor: false }];
	switch (op.op) {
		case "workbook.create":
			return major(m.workbookCreated(op.title));
		case "workbook.update":
			return [
				...(op.set.title === undefined
					? []
					: major(m.titleChanged(op.prev.title ?? "", op.set.title))),
				...(op.set.info === undefined ? [] : major(m.infoChanged())),
			];
		case "sheet.add":
			return major(m.sheetAdded(op.sheet.name));
		case "sheet.update":
			return major(m.sheetRenamed(op.prev.name, op.set.name));
		case "sheet.delete":
			return major(m.sheetDeleted(name(op.sheetId)));
		case "sheet.move":
			return major(m.sheetMoved(name(op.sheetId)));
		case "column.add":
			return major(m.columnAdded(name(op.sheetId), op.column.name));
		case "column.update": {
			// A new select option that a cell write created is a detail of that write.
			const minor = op.set.name === undefined && op.set.type === undefined;
			return [{ text: m.columnChanged(name(op.sheetId), name(op.columnId)), minor }];
		}
		case "column.delete":
			return major(m.columnDeleted(name(op.sheetId), name(op.columnId)));
		case "column.move":
			return major(m.columnMoved(name(op.sheetId), name(op.columnId)));
		case "row.update": {
			const prev = new Map(Object.entries(op.prev));
			const changed = Object.entries(op.set);
			const fields = changed.slice(0, MAX_FIELDS).map(([columnId, value]) => {
				const from = valueText(prev.get(columnId), columnId, change, m);
				return `${name(columnId)}: ${from} → ${valueText(value, columnId, change, m)}`;
			});
			if (changed.length > MAX_FIELDS) fields.push(m.more(changed.length - MAX_FIELDS));
			return major(m.rowUpdated(name(op.sheetId), name(op.rowId), fields.join(", ")));
		}
		case "body.set":
			return major(
				op.body === null
					? m.bodyRemoved(name(op.sheetId), name(op.rowId))
					: m.bodySet(name(op.sheetId), name(op.rowId)),
			);
		case "change.annotate":
			return major(m.descriptionEdited(op.rev));
		default: {
			const unknown: never = op;
			return major(JSON.stringify(unknown));
		}
	}
}

/**
 * Describes a change in a few short lines, using the names that the change recorded.
 * All row additions in one sheet become one line, and so do all row deletions.
 */
export function summarizeChange(change: Change, m: SummaryMessages, maxLines = 6): string[] {
	if (change.restore !== undefined) return [m.restored(change.restore)];
	const name = (id: string) => change.names[id] ?? id;
	const lines: { readonly render: () => string; readonly minor: boolean }[] = [];
	const runs = new Map<string, string[]>();
	const addedRows = new Set<string>();
	const retyped = new Set<string>(
		change.ops.flatMap((op) =>
			op.op === "column.update" && op.set.type !== undefined ? [op.columnId] : [],
		),
	);

	for (const op of change.ops) {
		if (op.op === "row.add" || op.op === "row.delete" || op.op === "row.move") {
			const key = `${op.op} ${op.sheetId}`;
			let rows = runs.get(key);
			if (rows === undefined) {
				const list: string[] = [];
				const sheet = name(op.sheetId);
				const word = {
					"row.add": m.rowsAdded,
					"row.delete": m.rowsDeleted,
					"row.move": m.rowsMoved,
				}[op.op];
				lines.push({ render: () => word(sheet, list), minor: false });
				runs.set(key, list);
				rows = list;
			}
			const rowId = op.op === "row.add" ? op.row.id : op.rowId;
			if (op.op === "row.add") addedRows.add(rowId);
			rows.push(name(rowId));
			continue;
		}
		// The body of a row that this change added is part of adding the row.
		if (op.op === "body.set" && addedRows.has(op.rowId)) continue;
		// A cell that was converted because its column changed type is a detail of that change.
		const converted = op.op === "row.update" && Object.keys(op.set).every((id) => retyped.has(id));
		for (const line of describeOp(op, change, m, name)) {
			lines.push({ render: () => line.text, minor: line.minor || converted });
		}
	}

	const major = lines.filter((entry) => !entry.minor);
	const shown = (major.length > 0 ? major : lines).map((entry) => entry.render());
	if (shown.length <= maxLines) return shown;
	return [...shown.slice(0, maxLines - 1), m.more(shown.length - maxLines + 1)];
}
