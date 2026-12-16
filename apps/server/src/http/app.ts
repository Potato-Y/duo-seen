import {
	DomainError,
	type ErrorCode,
	MAX_REASON_LENGTH,
	notFound,
	type SheetId,
	SheetIdSchema,
	type WorkbookId,
	WorkbookIdSchema,
} from "@duo-seen/core";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";
import { type SSEMessage, streamSSE } from "hono/streaming";
import * as z from "zod";
import type { Caller, WorkbookService } from "../service/workbook-service.ts";
import { type GuardOptions, guard } from "./guard.ts";

export type AppOptions = GuardOptions & {
	readonly service: WorkbookService;
	/** The MCP endpoint, as a fetch handler. */
	readonly mcp: (request: Request) => Promise<Response>;
	/** The folder of the web build, or `undefined` when it is missing. */
	readonly publicDir: string | undefined;
	readonly version: string;
	/** The entry script of the web build in `publicDir`, or `null` without one. */
	readonly webBuild: string | null;
};

const KEEP_ALIVE_MS = 25_000;

const CONTENT_SECURITY_POLICY = [
	"default-src 'self'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data:",
	"frame-ancestors 'none'",
	"base-uri 'self'",
	"form-action 'self'",
].join("; ");

/** A request that passed the guard comes from the owner (ADR 0011). */
const OWNER: Caller = { actor: { kind: "user", name: "owner" }, role: "owner" };

const STATUS = {
	invalid_input: 400,
	unauthorized: 401,
	forbidden: 403,
	not_found: 404,
	conflict: 409,
} as const satisfies Record<ErrorCode, number>;

// The service checks the title and the inputs, for MCP as well. Routes check only the envelope.
const CreateBody = z.object({
	title: z.string(),
	folder: z.string().optional(),
	sheets: z
		.array(z.object({ name: z.string(), columns: z.array(z.unknown()).optional() }))
		.optional(),
});
const MoveWorkbookBody = z.object({ folder: z.string() });
const FolderBody = z.object({ path: z.string() });
const MoveFolderBody = z.object({ from: z.string(), to: z.string() });
const RestoreTrashBody = z.object({ folder: z.string().optional() });
const Reason = z.string().max(MAX_REASON_LENGTH).nullable().optional();
const ChangesBody = z.object({ inputs: z.array(z.unknown()), reason: Reason });
const RestoreBody = z.object({ rev: z.int().positive(), reason: Reason });
const ChangesQuery = z.object({
	before: z.coerce.number().int().positive().optional(),
	limit: z.coerce.number().int().min(1).max(200).default(50),
});
const ExportQuery = z.object({ lang: z.enum(["en", "ko"]).default("en") });
const EventsQuery = z.object({ since: z.coerce.number().int().min(0).optional() });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
	const result = schema.safeParse(value);
	if (!result.success) throw new DomainError("invalid_input", z.prettifyError(result.error));
	return result.data;
}

async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
	let value: unknown;
	try {
		value = await c.req.json();
	} catch {
		throw new DomainError("invalid_input", "The request body is not valid JSON.");
	}
	return parse(schema, value);
}

function workbookId(c: Context): WorkbookId {
	const id = WorkbookIdSchema.safeParse(c.req.param("id"));
	if (!id.success) throw notFound(`Unknown workbook "${c.req.param("id")}".`);
	return id.data;
}

function sheetId(c: Context): SheetId {
	const id = SheetIdSchema.safeParse(c.req.param("sheetId"));
	if (!id.success) throw notFound(`Unknown sheet "${c.req.param("sheetId")}".`);
	return id.data;
}

/** `library` tells a page to load the list of workbooks again (http-api.md). */
const LIBRARY_EVENT: SSEMessage = { event: "library", data: "{}" };

/**
 * Streams the events that `subscribe` sends until the client goes away. `subscribe` runs before
 * the stream opens, so its error becomes an HTTP status. It returns the function that stops it.
 */
async function eventStream(
	c: Context,
	subscribe: (send: (message: SSEMessage) => void) => Promise<() => void>,
): Promise<Response> {
	const pending: SSEMessage[] = [];
	let wake = () => {};
	const unsubscribe = await subscribe((message) => {
		pending.push(message);
		wake();
	});
	return streamSSE(c, async (stream) => {
		// A first comment sends the response headers now. Without it the browser's EventSource
		// does not open until the first event arrives.
		await stream.write(": connected\n\n");
		let open = true;
		stream.onAbort(() => {
			open = false;
			wake();
		});
		const timer = setInterval(() => {
			stream.write(": keep-alive\n\n").catch(() => {});
		}, KEEP_ALIVE_MS);
		try {
			while (open) {
				const message = pending.shift();
				if (message === undefined) {
					await new Promise<void>((resolve) => {
						wake = resolve;
					});
					continue;
				}
				await stream.writeSSE(message);
			}
		} finally {
			clearInterval(timer);
			unsubscribe();
		}
	});
}

function attachment(name: string, extension: string): string {
	return `attachment; filename*=UTF-8''${encodeURIComponent(`${name}.${extension}`)}`;
}

export function createApp(options: AppOptions): Hono {
	const { service } = options;
	const app = new Hono();

	app.onError((error, c) => {
		if (error instanceof DomainError) {
			return c.json({ error: { code: error.code, message: error.message } }, STATUS[error.code]);
		}
		console.error(error);
		return c.json({ error: { code: "internal", message: "Internal server error." } }, 500);
	});

	app.use(guard(options));
	// Cells, info text, and bodies hold text that an agent may have copied from a web page. The
	// page may load scripts, styles, and images from this server only (ADR 0010).
	app.use(async (c, next) => {
		await next();
		c.header("X-Content-Type-Options", "nosniff");
		c.header("Referrer-Policy", "no-referrer");
		c.header("Content-Security-Policy", CONTENT_SECURITY_POLICY);
	});

	app.get("/api/session", (c) =>
		c.json({
			actor: OWNER.actor,
			role: OWNER.role,
			version: options.version,
			web: options.webBuild,
		}),
	);
	app.get("/api/workbooks", async (c) => c.json(await service.listWorkbooks(OWNER)));
	app.post("/api/workbooks", async (c) => {
		const { title, folder, sheets } = await body(c, CreateBody);
		return c.json(await service.createWorkbook(OWNER, { title, folder, sheets }), 201);
	});
	app.post("/api/workbooks/:id/move", async (c) => {
		const { folder } = await body(c, MoveWorkbookBody);
		return c.json({ folder: await service.moveWorkbook(OWNER, workbookId(c), folder) });
	});
	app.post("/api/folders", async (c) => {
		const { path } = await body(c, FolderBody);
		return c.json({ path: await service.createFolder(OWNER, path) }, 201);
	});
	app.post("/api/folders/move", async (c) => {
		const { from, to } = await body(c, MoveFolderBody);
		return c.json({ path: await service.moveFolder(OWNER, from, to) });
	});
	app.post("/api/folders/delete", async (c) => {
		const { path } = await body(c, FolderBody);
		await service.deleteFolder(OWNER, path);
		return c.body(null, 204);
	});
	app.get("/api/trash", async (c) => c.json(await service.listTrash(OWNER)));
	app.post("/api/trash/:id/restore", async (c) => {
		const { folder } = await body(c, RestoreTrashBody);
		return c.json({ folder: await service.restoreFromTrash(OWNER, workbookId(c), folder) });
	});
	app.delete("/api/trash/:id", async (c) => {
		await service.purgeWorkbook(OWNER, workbookId(c));
		return c.body(null, 204);
	});
	app.get("/api/events", (c) =>
		eventStream(c, async (send) => service.subscribeLibrary(OWNER, () => send(LIBRARY_EVENT))),
	);
	app.get("/api/workbooks/:id", async (c) =>
		c.json(await service.getWorkbook(OWNER, workbookId(c))),
	);
	app.delete("/api/workbooks/:id", async (c) => {
		await service.deleteWorkbook(OWNER, workbookId(c));
		return c.body(null, 204);
	});
	app.post("/api/workbooks/:id/changes", async (c) => {
		const { inputs, reason } = await body(c, ChangesBody);
		return c.json({ change: await service.write(OWNER, workbookId(c), inputs, reason) });
	});
	app.get("/api/workbooks/:id/changes", async (c) => {
		const { before, limit } = parse(ChangesQuery, c.req.query());
		const query = { limit, from: "newest" as const, ...(before === undefined ? {} : { before }) };
		return c.json(await service.getChanges(OWNER, workbookId(c), query));
	});
	app.post("/api/workbooks/:id/restore", async (c) => {
		const { rev, reason } = await body(c, RestoreBody);
		return c.json({ change: await service.restore(OWNER, workbookId(c), rev, reason) });
	});
	app.get("/api/workbooks/:id/events", async (c) => {
		const { since } = parse(EventsQuery, c.req.query());
		const id = workbookId(c);
		// A page holds one stream, so the stream of a workbook carries the library events too.
		return eventStream(c, async (send) => {
			const stopChanges = await service.subscribe(OWNER, id, since, (change) =>
				send({ event: "change", id: String(change.rev), data: JSON.stringify(change) }),
			);
			const stopLibrary = service.subscribeLibrary(OWNER, () => send(LIBRARY_EVENT));
			return () => {
				stopChanges();
				stopLibrary();
			};
		});
	});
	app.get("/api/workbooks/:id/export.html", async (c) => {
		const { lang } = parse(ExportQuery, c.req.query());
		const { title, html } = await service.exportHtml(OWNER, workbookId(c), lang);
		c.header("Content-Type", "text/html; charset=utf-8");
		c.header("Content-Disposition", attachment(title, "html"));
		return c.body(html);
	});
	app.get("/api/workbooks/:id/export-html.zip", async (c) => {
		const { lang } = parse(ExportQuery, c.req.query());
		const { title, data } = await service.exportHtmlZip(OWNER, workbookId(c), lang);
		c.header("Content-Type", "application/zip");
		c.header("Content-Disposition", attachment(title, "zip"));
		return c.body(new Uint8Array(data));
	});
	app.get("/api/workbooks/:id/export.xlsx", async (c) => {
		const { title, data } = await service.exportXlsx(OWNER, workbookId(c));
		c.header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
		c.header("Content-Disposition", attachment(title, "xlsx"));
		return c.body(new Uint8Array(data));
	});
	app.get("/api/workbooks/:id/sheets/:sheetId/export.csv", async (c) => {
		const { title, csv } = await service.exportCsv(OWNER, workbookId(c), sheetId(c));
		c.header("Content-Type", "text/csv; charset=utf-8");
		c.header("Content-Disposition", attachment(title, "csv"));
		return c.body(csv);
	});
	app.all("/api/*", () => {
		throw notFound("Unknown API route. See http-api.md for the routes.");
	});

	app.all("/mcp", (c) => options.mcp(c.req.raw));

	const root = options.publicDir;
	if (root === undefined) {
		app.get("*", (c) =>
			c.text("The web client is not built. Run `npm run build` in the repository root.", 404),
		);
	} else {
		app.use(serveStatic({ root }));
		const index = serveStatic({ root, path: "index.html" });
		// A path without a file extension is a page route of the web client.
		app.use((c, next) => (/\.[^/]*$/.test(c.req.path) ? next() : index(c, next)));
	}
	return app;
}
