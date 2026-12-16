import {
	COLUMN_TYPES,
	DomainError,
	notFound,
	type OpInput,
	type Sheet,
	type Workbook,
} from "@duo-seen/core";
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { type Caller, DEFAULT_SHEET, type WorkbookService } from "../service/workbook-service.ts";
import {
	cellsOf,
	columnOf,
	idRanges,
	rowIdOf,
	sheetOf,
	textResult,
	workbookIdOf,
	writeResult,
} from "./format.ts";

const Reason = z
	.string()
	.trim()
	.min(1, "A reason is required: say why you make this change.")
	.describe("Why you make this change. The person sees it in the timeline.");
const ColumnType = z.enum(COLUMN_TYPES);
const NewColumn = z.object({
	name: z.string(),
	type: ColumnType,
	options: z.array(z.string()).optional(),
});
const CellValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);
const Body = z.record(z.string(), z.unknown()).describe("A body spec. See describe_body_format.");

const Action = z.discriminatedUnion("action", [
	z.object({ action: z.literal("set_title"), title: z.string() }),
	z.object({ action: z.literal("set_info"), info: z.string() }),
	z.object({
		action: z.literal("add_sheet"),
		name: z.string(),
		columns: z.array(NewColumn).optional(),
	}),
	z.object({ action: z.literal("rename_sheet"), sheet: z.string(), name: z.string() }),
	z.object({ action: z.literal("delete_sheet"), sheet: z.string() }),
	z.object({
		action: z.literal("add_column"),
		sheet: z.string(),
		...NewColumn.shape,
		after: z.string().nullable().optional().describe("Column name to follow. null: first."),
	}),
	z.object({
		action: z.literal("update_column"),
		sheet: z.string(),
		column: z.string(),
		name: z.string().optional(),
		type: ColumnType.optional(),
		options: z
			.array(z.string())
			.optional()
			.describe("The full list of option names. An option left out is removed from its cells."),
		rename_options: z
			.record(z.string(), z.string())
			.optional()
			.describe("Old option name to new name. Cells keep the option."),
	}),
	z.object({ action: z.literal("delete_column"), sheet: z.string(), column: z.string() }),
	z.object({
		action: z.literal("move_sheet"),
		sheet: z.string(),
		after: z.string().nullable().describe("Sheet to follow. null: first."),
	}),
	z.object({
		action: z.literal("move_column"),
		sheet: z.string(),
		column: z.string(),
		after: z.string().nullable().describe("Column name to follow. null: first."),
	}),
]);
type Action = z.infer<typeof Action>;

const Folder = z
	.string()
	.describe('A folder path such as research/batteries. "" is the top level.');

const LibraryAction = z.discriminatedUnion("action", [
	z.object({ action: z.literal("move_workbook"), workbook: z.string(), folder: Folder }),
	z.object({ action: z.literal("delete_workbook"), workbook: z.string() }),
	z.object({
		action: z.literal("restore_workbook"),
		workbook: z.string(),
		folder: Folder.optional().describe("Default: the folder it was in."),
	}),
	z.object({ action: z.literal("create_folder"), path: Folder }),
	z.object({
		action: z.literal("move_folder"),
		from: Folder,
		to: Folder.describe("The whole new path. A rename changes only the last name."),
	}),
	z.object({ action: z.literal("delete_folder"), path: Folder }),
]);
type LibraryAction = z.infer<typeof LibraryAction>;

/** Runs one action of `edit_library` and returns its line of the result. */
async function runLibraryAction(
	service: WorkbookService,
	caller: Caller,
	action: LibraryAction,
	reason: string,
): Promise<string> {
	switch (action.action) {
		case "move_workbook": {
			const id = workbookIdOf(action.workbook);
			return `moved ${id} to /${await service.moveWorkbook(caller, id, action.folder, reason)}`;
		}
		case "delete_workbook": {
			const id = workbookIdOf(action.workbook);
			await service.deleteWorkbook(caller, id, reason);
			return `moved ${id} to the trash`;
		}
		case "restore_workbook": {
			const id = workbookIdOf(action.workbook);
			const folder = await service.restoreFromTrash(caller, id, action.folder, reason);
			return `restored ${id} from the trash to /${folder}`;
		}
		case "create_folder":
			return `created /${await service.createFolder(caller, action.path, reason)}`;
		case "move_folder": {
			const to = await service.moveFolder(caller, action.from, action.to, reason);
			return `moved /${action.from} to /${to}`;
		}
		case "delete_folder": {
			const count = await service.deleteFolder(caller, action.path, reason);
			return `deleted /${action.path}, ${count} workbook${count === 1 ? "" : "s"} moved to the trash`;
		}
		default: {
			const unknown: never = action;
			return unknown;
		}
	}
}

/** Defined only when present, for `exactOptionalPropertyTypes`. */
function given<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
	const entry: Partial<Record<K, V>> = {};
	if (value !== undefined) entry[key] = value;
	return entry;
}

// Names are resolved against the state before the write. A sheet that an earlier action of the
// same call adds cannot be addressed yet: give its columns in add_sheet.
function inputOf(state: Workbook, action: Action): OpInput {
	switch (action.action) {
		case "set_title":
			return { op: "workbook.update", title: action.title };
		case "set_info":
			return { op: "workbook.update", info: action.info };
		case "add_sheet":
			return { op: "sheet.add", name: action.name, ...given("columns", action.columns) };
		case "rename_sheet":
			return { op: "sheet.update", sheetId: sheetOf(state, action.sheet).id, name: action.name };
		case "delete_sheet":
			return { op: "sheet.delete", sheetId: sheetOf(state, action.sheet).id };
		case "add_column": {
			const sheet = sheetOf(state, action.sheet);
			const after =
				action.after === undefined || action.after === null
					? action.after
					: columnOf(sheet, action.after).id;
			return {
				op: "column.add",
				sheetId: sheet.id,
				name: action.name,
				type: action.type,
				...given("options", action.options),
				...given("after", after),
			};
		}
		case "update_column": {
			const sheet = sheetOf(state, action.sheet);
			const column = columnOf(sheet, action.column);
			const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
			const renames = Object.entries(action.rename_options ?? {});
			const current = column.options ?? [];
			const unknown = renames.find(([from]) => !current.some((option) => same(option.name, from)));
			if (unknown !== undefined) {
				const names = current.map((option) => option.name).join(", ") || "none";
				throw notFound(
					`Unknown option "${unknown[0]}" in column "${column.name}". Options: ${names}.`,
				);
			}
			// A renamed option keeps its id, so the cells that hold it keep their value.
			const renamed = current.map((option) => ({
				id: option.id,
				name: renames.find(([from]) => same(from, option.name))?.[1] ?? option.name,
			}));
			const listed = action.options?.map((name) => {
				const existing = renamed.find((option) => same(option.name, name));
				return existing === undefined ? { name } : { id: existing.id, name };
			});
			const options = listed ?? (renames.length > 0 ? renamed : undefined);
			return {
				op: "column.update",
				sheetId: sheet.id,
				columnId: column.id,
				...given("name", action.name),
				...given("type", action.type),
				...given("options", options),
			};
		}
		case "delete_column": {
			const sheet = sheetOf(state, action.sheet);
			return {
				op: "column.delete",
				sheetId: sheet.id,
				columnId: columnOf(sheet, action.column).id,
			};
		}
		case "move_sheet":
			return {
				op: "sheet.move",
				sheetId: sheetOf(state, action.sheet).id,
				after: action.after === null ? null : sheetOf(state, action.after).id,
			};
		case "move_column": {
			const sheet = sheetOf(state, action.sheet);
			return {
				op: "column.move",
				sheetId: sheet.id,
				columnId: columnOf(sheet, action.column).id,
				after: action.after === null ? null : columnOf(sheet, action.after).id,
			};
		}
		default: {
			const unknown: never = action;
			return unknown;
		}
	}
}

function rowInputs(
	sheet: Sheet,
	rows: readonly {
		id?: string | undefined;
		cells?: Record<string, z.infer<typeof CellValue>> | undefined;
		body?: Record<string, unknown> | undefined;
		after?: string | null | undefined;
	}[],
): OpInput[] {
	return rows.flatMap((row): OpInput[] => {
		const cells = cellsOf(sheet, row.cells ?? {});
		// `after` names a row that exists before this call: the id of a row that the same call
		// adds is not known yet.
		const after =
			row.after === undefined || row.after === null ? row.after : rowIdOf(sheet, row.after);
		if (row.id === undefined) {
			const add: OpInput = { op: "row.add", sheetId: sheet.id, cells, ...given("body", row.body) };
			return [after === undefined ? add : { ...add, after }];
		}
		const rowId = rowIdOf(sheet, row.id);
		const inputs: OpInput[] = [{ op: "row.update", sheetId: sheet.id, rowId, cells }];
		if (row.body !== undefined) {
			inputs.push({ op: "body.set", sheetId: sheet.id, rowId, body: row.body });
		}
		if (after !== undefined) inputs.push({ op: "row.move", sheetId: sheet.id, rowId, after });
		return inputs;
	});
}

export function registerWriteTools(
	server: McpServer,
	service: WorkbookService,
	caller: (ctx: unknown) => Caller,
): void {
	server.registerTool(
		"create_workbook",
		{
			description:
				"Create a workbook with a title, optional info text (Markdown), and sheets with columns, in an optional folder. Without sheets it gets one sheet with a text column. Returns the id and the sheets.",
			inputSchema: z.object({
				title: z.string().trim().min(1).max(200),
				info: z.string().optional(),
				sheets: z
					.array(z.object({ name: z.string(), columns: z.array(NewColumn).optional() }))
					.optional(),
				folder: z
					.string()
					.optional()
					.describe("A folder path such as research/batteries. A missing folder is created."),
				reason: Reason,
			}),
		},
		(args, ctx) =>
			textResult(async () => {
				const sheets = args.sheets?.map(
					(sheet): OpInput => ({
						op: "sheet.add",
						name: sheet.name,
						...given("columns", sheet.columns),
					}),
				);
				const inputs: OpInput[] = [
					...(args.info === undefined ? [] : [{ op: "workbook.update" as const, info: args.info }]),
					...(sheets === undefined || sheets.length === 0 ? [DEFAULT_SHEET] : sheets),
				];
				const state = await service.createWorkbook(caller(ctx), {
					title: args.title,
					folder: args.folder,
					inputs,
					reason: args.reason,
				});
				const lines = state.sheets.map(
					(sheet) =>
						`Sheet ${sheet.id} "${sheet.name}": ${sheet.columns.map((column) => column.name).join(", ")}`,
				);
				const folder = args.folder === undefined ? "" : ` in /${args.folder}`;
				return [`Created workbook ${state.id}${folder} | rev ${state.rev}`, ...lines].join("\n");
			}),
	);

	server.registerTool(
		"edit_workbook",
		{
			description:
				"Change the structure of a workbook in one change: title, info, sheets, columns, and their order. Each action has an `action` field. Returns the new rev and the ids that were created.",
			inputSchema: z.object({
				workbook: z.string(),
				actions: z.array(Action).min(1),
				reason: Reason,
			}),
		},
		(args, ctx) =>
			textResult(async () => {
				const id = workbookIdOf(args.workbook);
				const state = await service.getWorkbook(caller(ctx), id);
				const inputs = args.actions.map((action) => inputOf(state, action));
				const change = await service.write(caller(ctx), id, inputs, args.reason);
				const created = (change?.ops ?? []).flatMap((op) => {
					if (op.op === "sheet.add") return [`sheet "${op.sheet.name}" = ${op.sheet.id}`];
					if (op.op === "column.add") return [`column "${op.column.name}" = ${op.column.id}`];
					return [];
				});
				return writeResult(change, created);
			}),
	);

	server.registerTool(
		"write_rows",
		{
			description:
				"Add, update, or move rows of one sheet in one change. An entry with `id` updates that row; without `id` it adds a row at the end. Cells are keyed by column name; null clears a cell. `after` puts the row after that row id, or first when null. Returns the new rev and the ids of added rows.",
			inputSchema: z.object({
				workbook: z.string(),
				sheet: z.string().describe("Sheet name or id."),
				rows: z
					.array(
						z.object({
							id: z.string().optional(),
							cells: z.record(z.string(), CellValue).optional(),
							body: Body.optional(),
							after: z.string().nullable().optional().describe("Row id to follow. null: first."),
						}),
					)
					.min(1),
				reason: Reason,
			}),
		},
		(args, ctx) =>
			textResult(async () => {
				const id = workbookIdOf(args.workbook);
				const sheet = sheetOf(await service.getWorkbook(caller(ctx), id), args.sheet);
				const change = await service.write(
					caller(ctx),
					id,
					rowInputs(sheet, args.rows),
					args.reason,
				);
				const added = (change?.ops ?? []).flatMap((op) => (op.op === "row.add" ? [op.row.id] : []));
				return writeResult(change, added.length === 0 ? [] : [`added: ${idRanges(added)}`]);
			}),
	);

	server.registerTool(
		"delete_rows",
		{
			description:
				"Delete rows of one sheet by id, with their bodies, in one change. Returns the new rev.",
			inputSchema: z.object({
				workbook: z.string(),
				sheet: z.string(),
				row_ids: z.array(z.string()).min(1),
				reason: Reason,
			}),
			annotations: { destructiveHint: true },
		},
		(args, ctx) =>
			textResult(async () => {
				const id = workbookIdOf(args.workbook);
				const sheet = sheetOf(await service.getWorkbook(caller(ctx), id), args.sheet);
				const inputs = args.row_ids.map(
					(ref): OpInput => ({ op: "row.delete", sheetId: sheet.id, rowId: rowIdOf(sheet, ref) }),
				);
				return writeResult(await service.write(caller(ctx), id, inputs, args.reason));
			}),
	);

	server.registerTool(
		"edit_library",
		{
			description:
				"Organize the library, in order: move_workbook, delete_workbook (to the trash), restore_workbook (from the trash), create_folder, move_folder (also renames), delete_folder (its workbooks go to the trash). Nothing is deleted for good. Stops at the first failure and says which actions ran. Returns one line per action.",
			inputSchema: z.object({ actions: z.array(LibraryAction).min(1), reason: Reason }),
			annotations: { destructiveHint: true },
		},
		(args, ctx) =>
			textResult(async () => {
				const done: string[] = [];
				for (const [index, action] of args.actions.entries()) {
					try {
						done.push(await runLibraryAction(service, caller(ctx), action, args.reason));
					} catch (error) {
						if (!(error instanceof DomainError)) throw error;
						// Each action moves directories on its own, so the ones before stay done (ADR 0017).
						const rest = args.actions.length - index - 1;
						const lines = [
							...done,
							`stopped at action ${index + 1} (${action.action}): ${error.message}`,
							...(rest === 0 ? [] : [`${rest} later action${rest === 1 ? "" : "s"} did not run`]),
						];
						throw new DomainError(error.code, lines.join("\n"));
					}
				}
				return done.join("\n");
			}),
	);

	server.registerTool(
		"restore_version",
		{
			description:
				"Bring a workbook back to how it was right after an earlier rev, as one new change. Find the rev with get_changes. The person sees your reason in the timeline. Returns the new rev.",
			inputSchema: z.object({ workbook: z.string(), rev: z.int().min(1), reason: Reason }),
		},
		(args, ctx) =>
			textResult(async () => {
				const id = workbookIdOf(args.workbook);
				return writeResult(await service.restore(caller(ctx), id, args.rev, args.reason));
			}),
	);

	server.registerTool(
		"write_body",
		{
			description:
				"Set the body of one row: the detail page shown when the row is opened. Call describe_body_format first. null removes the body. Returns the new rev.",
			inputSchema: z.object({
				workbook: z.string(),
				sheet: z.string(),
				row_id: z.string(),
				body: Body.nullable(),
				reason: Reason,
			}),
		},
		(args, ctx) =>
			textResult(async () => {
				const id = workbookIdOf(args.workbook);
				const sheet = sheetOf(await service.getWorkbook(caller(ctx), id), args.sheet);
				const input: OpInput = {
					op: "body.set",
					sheetId: sheet.id,
					rowId: rowIdOf(sheet, args.row_id),
					body: args.body,
				};
				return writeResult(await service.write(caller(ctx), id, [input], args.reason));
			}),
	);
}
