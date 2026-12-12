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
	rev: z.number(),
	updatedAt: z.string(),
	sheets: z.array(z.object({ id: SheetIdSchema, name: z.string(), rows: z.number() })),
});
export type WorkbookSummary = z.infer<typeof WorkbookSummarySchema>;

const ChangeResultSchema = z.object({ change: ChangeSchema.nullable() });
const SessionSchema = z.object({ actor: ActorSchema });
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
	return schema.parse(await response.json());
}

export function errorMessage(error: unknown): string {
	return error instanceof ApiError ? error.message : String(error);
}

export function listWorkbooks(): Promise<WorkbookSummary[]> {
	return parsed("/api/workbooks", z.array(WorkbookSummarySchema));
}

// shortcut: core exports no Workbook schema, so the full workbook is trusted as the server sent it.
// Parse it here once core exports one.
async function workbook(response: Promise<Response>): Promise<Workbook> {
	return (await response).json();
}

export function createWorkbook(title: string): Promise<Workbook> {
	return workbook(request("/api/workbooks", { method: "POST", body: { title } }));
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

export function csvUrl(id: WorkbookId, sheetId: SheetId): string {
	return `${workbookPath(id)}/sheets/${encodeURIComponent(sheetId)}/export.csv`;
}

export type ChangeStreamHandlers = {
	onOpen(): void;
	onChange(change: Change): void;
	/** The stream failed or sent something unreadable. The caller closes it and reconnects. */
	onError(): void;
};

/** Opens the event stream of one workbook. Returns a function that closes it. */
export function openChangeStream(
	id: WorkbookId,
	since: number,
	handlers: ChangeStreamHandlers,
): () => void {
	const source = new EventSource(`${workbookPath(id)}/events?since=${since}`);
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
		if (change.success) handlers.onChange(change.data);
		else handlers.onError();
	});
	return () => source.close();
}
