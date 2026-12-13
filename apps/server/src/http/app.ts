import {
	type Change,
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
import { streamSSE } from "hono/streaming";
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
const CreateBody = z.object({ title: z.string() });
const ChangesBody = z.object({
	inputs: z.array(z.unknown()),
	reason: z.string().max(MAX_REASON_LENGTH).nullable().optional(),
});
const RestoreBody = z.object({ rev: z.int().positive() });
const ChangesQuery = z.object({
	before: z.coerce.number().int().positive().optional(),
	limit: z.coerce.number().int().min(1).max(200).default(50),
});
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
		c.json({ actor: OWNER.actor, role: OWNER.role, version: options.version }),
	);
	app.get("/api/workbooks", async (c) => c.json(await service.listWorkbooks(OWNER)));
	app.post("/api/workbooks", async (c) => {
		const { title } = await body(c, CreateBody);
		return c.json(await service.createWorkbook(OWNER, { title }), 201);
	});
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
		const { rev } = await body(c, RestoreBody);
		return c.json({ change: await service.restore(OWNER, workbookId(c), rev) });
	});
	app.get("/api/workbooks/:id/events", async (c) => {
		const { since } = parse(EventsQuery, c.req.query());
		const pending: Change[] = [];
		let wake = () => {};
		const unsubscribe = await service.subscribe(OWNER, workbookId(c), since, (change) => {
			pending.push(change);
			wake();
		});
		return streamSSE(c, async (stream) => {
			// A first comment sends the response headers now. Without it the browser's EventSource
			// does not open until the first change arrives.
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
					const change = pending.shift();
					if (change === undefined) {
						await new Promise<void>((resolve) => {
							wake = resolve;
						});
						continue;
					}
					const data = JSON.stringify(change);
					await stream.writeSSE({ event: "change", id: String(change.rev), data });
				}
			} finally {
				clearInterval(timer);
				unsubscribe();
			}
		});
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
