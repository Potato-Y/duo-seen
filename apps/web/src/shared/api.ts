import {
	ActorSchema,
	type Change,
	ChangeSchema,
	type OpInput,
	type SheetId,
	SheetIdSchema,
	type Workbook,
	type WorkbookId,
	WorkbookIdSchema,
} from "@duo-seen/core";
import * as z from "zod";
import { m } from "./messages.ts";

// The HTTP API of `http-api.md`. Every response that the client acts on is parsed here.

/** An error that the server reported, or a failed connection (`code` is `network`). */
export class ApiError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "ApiError";
		this.code = code;
	}
}

const ErrorBodySchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

const WorkbookSummarySchema = z.object({
	id: WorkbookIdSchema,
	title: z.string(),
	folder: z.string(),
	rev: z.number(),
	updatedAt: z.string(),
	sheets: z.array(z.object({ id: SheetIdSchema, name: z.string(), rows: z.number() })),
});
export type WorkbookSummary = z.infer<typeof WorkbookSummarySchema>;

const LibrarySchema = z.object({
	folders: z.array(z.string()),
	workbooks: z.array(WorkbookSummarySchema),
});
/** Every folder and every workbook, as `GET /api/workbooks` returns them. */
export type Library = z.infer<typeof LibrarySchema>;

const FolderResultSchema = z.object({ path: z.string() });

const TrashEntrySchema = z.object({
	id: WorkbookIdSchema,
	title: z.string(),
	/** The folder it was in. */
	folder: z.string(),
	deletedAt: z.string(),
	/** `null` for an entry from before trash records. */
	actor: ActorSchema.nullable(),
	reason: z.string().nullable(),
});
/** A workbook in the trash, as `GET /api/trash` returns it. */
export type TrashEntry = z.infer<typeof TrashEntrySchema>;

const ChangeResultSchema = z.object({ change: ChangeSchema.nullable() });
// `web` is missing in the answer of a server from before the build check.
const SessionSchema = z.object({ actor: ActorSchema, web: z.string().nullable().optional() });
export type Session = z.infer<typeof SessionSchema>;

function workbookPath(id: WorkbookId): string {
	return `/api/workbooks/${encodeURIComponent(id)}`;
}

async function request(path: string, init: { method?: string; body?: unknown } = {}) {
	let response: Response;
	try {
		response = await fetch(path, {
			method: init.method ?? "GET",
			...(init.body === undefined
				? {}
				: { body: JSON.stringify(init.body), headers: { "Content-Type": "application/json" } }),
		});
	} catch {
		throw new ApiError("network", m.networkError);
	}
	if (response.ok) return response;
	const parsed = ErrorBodySchema.safeParse(await response.json().catch(() => null));
	throw parsed.success
		? new ApiError(parsed.data.error.code, parsed.data.error.message)
		: new ApiError(`http_${response.status}`, `${response.status} ${response.statusText}`);
}

async function parsed<T>(
	path: string,
	schema: z.ZodType<T>,
	init?: { method: string; body: unknown },
) {
	const response = await request(path, init);
	const result = schema.safeParse(await response.json().catch(() => null));
	// An answer in another shape means that the page and the server are from different builds.
	if (!result.success) throw new ApiError("unexpected_response", m.unexpectedResponse);
	return result.data;
}

export function errorMessage(error: unknown): string {
	return error instanceof ApiError ? error.message : String(error);
}

export function listWorkbooks(): Promise<Library> {
	return parsed("/api/workbooks", LibrarySchema);
}

// shortcut: core exports no Workbook schema, so the full workbook is trusted as the server sent it.
// Parse it here once core exports one.
async function workbook(response: Promise<Response>): Promise<Workbook> {
	return (await response).json();
}

/** The first sheet and its column are named in the page language (ADR 0018). */
export function createWorkbook(title: string, folder?: string): Promise<Workbook> {
	const sheets = [
		{ name: m.defaultSheetName(1), columns: [{ name: m.defaultColumnName, type: "text" }] },
	];
	const body = folder === undefined ? { title, sheets } : { title, folder, sheets };
	return workbook(request("/api/workbooks", { method: "POST", body }));
}

export async function moveWorkbook(id: WorkbookId, folder: string): Promise<void> {
	await request(`${workbookPath(id)}/move`, { method: "POST", body: { folder } });
}

export async function createFolder(path: string): Promise<void> {
	await parsed("/api/folders", FolderResultSchema, { method: "POST", body: { path } });
}

/** Renames or moves a folder. `to` is the whole new path. */
export async function moveFolder(from: string, to: string): Promise<void> {
	await parsed("/api/folders/move", FolderResultSchema, { method: "POST", body: { from, to } });
}

export async function deleteFolder(path: string): Promise<void> {
	await request("/api/folders/delete", { method: "POST", body: { path } });
}

/** Newest first. */
export function listTrash(): Promise<TrashEntry[]> {
	return parsed("/api/trash", z.array(TrashEntrySchema));
}

/** Moves a workbook out of the trash into `folder`, or into the folder it was in. */
export async function restoreFromTrash(id: WorkbookId, folder?: string): Promise<void> {
	const body = folder === undefined ? {} : { folder };
	await request(`/api/trash/${encodeURIComponent(id)}/restore`, { method: "POST", body });
}

export async function deleteForever(id: WorkbookId): Promise<void> {
	await request(`/api/trash/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function getWorkbook(id: WorkbookId): Promise<Workbook> {
	return workbook(request(workbookPath(id)));
}

export async function deleteWorkbook(id: WorkbookId): Promise<void> {
	await request(workbookPath(id), { method: "DELETE" });
}

export async function postChanges(
	id: WorkbookId,
	inputs: readonly OpInput[],
	reason?: string,
): Promise<Change | null> {
	const body = reason === undefined ? { inputs } : { inputs, reason };
	const result = await parsed(`${workbookPath(id)}/changes`, ChangeResultSchema, {
		method: "POST",
		body,
	});
	return result.change;
}

/** Changes with `rev` below `before`, newest first. */
export function listChanges(id: WorkbookId, before: number, limit: number): Promise<Change[]> {
	return parsed(
		`${workbookPath(id)}/changes?before=${before}&limit=${limit}`,
		z.array(ChangeSchema),
	);
}

export async function restoreRevision(id: WorkbookId, rev: number): Promise<Change | null> {
	const result = await parsed(`${workbookPath(id)}/restore`, ChangeResultSchema, {
		method: "POST",
		body: { rev },
	});
	return result.change;
}

export function getSession(): Promise<Session> {
	return parsed("/api/session", SessionSchema);
}

export function xlsxUrl(id: WorkbookId): string {
	return `${workbookPath(id)}/export.xlsx`;
}

/** The workbook as one HTML file, or as a zip of small pages, with the row bodies (ADR 0014). */
export function htmlUrl(id: WorkbookId, form: "file" | "zip", lang: "en" | "ko"): string {
	const name = form === "file" ? "export.html" : "export-html.zip";
	return `${workbookPath(id)}/${name}?lang=${lang}`;
}

export function csvUrl(id: WorkbookId, sheetId: SheetId): string {
	return `${workbookPath(id)}/sheets/${encodeURIComponent(sheetId)}/export.csv`;
}

export type ChangeStreamHandlers = {
	onOpen(): void;
	onChange(change: Change): void;
	/** The stream failed or sent something unreadable. The caller closes it and reconnects. */
	onError(): void;
	/** The folder tree changed. The caller loads `GET /api/workbooks` again. */
	onLibrary?(): void;
};

function openWhileShown(open: () => EventSource): () => void {
	// Chrome keeps the connection of a cached page open and opens at most six to one server, so
	// a few cached pages would hold every connection and stall the next page load.
	let source = open();
	const hide = () => source.close();
	const show = (event: PageTransitionEvent) => {
		if (event.persisted) source = open();
	};
	addEventListener("pagehide", hide);
	addEventListener("pageshow", show);
	return () => {
		removeEventListener("pagehide", hide);
		removeEventListener("pageshow", show);
		source.close();
	};
}

/** Opens the event stream of one workbook. Returns a function that closes it. */
export function openChangeStream(
	id: WorkbookId,
	since: number,
	handlers: ChangeStreamHandlers,
): () => void {
	let last = since;
	return openWhileShown(() => {
		const source = new EventSource(`${workbookPath(id)}/events?since=${last}`);
		source.addEventListener("open", () => handlers.onOpen());
		source.addEventListener("error", () => handlers.onError());
		source.addEventListener("change", (event) => {
			let data: unknown;
			try {
				data = JSON.parse(event.data);
			} catch {
				handlers.onError();
				return;
			}
			const change = ChangeSchema.safeParse(data);
			if (!change.success) {
				handlers.onError();
				return;
			}
			last = Math.max(last, change.data.rev);
			handlers.onChange(change.data);
		});
		source.addEventListener("library", () => handlers.onLibrary?.());
		return source;
	});
}

/**
 * Opens the stream of `library` events for a page without a workbook. `onOpen` also runs after
 * the browser reconnects, so the caller can load what it missed. Returns a function that closes it.
 */
export function openLibraryStream(handlers: { onOpen(): void; onLibrary(): void }): () => void {
	return openWhileShown(() => {
		const source = new EventSource("/api/events");
		source.addEventListener("open", () => handlers.onOpen());
		source.addEventListener("library", () => handlers.onLibrary());
		return source;
	});
}
