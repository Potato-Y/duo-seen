import { randomBytes } from "node:crypto";
import {
	type Action,
	type Actor,
	type Change,
	can,
	DomainError,
	emptyWorkbook,
	type FolderPath,
	FolderPathSchema,
	findSheet,
	invalid,
	isInFolder,
	MAX_REASON_LENGTH,
	MAX_TITLE_LENGTH,
	notFound,
	type OpInput,
	OpInputsSchema,
	prepare,
	prepareCreate,
	prepareRestore,
	type Role,
	replay,
	type SheetId,
	sheetToCsv,
	type Workbook,
	type WorkbookId,
	WorkbookIdSchema,
} from "@duo-seen/core";
import * as z from "zod";
import { type HtmlLang, workbookToHtml, workbookToHtmlFiles } from "../export/html.ts";
import { workbookToXlsx } from "../export/xlsx.ts";
import { zip } from "../export/zip.ts";
import type {
	ChangeListener,
	LibraryListener,
	TrashEntry,
	WorkbookStore,
} from "../store/workbook-store.ts";

// The functions that HTTP routes and MCP tools both call. Every rule about who may write what
// lives here, so both paths obey it (ADR 0005, ADR 0011).

export type Caller = { readonly actor: Actor; readonly role: Role };

export type WorkbookSummary = {
	readonly id: WorkbookId;
	readonly title: string;
	readonly folder: FolderPath;
	readonly rev: number;
	readonly updatedAt: string;
	readonly sheets: readonly { id: SheetId; name: string; rows: number }[];
};

export type Library = {
	/** Every folder path, sorted, empty folders included. */
	readonly folders: readonly FolderPath[];
	/** Newest first. */
	readonly workbooks: readonly WorkbookSummary[];
};

export type ChangeQuery = {
	/** Only changes with a `rev` above this. */
	readonly since?: number;
	/** Only changes with a `rev` below this. */
	readonly before?: number;
	readonly limit: number;
	/** Which end of the range to keep when it holds more than `limit` changes. */
	readonly from: "newest" | "oldest";
};

const DEFAULT_SHEET: OpInput = {
	op: "sheet.add",
	name: "Sheet 1",
	columns: [{ name: "Name", type: "text" }],
};

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A new workbook id holds no part of the title, so a rename never leaves it stale (ADR 0015). */
function newWorkbookId(): WorkbookId {
	return WorkbookIdSchema.parse(
		Array.from(randomBytes(10), (byte) => ID_ALPHABET[byte % 36]).join(""),
	);
}

const TitleSchema = z.string().trim().min(1).max(MAX_TITLE_LENGTH);

/**
 * Checks what a client sent, for HTTP and MCP alike. `prepare` relies on this: names are
 * trimmed and not empty, and every length is within its limit.
 */
function parsed<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
	const result = schema.safeParse(value);
	if (!result.success) throw invalid(`Invalid ${what}. ${z.prettifyError(result.error)}`);
	return result.data;
}

function assertCan(caller: Caller, action: Action): void {
	if (!can(caller.role, action)) {
		throw new DomainError("forbidden", `The role "${caller.role}" may not ${action} workbooks.`);
	}
}

/** A reason is required from an agent and optional from a person (ADR 0006). */
function reasonOf(caller: Caller, reason: string | null | undefined): string | null {
	const text = reason?.trim() ?? "";
	if (text.length > MAX_REASON_LENGTH) {
		throw invalid(`The reason is longer than ${MAX_REASON_LENGTH} characters.`);
	}
	if (text === "" && caller.actor.kind === "agent") {
		throw invalid("A write by an agent needs a reason: say why you make this change.");
	}
	return text === "" ? null : text;
}

function summarize(state: Workbook, folder: FolderPath): WorkbookSummary {
	const sheets = state.sheets.map((sheet) => ({
		id: sheet.id,
		name: sheet.name,
		rows: sheet.rows.length,
	}));
	const { id, title, rev, updatedAt } = state;
	return { id, title, folder, rev, updatedAt, sheets };
}

/** Folder paths come from HTTP and MCP alike, so this is the one place that parses them (ADR 0013). */
function folderOf(value: unknown): FolderPath {
	const result = FolderPathSchema.safeParse(value);
	if (!result.success) throw invalid(`Invalid folder path. ${z.prettifyError(result.error)}`);
	return result.data;
}

/** A folder that is not the root. The root cannot be created, moved, or deleted. */
function namedFolderOf(value: unknown): FolderPath {
	const folder = folderOf(value);
	if (folder === "")
		throw invalid("A folder path needs at least one name, such as research/batteries.");
	return folder;
}

export function createWorkbookService(store: WorkbookStore) {
	async function getWorkbook(caller: Caller, id: WorkbookId): Promise<Workbook> {
		assertCan(caller, "read");
		return (await store.get(id)).state;
	}

	return {
		getWorkbook,

		/** Without `folder`, the whole tree. With it, that folder and the folders inside it. */
		async listWorkbooks(caller: Caller, folder?: string): Promise<Library> {
			assertCan(caller, "read");
			const within = folder === undefined ? undefined : folderOf(folder);
			const library = await store.list();
			const inside = (path: FolderPath) => within === undefined || isInFolder(path, within);
			const workbooks = library.workbooks
				.filter((workbook) => inside(workbook.folder))
				.map(({ state, folder }) => summarize(state, folder))
				.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
			return { folders: library.folders.filter(inside).sort(), workbooks };
		},

		async getWorkbookWithFolder(
			caller: Caller,
			id: WorkbookId,
		): Promise<{ workbook: Workbook; folder: FolderPath }> {
			const workbook = await getWorkbook(caller, id);
			return { workbook, folder: await store.locate(id) };
		},

		/**
		 * Creates a workbook in `folder`, which is created when it is missing. Each of `sheets` adds a
		 * sheet. Without any it gets one sheet with one text column.
		 */
		async createWorkbook(
			caller: Caller,
			request: {
				title: string;
				folder?: string | undefined;
				info?: string | undefined;
				sheets?: readonly { name: string; columns?: readonly unknown[] | undefined }[] | undefined;
				reason?: string | null;
			},
		): Promise<Workbook> {
			assertCan(caller, "manage");
			const reason = reasonOf(caller, request.reason);
			const title = parsed(TitleSchema, request.title, "title");
			const folder = folderOf(request.folder ?? "");
			const id = newWorkbookId();
			const sheets = request.sheets ?? [];
			const inputs = parsed(
				OpInputsSchema,
				[
					...(request.info === undefined ? [] : [{ op: "workbook.update", info: request.info }]),
					...(sheets.length === 0
						? [DEFAULT_SHEET]
						: sheets.map((sheet) => ({ op: "sheet.add", ...sheet }))),
				],
				"input",
			);
			return store.create(id, folder, (ts) => ({
				...prepareCreate(emptyWorkbook(id, title, ts), inputs),
				actor: caller.actor,
				reason,
			}));
		},

		/** Moves a workbook to the trash, with a record of who deleted it and why (ADR 0017). */
		async deleteWorkbook(caller: Caller, id: WorkbookId, reason?: string | null): Promise<void> {
			assertCan(caller, "manage");
			await store.delete(id, { actor: caller.actor, reason: reasonOf(caller, reason) });
		},

		/** Moves a workbook into `folder`, which is created when it is missing. */
		async moveWorkbook(
			caller: Caller,
			id: WorkbookId,
			folder: string,
			reason?: string | null,
		): Promise<FolderPath> {
			assertCan(caller, "manage");
			// An agent gives a reason for every change to the library, although a move stores none (ADR 0017).
			reasonOf(caller, reason);
			const to = folderOf(folder);
			await store.moveWorkbook(id, to);
			return to;
		},

		async createFolder(caller: Caller, path: string, reason?: string | null): Promise<FolderPath> {
			assertCan(caller, "manage");
			reasonOf(caller, reason);
			const folder = namedFolderOf(path);
			await store.createFolder(folder);
			return folder;
		},

		/** Renames or moves a folder with everything in it. `to` is the whole new path. */
		async moveFolder(
			caller: Caller,
			from: string,
			to: string,
			reason?: string | null,
		): Promise<FolderPath> {
			assertCan(caller, "manage");
			reasonOf(caller, reason);
			const source = namedFolderOf(from);
			const target = namedFolderOf(to);
			// A rename that changes only the case stays at its place in the tree.
			if (isInFolder(target, source) && target.toLowerCase() !== source.toLowerCase()) {
				throw invalid(`A folder cannot move into itself: /${target} is inside /${source}.`);
			}
			if (target === source) throw invalid(`The folder /${source} is at /${target} already.`);
			await store.moveFolder(source, target);
			return target;
		},

		/**
		 * Deletes a folder. Every workbook in it, at any depth, goes to the trash with its own record.
		 * Returns how many did.
		 */
		async deleteFolder(caller: Caller, path: string, reason?: string | null): Promise<number> {
			assertCan(caller, "manage");
			const by = { actor: caller.actor, reason: reasonOf(caller, reason) };
			return store.deleteFolder(namedFolderOf(path), by);
		},

		/** The workbooks in the trash, newest first. With `folder`, those that were in it or inside it. */
		async listTrash(caller: Caller, folder?: string): Promise<TrashEntry[]> {
			assertCan(caller, "read");
			const within = folder === undefined ? undefined : folderOf(folder);
			const entries = await store.listTrash();
			return within === undefined
				? entries
				: entries.filter((entry) => isInFolder(entry.folder, within));
		},

		/**
		 * Moves a workbook out of the trash into `folder`, or into the folder it was in. A missing
		 * folder is created. Returns the folder.
		 */
		async restoreFromTrash(
			caller: Caller,
			id: WorkbookId,
			folder?: string,
			reason?: string | null,
		): Promise<FolderPath> {
			assertCan(caller, "manage");
			reasonOf(caller, reason);
			return store.restoreFromTrash(id, folder === undefined ? undefined : folderOf(folder));
		},

		/** Deletes a workbook in the trash for good. Only the person may (ADR 0017). */
		async purgeWorkbook(caller: Caller, id: WorkbookId): Promise<void> {
			assertCan(caller, "purge");
			await store.purge(id);
		},

		/** Writes the inputs as one change. Returns `null` when they change nothing. */
		async write(
			caller: Caller,
			id: WorkbookId,
			sent: readonly unknown[],
			reason?: string | null,
		): Promise<Change | null> {
			assertCan(caller, "write");
			const text = reasonOf(caller, reason);
			const inputs = parsed(OpInputsSchema, sent, "input");
			const annotations = inputs.flatMap((input) =>
				input.op === "change.annotate" ? [input] : [],
			);
			if (annotations.length > 0 && caller.actor.kind !== "user") {
				throw new DomainError("forbidden", "Only a person can edit the description of a change.");
			}
			return store.write(id, ({ state, changes }) => {
				for (const { rev } of annotations) {
					const target = changes[rev - 1];
					if (target !== undefined && target.actor.kind !== "user") {
						throw new DomainError(
							"forbidden",
							`Revision ${rev} was written by ${target.actor.kind} "${target.actor.name}". Only a person's own changes can get a new description.`,
						);
					}
				}
				return { ...prepare(state, inputs), actor: caller.actor, reason: text };
			});
		},

		async getChanges(caller: Caller, id: WorkbookId, query: ChangeQuery): Promise<Change[]> {
			assertCan(caller, "read");
			const { changes } = await store.get(id);
			const since = query.since ?? 0;
			const before = query.before ?? Number.POSITIVE_INFINITY;
			const range = changes.filter((change) => change.rev > since && change.rev < before);
			const kept =
				query.from === "newest" ? range.slice(-query.limit) : range.slice(0, query.limit);
			return query.from === "newest" ? kept.reverse() : kept;
		},

		/**
		 * Writes one change that brings the workbook back to the content of revision `rev` (ADR 0006).
		 * Its reason shows in the timeline (ADR 0017).
		 */
		async restore(
			caller: Caller,
			id: WorkbookId,
			rev: number,
			reason?: string | null,
		): Promise<Change> {
			assertCan(caller, "write");
			const text = reasonOf(caller, reason);
			const change = await store.write(id, ({ state, changes }) => {
				if (rev < 1 || rev > state.rev) {
					throw notFound(`Unknown revision ${rev}. The workbook is at revision ${state.rev}.`);
				}
				const draft = prepareRestore(state, replay(id, changes, rev));
				if (draft.ops.length === 0) {
					throw new DomainError("conflict", `Revision ${rev} has the same content as now.`);
				}
				return { ...draft, actor: caller.actor, reason: text, restore: rev };
			});
			if (change === null) throw new Error("A restore with operations wrote no change.");
			return change;
		},

		async subscribe(
			caller: Caller,
			id: WorkbookId,
			since: number | undefined,
			listener: ChangeListener,
		): Promise<() => void> {
			assertCan(caller, "read");
			return store.subscribe(id, since, listener);
		},

		/** Calls `listener` whenever the tree of folders and workbooks changes. */
		subscribeLibrary(caller: Caller, listener: LibraryListener): () => void {
			assertCan(caller, "read");
			return store.onLibrary(listener);
		},

		/** The workbook as one HTML file, with the row bodies (ADR 0014). */
		async exportHtml(
			caller: Caller,
			id: WorkbookId,
			lang: HtmlLang,
		): Promise<{ title: string; html: string }> {
			const state = await getWorkbook(caller, id);
			return { title: state.title, html: workbookToHtml(state, lang) };
		},

		/** The workbook as a zip of small HTML pages, with the row bodies (ADR 0014). */
		async exportHtmlZip(
			caller: Caller,
			id: WorkbookId,
			lang: HtmlLang,
		): Promise<{ title: string; data: Buffer }> {
			const state = await getWorkbook(caller, id);
			const files = workbookToHtmlFiles(state, lang);
			return { title: state.title, data: zip(files, new Date(state.updatedAt)) };
		},

		async exportXlsx(caller: Caller, id: WorkbookId): Promise<{ title: string; data: Buffer }> {
			const state = await getWorkbook(caller, id);
			return { title: state.title, data: await workbookToXlsx(state) };
		},

		async exportCsv(
			caller: Caller,
			id: WorkbookId,
			sheetId: SheetId,
		): Promise<{ title: string; csv: string }> {
			const state = await getWorkbook(caller, id);
			const sheet = findSheet(state, sheetId);
			if (sheet === undefined) throw notFound(`Unknown sheet "${sheetId}".`);
			const csv = sheetToCsv(sheet, { rowIds: false, guardFormulas: true });
			return { title: `${state.title} - ${sheet.name}`, csv };
		},
	};
}

export type WorkbookService = ReturnType<typeof createWorkbookService>;
