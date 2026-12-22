import {
	type Column,
	describeBodyCatalog,
	EN_SUMMARY,
	estimateTokens,
	formatCell,
	invalid,
	type Row,
	type Sheet,
	summarizeChange,
	toCsv,
} from "@duo-seen/core";
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { Caller, WorkbookService } from "../service/workbook-service.ts";
import { columnOf, oneLine, rowIdOf, sheetOf, textResult, workbookIdOf } from "./format.ts";

const READ_ONLY = { readOnlyHint: true };

/** A result stops growing here, so a default call stays within a small context budget (ADR 0009). */
const MAX_RESULT_TOKENS = 6000;
const MAX_REASON_CHARS = 300;

/** The longest run of `items`, from the start or from the end, that fits the budget. At least one. */
function withinBudget<T>(
	items: readonly T[],
	text: (item: T) => string,
	keep: "first" | "last",
): T[] {
	const ordered = keep === "first" ? items : items.toReversed();
	const kept: T[] = [];
	let total = 0;
	for (const item of ordered) {
		total += estimateTokens(text(item)) + 1;
		if (kept.length > 0 && total > MAX_RESULT_TOKENS) break;
		kept.push(item);
	}
	return keep === "first" ? kept : kept.reverse();
}

/** A column with more options than this lists the first ones and counts the rest. */
const MAX_OPTIONS_SHOWN = 30;

function columnText(column: Column): string {
	const names = column.options?.map((option) => option.name);
	const rest = (names?.length ?? 0) - MAX_OPTIONS_SHOWN;
	const shown = names?.slice(0, MAX_OPTIONS_SHOWN).join(", ");
	const options = shown === undefined || rest <= 0 ? shown : `${shown}, +${rest} more`;
	return options === undefined
		? `${column.name} (${column.type})`
		: `${column.name} (${column.type}: ${options})`;
}

function cut(text: string, max: number): string {
	return max > 0 && text.length > max
		? `${text.slice(0, max)}…[+${text.length - max} chars]`
		: text;
}

function matches(row: Row, column: Column, value: string): boolean {
	const text = formatCell(row.cells[column.id], column).toLowerCase();
	const wanted = value.toLowerCase();
	return column.type === "multi_select" ? text.split(", ").includes(wanted) : text === wanted;
}

function selectRows(
	sheet: Sheet,
	columns: readonly Column[],
	args: {
		filter?: Record<string, string> | undefined;
		search?: string | undefined;
		row_ids?: string[] | undefined;
	},
): readonly Row[] {
	let rows = sheet.rows;
	if (args.row_ids !== undefined) {
		const ids = new Set(args.row_ids.map((ref) => rowIdOf(sheet, ref)));
		rows = rows.filter((row) => ids.has(row.id));
	}
	for (const [name, value] of Object.entries(args.filter ?? {})) {
		const column = columnOf(sheet, name);
		rows = rows.filter((row) => matches(row, column, value));
	}
	const search = args.search?.toLowerCase();
	if (search !== undefined && search !== "") {
		rows = rows.filter((row) =>
			columns.some((column) =>
				formatCell(row.cells[column.id], column).toLowerCase().includes(search),
			),
		);
	}
	return rows;
}

/** Where an export URL points: this server as the agent reached it. */
export type ExportLinks = { readonly origin: string; readonly tokenRequired: boolean };

/** The lines of a list that is newest first. The cut drops the oldest and counts them. */
function newestFirst(all: readonly string[], older: string): string {
	const lines = withinBudget(all, (line) => line, "first");
	if (lines.length < all.length) lines.push(`and ${all.length - lines.length} ${older}`);
	return lines.join("\n");
}

const ExportFormat = z.enum(["xlsx", "csv", "html", "html_zip"]);

/** The HTTP export route of a format, after `/api/workbooks/:id/` (http-api.md). */
function exportPath(format: z.infer<typeof ExportFormat>, sheetId: string, lang: string): string {
	switch (format) {
		case "xlsx":
			return "export.xlsx";
		case "csv":
			return `sheets/${sheetId}/export.csv`;
		case "html":
			return `export.html?lang=${lang}`;
		case "html_zip":
			return `export-html.zip?lang=${lang}`;
		default: {
			const unknown: never = format;
			return unknown;
		}
	}
}

export function registerReadTools(
	server: McpServer,
	service: WorkbookService,
	caller: (ctx: unknown) => Caller,
	links: ExportLinks,
): void {
	server.registerTool(
		"list_workbooks",
		{
			description:
				"List workbooks, newest first: id, title, folder, rev, last update, and sheets with row counts. Pass folder to list only that folder and the folders inside it. Pass trash: true to list the trash instead, with the folder each was in and who deleted it, when, and why.",
			inputSchema: z.object({
				folder: z.string().optional().describe("A folder path such as research/batteries."),
				trash: z.boolean().optional().describe("List the workbooks in the trash."),
			}),
			annotations: READ_ONLY,
		},
		(args, ctx) =>
			textResult(async () => {
				const where = args.folder === undefined ? "" : ` from /${args.folder}`;
				if (args.trash === true) {
					const entries = await service.listTrash(caller(ctx), args.folder);
					if (entries.length === 0) return `The trash holds no workbooks${where}.`;
					const all = entries.map((entry) => {
						const by = entry.actor === null ? "unknown" : `${entry.actor.kind} ${entry.actor.name}`;
						const reason =
							entry.reason === null ? "-" : cut(oneLine(entry.reason), MAX_REASON_CHARS);
						return `${entry.id} | ${entry.title} | from /${entry.folder} | deleted ${entry.deletedAt} | by ${by} | ${reason}`;
					});
					return newestFirst(all, "older entries");
				}
				const { workbooks } = await service.listWorkbooks(caller(ctx), args.folder);
				if (workbooks.length === 0) {
					return args.folder === undefined
						? "No workbooks yet. Create one with create_workbook."
						: `No workbooks in /${args.folder}.`;
				}
				const all = workbooks.map((workbook) => {
					const sheets = workbook.sheets.map((sheet) => `${sheet.name} (${sheet.rows} rows)`);
					return `${workbook.id} | ${workbook.title} | /${workbook.folder} | rev ${workbook.rev} | updated ${workbook.updatedAt} | ${sheets.join(", ")}`;
				});
				return newestFirst(all, "older workbooks");
			}),
	);

	server.registerTool(
		"export_workbook",
		{
			description:
				"Get the URL that downloads a workbook as xlsx, csv (one sheet), html (one file), or html_zip (small linked pages). Fetch it yourself. This tool writes no file and returns no file content.",
			inputSchema: z.object({
				workbook: z.string(),
				format: ExportFormat,
				sheet: z.string().optional().describe("Sheet name or id. Required for csv."),
				lang: z.enum(["en", "ko"]).default("en").describe("Language of the HTML page text."),
			}),
			annotations: READ_ONLY,
		},
		(args, ctx) =>
			textResult(async () => {
				const state = await service.getWorkbook(caller(ctx), workbookIdOf(args.workbook));
				if (args.format === "csv" && args.sheet === undefined) {
					throw invalid("A csv export is one sheet: pass sheet with its name or id.");
				}
				const sheetId = args.sheet === undefined ? "" : sheetOf(state, args.sheet).id;
				const path = exportPath(args.format, sheetId, args.lang);
				const url = `${links.origin}/api/workbooks/${encodeURIComponent(state.id)}/${path}`;
				return links.tokenRequired
					? `${url}\nThis server needs the access token: send it as "Authorization: Bearer <token>".`
					: url;
			}),
	);

	server.registerTool(
		"get_workbook",
		{
			description:
				"Get a workbook's title, folder, rev, info text, and per sheet its id, name, row count, and columns with types and options. Call this before reading or writing rows.",
			inputSchema: z.object({
				workbook: z.string().describe("The workbook id, or duo-seen:<id>."),
				max_info_chars: z
					.int()
					.min(0)
					.default(4000)
					.describe("Cut a longer info text. 0: no limit."),
			}),
			annotations: READ_ONLY,
		},
		(args, ctx) =>
			textResult(async () => {
				const { workbook: state, folder } = await service.getWorkbookWithFolder(
					caller(ctx),
					workbookIdOf(args.workbook),
				);
				const lines = [
					`${state.title} | id ${state.id} | folder /${folder} | rev ${state.rev} | updated ${state.updatedAt}`,
				];
				const info = cut(state.info, args.max_info_chars);
				lines.push(info === "" ? "Info: (empty)" : `Info:\n${info}`);
				for (const sheet of state.sheets) {
					lines.push(`Sheet ${sheet.id} "${sheet.name}" (${sheet.rows.length} rows)`);
					for (const column of sheet.columns) lines.push(`  - ${columnText(column)}`);
				}
				return lines.join("\n");
			}),
	);

	server.registerTool(
		"read_rows",
		{
			description:
				"Read rows of one sheet as CSV (first columns _id and _body), then a status line. Pick columns, filter by exact cell text, search text, or give row ids. Pages with offset and limit.",
			inputSchema: z.object({
				workbook: z.string(),
				sheet: z.string().describe("Sheet name or id."),
				columns: z.array(z.string()).optional().describe("Column names to return. Default: all."),
				filter: z
					.record(z.string(), z.string())
					.optional()
					.describe("Column name to cell text. Matches without regard to case."),
				search: z.string().optional().describe("Text that must appear in a returned column."),
				row_ids: z.array(z.string()).optional(),
				offset: z.int().min(0).default(0),
				limit: z.int().min(1).max(500).default(50),
				max_cell_chars: z.int().min(0).default(200).describe("Cut longer cells. 0: no limit."),
			}),
			annotations: READ_ONLY,
		},
		(args, ctx) =>
			textResult(async () => {
				const state = await service.getWorkbook(caller(ctx), workbookIdOf(args.workbook));
				const sheet = sheetOf(state, args.sheet);
				const columns = args.columns?.map((name) => columnOf(sheet, name)) ?? sheet.columns;
				const rows = selectRows(sheet, columns, args);
				const page = rows.slice(args.offset, args.offset + args.limit);
				const header = ["_id", "_body", ...columns.map((column) => column.name)];
				const all = page.map((row) => [
					row.id,
					row.id in sheet.bodies ? "1" : "",
					...columns.map((column) =>
						cut(formatCell(row.cells[column.id], column), args.max_cell_chars),
					),
				]);
				const records = withinBudget(all, (record) => record.join(","), "first");
				const end = args.offset + records.length;
				const range = records.length === 0 ? "0" : `${args.offset + 1}-${end}`;
				const more =
					records.length < all.length
						? ` | stopped at the size limit, continue with offset ${end}`
						: "";
				const status = `rows ${range} of ${rows.length} matched (sheet has ${sheet.rows.length}) | rev ${state.rev}${more}`;
				return `${toCsv([header, ...records], { bom: false })}${status}`;
			}),
	);

	server.registerTool(
		"read_body",
		{
			description:
				"Read the body of one row as JSON. A body is the detail page shown when the row is opened.",
			inputSchema: z.object({ workbook: z.string(), sheet: z.string(), row_id: z.string() }),
			annotations: READ_ONLY,
		},
		(args, ctx) =>
			textResult(async () => {
				const state = await service.getWorkbook(caller(ctx), workbookIdOf(args.workbook));
				const sheet = sheetOf(state, args.sheet);
				const rowId = rowIdOf(sheet, args.row_id);
				const body = sheet.bodies[rowId];
				return body === undefined ? `Row ${rowId} has no body.` : JSON.stringify(body);
			}),
	);

	server.registerTool(
		"get_changes",
		{
			description:
				"List changes, one line each: rev, time, actor, reason, summary. Pass since_rev with the last rev you saw to catch up on what a person changed. Without it, returns the latest changes.",
			inputSchema: z.object({
				workbook: z.string(),
				since_rev: z.int().min(0).optional(),
				limit: z.int().min(1).max(200).default(50),
			}),
			annotations: READ_ONLY,
		},
		(args, ctx) =>
			textResult(async () => {
				const since = args.since_rev;
				const id = workbookIdOf(args.workbook);
				const { notes } = await service.getWorkbook(caller(ctx), id);
				const changes = await service.getChanges(caller(ctx), id, {
					limit: args.limit,
					...(since === undefined
						? { from: "newest" as const }
						: { since, from: "oldest" as const }),
				});
				if (changes.length === 0) return `No changes after rev ${since ?? 0}.`;
				const ordered = since === undefined ? changes.toReversed() : changes;
				const entries = ordered
					// A change that only edits a description shows up as the description of its target.
					.filter((change) => !change.ops.every((op) => op.op === "change.annotate"))
					.map((change) => {
						const summary = summarizeChange(change, EN_SUMMARY).join("; ");
						const description = notes[change.rev] ?? change.reason;
						const reason = description === null ? "-" : cut(oneLine(description), MAX_REASON_CHARS);
						const text = `rev ${change.rev} | ${change.ts} | ${change.actor.kind} ${change.actor.name} | ${reason} | ${summary}`;
						return { rev: change.rev, text };
					});
				// Catching up reads forward from since_rev. The latest view keeps the newest changes.
				const kept = withinBudget(
					entries,
					(entry) => entry.text,
					since === undefined ? "last" : "first",
				);
				const lines = kept.map((entry) => entry.text);
				const last = ordered.at(-1)?.rev;
				const lastShown = kept.at(-1)?.rev ?? last;
				const full = ordered.length === args.limit || kept.length < entries.length;
				if (since !== undefined && full && lastShown !== undefined) {
					lines.push(`More changes may follow: call again with since_rev ${lastShown}.`);
				}
				const firstShown = kept.at(0)?.rev;
				if (since === undefined && firstShown !== undefined && firstShown > 1) {
					lines.unshift(
						`Showing the latest changes, from rev ${firstShown}. For earlier ones, pass since_rev (0 starts at the first).`,
					);
				}
				return lines.join("\n") || `No changes after rev ${since ?? 0}.`;
			}),
	);

	server.registerTool(
		"describe_body_format",
		{
			description:
				"Describe the components a row body may use, with their props and one example. Call before write_body.",
			annotations: READ_ONLY,
		},
		() => textResult(async () => describeBodyCatalog()),
	);
}
