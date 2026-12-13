import { formatCell } from "./column-types.ts";
import type { ColumnType, Sheet } from "./model.ts";

// Written as a character code: a literal byte order mark is invisible in an editor.
const BOM = String.fromCharCode(0xfeff);
const NEEDS_QUOTES = /[",\r\n]/;
const FORMULA_START = /^[=+\-@\t\r]/;

/** Column types whose text a person or an agent wrote freely, so it can look like a formula. */
const FREE_TEXT: ReadonlySet<ColumnType> = new Set(["text", "select", "multi_select", "url"]);

function field(text: string): string {
	return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** RFC 4180 CSV with CRLF line ends. `bom` adds a UTF-8 byte order mark so Excel reads Korean text. */
export function toCsv(records: readonly (readonly string[])[], options: { bom: boolean }): string {
	const lines = records.map((record) => `${record.map(field).join(",")}\r\n`);
	return (options.bom ? BOM : "") + lines.join("");
}

export type SheetCsvOptions = {
	/** Put the row id in a first column named `_id`. */
	readonly rowIds: boolean;
	/** Put `'` before free text that starts with `=`, `+`, `-`, or `@`, so a spreadsheet does not run it. */
	readonly guardFormulas: boolean;
};

export function sheetToRecords(sheet: Sheet, options: SheetCsvOptions): string[][] {
	const guarded = (text: string) =>
		options.guardFormulas && FORMULA_START.test(text) ? `'${text}` : text;
	// A column name is free text as well.
	const header = sheet.columns.map((column) => guarded(column.name));
	const records = sheet.rows.map((row) => {
		const cells = sheet.columns.map((column) => {
			const text = formatCell(row.cells[column.id], column);
			return FREE_TEXT.has(column.type) ? guarded(text) : text;
		});
		return options.rowIds ? [row.id, ...cells] : cells;
	});
	return [options.rowIds ? ["_id", ...header] : header, ...records];
}

/** Takes away the `'` that `guardFormulas` put before a text. */
export function unguardFormula(text: string): string {
	return text.startsWith("'") && FORMULA_START.test(text.slice(1)) ? text.slice(1) : text;
}

export function sheetToCsv(sheet: Sheet, options: SheetCsvOptions): string {
	return toCsv(sheetToRecords(sheet, options), { bom: true });
}
