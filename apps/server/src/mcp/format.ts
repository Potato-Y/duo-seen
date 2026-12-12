import {
	type CellInput,
	type Change,
	type Column,
	type ColumnId,
	DomainError,
	findSheet,
	invalid,
	notFound,
	type Row,
	type RowId,
	RowIdSchema,
	type Sheet,
	SheetIdSchema,
	type Workbook,
	type WorkbookId,
	WorkbookIdSchema,
} from "@duo-seen/core";
import type { CallToolResult } from "@modelcontextprotocol/server";

// Name resolution and result text for the tools. Agents address sheets by name or id, columns
// and options by name, and rows by id (mcp-tools.md).

const MAX_LISTED = 20;

function listed(names: readonly string[]): string {
	const shown = names.slice(0, MAX_LISTED).join(", ");
	return names.length > MAX_LISTED ? `${shown}, and ${names.length - MAX_LISTED} more` : shown;
}

function sameName(a: string, b: string): boolean {
	return a.toLowerCase() === b.toLowerCase();
}

export function workbookIdOf(ref: string): WorkbookId {
	const id = WorkbookIdSchema.safeParse(ref);
	if (!id.success) throw notFound(`Unknown workbook "${ref}". Call list_workbooks for the ids.`);
	return id.data;
}

export function sheetOf(state: Workbook, ref: string): Sheet {
	const byId = SheetIdSchema.safeParse(ref);
	const sheet =
		(byId.success ? findSheet(state, byId.data) : undefined) ??
		state.sheets.find((candidate) => sameName(candidate.name, ref));
	if (sheet === undefined) {
		const names = state.sheets.map((candidate) => candidate.name);
		throw notFound(`Unknown sheet "${ref}". Sheets: ${listed(names) || "none"}.`);
	}
	return sheet;
}

export function columnOf(sheet: Sheet, name: string): Column {
	const column = sheet.columns.find((candidate) => sameName(candidate.name, name));
	if (column === undefined) {
		const names = sheet.columns.map((candidate) => candidate.name);
		throw notFound(`Unknown column "${name}" in sheet "${sheet.name}". Columns: ${listed(names)}.`);
	}
	return column;
}

export function rowIdOf(sheet: Sheet, ref: string): RowId {
	const id = RowIdSchema.safeParse(ref);
	if (!id.success) throw invalid(`"${ref}" is not a row id. Row ids look like "r12".`);
	if (!sheet.rows.some((row: Row) => row.id === id.data)) {
		throw notFound(`Unknown row "${ref}" in sheet "${sheet.name}".`);
	}
	return id.data;
}

/** Cells keyed by column name, as an agent sends them, keyed by column id. */
export function cellsOf(
	sheet: Sheet,
	cells: Readonly<Record<string, CellInput>>,
): Record<ColumnId, CellInput> {
	return Object.fromEntries(
		Object.entries(cells).map(([name, value]) => [columnOf(sheet, name).id, value]),
	);
}

/** A tool result with one text block. A `DomainError` becomes an error result. */
export async function textResult(run: () => Promise<string>): Promise<CallToolResult> {
	try {
		return { content: [{ type: "text", text: await run() }] };
	} catch (error) {
		if (error instanceof DomainError) {
			return { content: [{ type: "text", text: error.message }], isError: true };
		}
		throw error;
	}
}

/** The line that a write tool returns. */
export function writeResult(change: Change | null, created: string[] = []): string {
	if (change === null) return "No change: the values were already set.";
	return created.length === 0 ? `rev ${change.rev}` : `rev ${change.rev}\n${created.join("\n")}`;
}

/** Row ids in the order given, with each run of consecutive ids as a range: `r1-r120, r130`. */
export function idRanges(ids: readonly string[]): string {
	const runs: { first: string; last: string; next: number }[] = [];
	for (const id of ids) {
		const number = Number(id.slice(1));
		const run = runs.at(-1);
		if (run !== undefined && run.next === number) {
			run.last = id;
			run.next = number + 1;
		} else {
			runs.push({ first: id, last: id, next: number + 1 });
		}
	}
	return runs
		.map((run) => (run.first === run.last ? run.first : `${run.first}-${run.last}`))
		.join(", ");
}

/**
 * A rough token count. Clients count a result in tokens, and Korean text takes about one token
 * per character where English takes about one per four.
 */
export function estimateTokens(text: string): number {
	let wide = 0;
	for (let index = 0; index < text.length; index += 1) {
		if (text.charCodeAt(index) > 0x7f) wide += 1;
	}
	return wide + Math.ceil((text.length - wide) / 4);
}

export function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}
