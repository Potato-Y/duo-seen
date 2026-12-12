import { type CellValue, type Column, formatCell, type Sheet, type Workbook } from "@duo-seen/core";
import writeXlsxFile, { type Cell } from "write-excel-file/node";

const MAX_SHEET_NAME = 31;

function cellOf(value: CellValue | undefined, column: Column): Cell {
	switch (column.type) {
		case "number":
			return typeof value === "number" ? value : null;
		case "checkbox":
			return value === true;
		case "date": {
			if (typeof value !== "string") return null;
			const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
			// write-excel-file treats a Date as UTC, so a date-only value is UTC midnight.
			return new Date(Date.UTC(year, month - 1, day));
		}
		case "text":
		case "select":
		case "multi_select":
		case "url": {
			const text = formatCell(value, column);
			return text === "" ? null : text;
		}
		default: {
			const unknown: never = column.type;
			return String(unknown);
		}
	}
}

/** Excel allows 31 characters, no `[]:*?/\`, and unique names without regard to case. */
function sheetNames(sheets: readonly Sheet[]): string[] {
	const taken = new Set<string>();
	return sheets.map((sheet) => {
		const base = sheet.name.replace(/[[\]:*?/\\]/g, "_").slice(0, MAX_SHEET_NAME) || sheet.id;
		let name = base;
		for (let n = 2; taken.has(name.toLowerCase()); n += 1) {
			name = `${base.slice(0, MAX_SHEET_NAME - String(n).length - 1)}-${n}`;
		}
		taken.add(name.toLowerCase());
		return name;
	});
}

/** The workbook as XLSX: one worksheet per sheet, a header row, cells typed by column type. */
export async function workbookToXlsx(workbook: Workbook): Promise<Buffer> {
	const names = sheetNames(workbook.sheets);
	if (workbook.sheets.length === 0) return writeXlsxFile([[]]).toBuffer();
	return writeXlsxFile(
		workbook.sheets.map((sheet, index) => ({
			sheet: names[index] ?? sheet.id,
			data: [
				sheet.columns.map((column) => ({ value: column.name, fontWeight: "bold" as const })),
				...sheet.rows.map((row) =>
					sheet.columns.map((column) => cellOf(row.cells[column.id], column)),
				),
			],
			dateFormat: "yyyy-mm-dd",
		})),
	).toBuffer();
}
