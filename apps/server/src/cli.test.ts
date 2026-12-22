import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
	appendFile,
	cp,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rename,
	rm,
	symlink,
	utimes,
	writeFile,
} from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Workbook } from "@duo-seen/core";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { unzip } from "./export/zip.ts";

// Every test runs the real CLI on port 0 with a temporary data directory (testing.md).

const BOM = String.fromCharCode(0xfeff);
const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Server = { base: string; child: ChildProcess; output: () => string };

let dataDir: string;
const running: ChildProcess[] = [];

function cleanEnv(): NodeJS.ProcessEnv {
	return Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !key.startsWith("DUO_SEEN_")),
	);
}

function launch(
	dir: string,
	flags: string[] = [],
): { child: ChildProcess; output: () => string; exit: Promise<number> } {
	const child = spawn(process.execPath, [CLI, "--port", "0", "--data-dir", dir, ...flags], {
		env: cleanEnv(),
	});
	running.push(child);
	let text = "";
	child.stdout?.on("data", (chunk) => {
		text += String(chunk);
	});
	child.stderr?.on("data", (chunk) => {
		text += String(chunk);
	});
	const exit = new Promise<number>((resolve) => child.on("exit", (code) => resolve(code ?? -1)));
	return { child, output: () => text, exit };
}

async function start(dir = dataDir, flags: string[] = []): Promise<Server> {
	const { child, output, exit } = launch(dir, flags);
	for (;;) {
		const base = /MCP: +(http:\/\/\S+)\/mcp/.exec(output())?.[1];
		if (base !== undefined) return { base, child, output };
		const code = await Promise.race([exit, new Promise((r) => setTimeout(r, 20, null))]);
		if (code !== null) throw new Error(`The server exited with ${code}: ${output()}`);
	}
}

async function stop(server: Server): Promise<void> {
	const exited = new Promise((resolve) => server.child.on("exit", resolve));
	server.child.kill("SIGTERM");
	await exited;
}

async function api(server: Server, path: string, body?: unknown): Promise<Response> {
	return fetch(`${server.base}${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers: { "content-type": "application/json" },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
}

async function createWorkbook(server: Server): Promise<string> {
	const response = await api(server, "/api/workbooks", { title: "Competitors" });
	expect(response.status).toBe(201);
	// A cast is allowed in a test: the route returns a Workbook.
	return ((await response.json()) as Workbook).id;
}

async function getWorkbook(server: Server, id: string): Promise<Workbook> {
	return (await (await api(server, `/api/workbooks/${id}`)).json()) as Workbook;
}

async function addRow(server: Server, id: string, name: string): Promise<void> {
	const inputs = [{ op: "row.add", sheetId: "s1", cells: { c1: name } }];
	const response = await api(server, `/api/workbooks/${id}/changes`, { inputs });
	expect(response.status).toBe(200);
}

type TrashEntry = {
	id: string;
	title: string;
	folder: string;
	deletedAt: string;
	actor: { kind: string; name: string } | null;
	reason: string | null;
};

async function trashOf(server: Server): Promise<TrashEntry[]> {
	return (await api(server, "/api/trash")).json() as Promise<TrashEntry[]>;
}

async function connectMcp(server: Server): Promise<Client> {
	const client = new Client({ name: "vitest", version: "1.0.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL(`${server.base}/mcp?agent=test-agent`)),
	);
	return client;
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
	const [block] = Array.isArray(result.content) ? result.content : [];
	return typeof block === "object" && block !== null && "text" in block ? String(block.text) : "";
}

beforeEach(async () => {
	dataDir = await mkdtemp(join(tmpdir(), "duo-seen-test-"));
});

afterEach(async () => {
	for (const child of running.splice(0)) child.kill("SIGKILL");
	await rm(dataDir, { recursive: true, force: true });
});

describe("storage", () => {
	it("loads a workbook written by one server in a new server with the same state", async () => {
		const first = await start();
		const id = await createWorkbook(first);
		await addRow(first, id, "Samsung SDI");
		const before = await getWorkbook(first, id);
		await stop(first);

		const second = await start();
		const after = await getWorkbook(second, id);
		expect(after).toEqual(before);
		expect(after.rev).toBe(2);
	});

	it("drops a torn last line of the change log", async () => {
		const first = await start();
		const id = await createWorkbook(first);
		await addRow(first, id, "LG Energy");
		await stop(first);
		const log = join(dataDir, "workbooks", id, "changes.jsonl");
		const intact = await readFile(log, "utf8");
		await appendFile(log, '{"rev":3,"ts":"2026-12-13T00:00');

		const second = await start();
		const state = await getWorkbook(second, id);
		expect(state.rev).toBe(2);
		expect(await readFile(log, "utf8")).toBe(intact);
	});

	it("stops the load at an out-of-order line and names the file and line", async () => {
		const first = await start();
		const id = await createWorkbook(first);
		await stop(first);
		const log = join(dataDir, "workbooks", id, "changes.jsonl");
		await appendFile(log, await readFile(log, "utf8"));

		const second = await start();
		const response = await api(second, `/api/workbooks/${id}`);
		expect(response.status).toBe(500);
		expect(second.output()).toContain("changes.jsonl line 2: expected rev 2 but found 1");
	});

	it("refuses to start while a server on another host keeps its lock fresh", async () => {
		// Two containers that share a volume both run as pid 1, so the pid cannot tell them apart.
		const lock = {
			pid: process.pid,
			host: "other-host",
			port: 4820,
			startedAt: "2026-01-01T00:00:00Z",
		};
		await writeFile(join(dataDir, "server.lock"), JSON.stringify(lock));
		const second = launch(dataDir);
		expect(await second.exit).toBe(1);
		expect(second.output()).toContain(`pid ${process.pid} on other-host`);
	});

	it("takes over a lock that a server on another host stopped refreshing", async () => {
		const file = join(dataDir, "server.lock");
		const lock = { pid: 1, host: "other-host", port: 4820, startedAt: "2026-01-01T00:00:00Z" };
		await writeFile(file, JSON.stringify(lock));
		const longAgo = new Date(Date.now() - 60_000);
		await utimes(file, longAgo, longAgo);
		const server = await start();
		expect((await api(server, "/api/workbooks")).status).toBe(200);
		expect(JSON.parse(await readFile(file, "utf8")).pid).toBe(server.child.pid);
	});

	it("keeps an id that an older version made from the title, which still lists, opens, and takes writes", async () => {
		const first = await start();
		const made = await createWorkbook(first);
		await stop(first);
		const old = "전기차-조사-3f9k";
		await rename(join(dataDir, "workbooks", made), join(dataDir, "workbooks", old));

		const second = await start();
		const listed = (await (await api(second, "/api/workbooks")).json()) as {
			workbooks: { id: string }[];
		};
		expect(listed.workbooks.map((workbook) => workbook.id)).toEqual([old]);
		await addRow(second, encodeURIComponent(old), "Samsung SDI");
		const state = await getWorkbook(second, encodeURIComponent(old));
		expect(state).toMatchObject({ id: old, title: "Competitors", rev: 2 });
	});

	it("refuses to start a second server on the same data directory", async () => {
		const first = await start();
		const second = launch(dataDir);
		expect(await second.exit).toBe(1);
		expect(second.output()).toContain(`pid ${first.child.pid}`);
	});
});

describe("HTTP and MCP", () => {
	it("sends a write through MCP to the event stream and to GET /api/workbooks/:id", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const events = await fetch(`${server.base}/api/workbooks/${id}/events?since=1`);
		const reader = events.body?.getReader();
		if (reader === undefined) throw new Error("The event stream has no body.");

		const client = await connectMcp(server);
		const written = await client.callTool({
			name: "write_rows",
			arguments: {
				workbook: id,
				sheet: "Sheet 1",
				rows: [{ cells: { Name: "Samsung SDI" } }],
				reason: "Add a competitor from the Q3 report",
			},
		});
		expect(textOf(written)).toBe("rev 2\nadded: r1");

		let text = "";
		// The stream opens with a comment. Read on until the change event is complete.
		while (!/event: change\n[\s\S]*\n\n/.test(text)) {
			const chunk = await reader.read();
			if (chunk.done) break;
			text += new TextDecoder().decode(chunk.value);
		}
		await reader.cancel();
		expect(text).toContain("event: change\n");
		expect(text).toContain("id: 2\n");
		const data = /data: (.*)\n/.exec(text)?.[1] ?? "{}";
		const change = JSON.parse(data);
		expect(change.actor).toEqual({ kind: "agent", name: "test-agent" });
		expect(change.reason).toBe("Add a competitor from the Q3 report");

		const state = await getWorkbook(server, id);
		expect(state.sheets[0]?.rows).toEqual([{ id: "r1", cells: { c1: "Samsung SDI" } }]);

		const rows = await client.callTool({
			name: "read_rows",
			arguments: { workbook: id, sheet: "Sheet 1" },
		});
		expect(textOf(rows)).toBe(
			"_id,_body,Name\r\nr1,,Samsung SDI\r\nrows 1-1 of 1 matched (sheet has 1) | rev 2",
		);
		await client.close();
	});

	it("rejects an MCP write without a reason", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		for (const reason of [undefined, "   "]) {
			const result = await client.callTool({
				name: "write_rows",
				arguments: { workbook: id, sheet: "Sheet 1", rows: [{ cells: { Name: "x" } }], reason },
			});
			expect(result.isError).toBe(true);
		}
		const state = await getWorkbook(server, id);
		expect(state.rev).toBe(1);
		await client.close();
	});

	it("creates a workbook over HTTP with the sheets it is given, as create_workbook does", async () => {
		const server = await start();
		const shape = async (body: unknown) => {
			const response = await api(server, "/api/workbooks", body);
			expect(response.status).toBe(201);
			// A cast is allowed in a test: the route returns a Workbook.
			const { rev, sheets } = (await response.json()) as Workbook;
			return { rev, sheets: sheets.map((s) => [s.name, ...s.columns.map((c) => c.name)]) };
		};
		const sheets = [{ name: "시트 1", columns: [{ name: "이름", type: "text" }] }];
		expect(await shape({ title: "한국어", sheets })).toEqual({
			rev: 1,
			sheets: [["시트 1", "이름"]],
		});
		expect(await shape({ title: "Default" })).toEqual({ rev: 1, sheets: [["Sheet 1", "Name"]] });
		expect(await shape({ title: "Empty", sheets: [] })).toEqual({
			rev: 1,
			sheets: [["Sheet 1", "Name"]],
		});
		const wrong = await api(server, "/api/workbooks", {
			title: "Wrong",
			sheets: [{ name: "A", columns: [{ name: "B", type: "money" }] }],
		});
		expect(wrong.status).toBe(400);
	});

	it("answers 403 to a request with a foreign Origin", async () => {
		const server = await start();
		for (const path of ["/api/workbooks", "/mcp", "/"]) {
			const response = await fetch(`${server.base}${path}`, {
				headers: { origin: "http://evil.example" },
			});
			expect(response.status).toBe(403);
		}
	});
});

describe("MCP results within a context budget", () => {
	it("stops a default read of wide Korean rows at the size limit and says where to continue", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		const rows = Array.from({ length: 120 }, (_, index) => ({
			cells: { Name: `${index + 1} ${"가".repeat(300)}` },
		}));
		const written = await client.callTool({
			name: "write_rows",
			arguments: { workbook: id, sheet: "Sheet 1", rows, reason: "Add 120 wide rows" },
		});
		expect(textOf(written)).toBe("rev 2\nadded: r1-r120");

		const first = textOf(
			await client.callTool({
				name: "read_rows",
				arguments: { workbook: id, sheet: "Sheet 1", max_cell_chars: 0 },
			}),
		);
		// 50 rows of 300 Korean characters are about 15,000 tokens. The limit is 6,000.
		const offset = Number(/continue with offset (\d+)$/.exec(first)?.[1]);
		expect(offset).toBeGreaterThan(5);
		expect(offset).toBeLessThan(25);
		expect(first).toContain(`rows 1-${offset} of 120 matched`);

		const next = textOf(
			await client.callTool({
				name: "read_rows",
				arguments: { workbook: id, sheet: "Sheet 1", offset, limit: 1, max_cell_chars: 10 },
			}),
		);
		expect(next.split("\r\n")[1]).toBe(
			`r${offset + 1},,${offset + 1} ${"가".repeat(8 - String(offset + 1).length + 1)}…[+${300 + String(offset + 1).length + 1 - 10} chars]`,
		);
		await client.close();
	});

	it("cuts a long info text in get_workbook and returns it whole on request", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const inputs = [{ op: "workbook.update", info: "i".repeat(5000) }];
		await api(server, `/api/workbooks/${id}/changes`, { inputs });
		const client = await connectMcp(server);
		const cut = textOf(
			await client.callTool({ name: "get_workbook", arguments: { workbook: id } }),
		);
		expect(cut).toContain(`${"i".repeat(4000)}…[+1000 chars]`);
		const whole = textOf(
			await client.callTool({
				name: "get_workbook",
				arguments: { workbook: id, max_info_chars: 0 },
			}),
		);
		expect(whole).toContain("i".repeat(5000));
		await client.close();
	});

	it("takes the reference duo-seen:<id> in place of a workbook id, to read and to write", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		const read = await client.callTool({
			name: "get_workbook",
			arguments: { workbook: `duo-seen:${id}` },
		});
		expect(textOf(read)).toContain(`id ${id} `);
		const write = await client.callTool({
			name: "edit_workbook",
			arguments: {
				workbook: `duo-seen:${id}`,
				actions: [{ action: "set_title", title: "Renamed by reference" }],
				reason: "Check a write by reference",
			},
		});
		expect(write.isError).not.toBe(true);
		const state = await (await api(server, `/api/workbooks/${id}`)).json();
		expect(state).toMatchObject({ title: "Renamed by reference" });
		for (const workbook of ["duo-seen:nosuchbook", "duo-seen:", `other:${id}`]) {
			const missing = await client.callTool({ name: "get_workbook", arguments: { workbook } });
			expect(missing.isError, workbook).toBe(true);
		}
		await client.close();
	});
});

describe("timeline rules", () => {
	it("shows an agent the description that a person wrote later, and not the edit itself", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		await addRow(server, id, "Acme");
		const annotate = [{ op: "change.annotate", rev: 2, reason: "Added after the call with Acme" }];
		expect((await api(server, `/api/workbooks/${id}/changes`, { inputs: annotate })).status).toBe(
			200,
		);

		const client = await connectMcp(server);
		const lines = textOf(
			await client.callTool({ name: "get_changes", arguments: { workbook: id, since_rev: 1 } }),
		).split("\n");
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain("rev 2 | ");
		expect(lines[0]).toContain(
			'| user owner | Added after the call with Acme | Sheet 1: added row "Acme"',
		);
		await client.close();
	});

	it("refuses a new description for a change that an agent made", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		await client.callTool({
			name: "write_rows",
			arguments: {
				workbook: id,
				sheet: "Sheet 1",
				rows: [{ cells: { Name: "x" } }],
				reason: "Agent's reason",
			},
		});
		await client.close();
		const annotate = [{ op: "change.annotate", rev: 2, reason: "Rewritten by the person" }];
		const response = await api(server, `/api/workbooks/${id}/changes`, { inputs: annotate });
		expect(response.status).toBe(403);
		expect((await getWorkbook(server, id)).notes).toEqual({});
	});

	it("restores an earlier revision as a new change and refuses a restore that changes nothing", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		await addRow(server, id, "kept");
		const remove = [{ op: "row.delete", sheetId: "s1", rowId: "r1" }];
		await api(server, `/api/workbooks/${id}/changes`, { inputs: remove });
		expect((await getWorkbook(server, id)).sheets[0]?.rows).toEqual([]);

		const restored = await api(server, `/api/workbooks/${id}/restore`, { rev: 2 });
		expect(restored.status).toBe(200);
		const { change } = (await restored.json()) as { change: { rev: number; restore: number } };
		expect(change).toMatchObject({ rev: 4, restore: 2, reason: null });
		const state = await getWorkbook(server, id);
		expect(state.sheets[0]?.rows).toEqual([{ id: "r1", cells: { c1: "kept" } }]);
		expect(state.rev).toBe(4);

		expect((await api(server, `/api/workbooks/${id}/restore`, { rev: 2 })).status).toBe(409);
		expect((await api(server, `/api/workbooks/${id}/restore`, { rev: 99 })).status).toBe(404);
	});

	it("keeps the reason of a restore in its change, which replays after a restart", async () => {
		const first = await start();
		const id = await createWorkbook(first);
		await addRow(first, id, "kept");
		const client = await connectMcp(first);
		const call = (args: Record<string, unknown>) =>
			client.callTool({ name: "restore_version", arguments: { workbook: id, ...args } });
		const silent = await call({ rev: 1, reason: " " });
		expect(silent.isError).toBe(true);
		expect(textOf(await call({ rev: 1, reason: "Undo the test row" }))).toBe("rev 3");
		await client.close();
		const person = await api(first, `/api/workbooks/${id}/restore`, { rev: 2 });
		expect(await person.json()).toMatchObject({ change: { rev: 4, restore: 2, reason: null } });
		const before = await getWorkbook(first, id);
		await stop(first);

		const second = await start();
		expect(await getWorkbook(second, id)).toEqual(before);
		const changes = (await (await api(second, `/api/workbooks/${id}/changes`)).json()) as {
			rev: number;
			reason: string | null;
			restore?: number;
		}[];
		expect(changes.slice(0, 2)).toMatchObject([
			{ rev: 4, restore: 2, reason: null },
			{ rev: 3, restore: 1, reason: "Undo the test row", actor: { kind: "agent" } },
		]);
		const agent = await connectMcp(second);
		const listed = textOf(
			await agent.callTool({ name: "get_changes", arguments: { workbook: id, since_rev: 2 } }),
		);
		expect(listed.split("\n")[0]).toMatch(
			/^rev 3 \| \S+ \| agent test-agent \| Undo the test row \| Restored revision 1$/,
		);
		await agent.close();
	});
});

describe("responses", () => {
	it("open the event stream at once, before any change is written", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const opened = fetch(`${server.base}/api/workbooks/${id}/events?since=1`);
		const timeout = new Promise<"timeout">((resolve) => setTimeout(resolve, 2000, "timeout"));
		const response = await Promise.race([opened, timeout]);
		if (response === "timeout") throw new Error("The event stream sent no headers in 2 seconds.");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/event-stream");
		await response.body?.cancel();
	});

	it("report in the session that this server has no web build, when it runs from source", async () => {
		const server = await start();
		const session = (await (await api(server, "/api/session")).json()) as Record<string, unknown>;
		expect(session).toMatchObject({
			actor: { kind: "user", name: "owner" },
			role: "owner",
			web: null,
		});
	});

	it("carry a content security policy that allows scripts from this server only", async () => {
		const server = await start();
		const response = await api(server, "/api/session");
		expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
	});

	it("export a workbook as XLSX without document metadata", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		await addRow(server, id, "Acme");
		const response = await api(server, `/api/workbooks/${id}/export.xlsx`);
		expect(response.status).toBe(200);
		// A zip stores its file names as plain text. `docProps/` would hold an author and an app name.
		const zip = Buffer.from(await response.arrayBuffer()).toString("latin1");
		expect(zip.startsWith("PK")).toBe(true);
		expect(zip).toContain("xl/worksheets/sheet1.xml");
		expect(zip).not.toContain("docProps");
	});

	it("export a sheet as CSV without row ids and with formula text marked", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		await addRow(server, id, "=HYPERLINK(1)");
		const response = await api(server, `/api/workbooks/${id}/sheets/s1/export.csv`);
		expect(response.status).toBe(200);
		// `Response.text()` drops a byte order mark, so compare the bytes that Excel receives.
		const bytes = Buffer.from(await response.arrayBuffer());
		expect(bytes.toString("utf8")).toBe(`${BOM}Name\r\n'=HYPERLINK(1)\r\n`);
		expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		const snapshot = await readFile(
			join(dataDir, "workbooks", id, "sheets", "s1-sheet-1.csv"),
			"utf8",
		);
		expect(snapshot).toBe(`${BOM}_id,Name\r\nr1,=HYPERLINK(1)\r\n`);
	});

	it("the README of a workbook directory starts with the title, and follows a rename", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const readme = () => readFile(join(dataDir, "workbooks", id, "README.md"), "utf8");
		expect((await readme()).split("\n")[0]).toBe("# Competitors");
		const inputs = [{ op: "workbook.update", title: "배터리\n조사" }];
		expect((await api(server, `/api/workbooks/${id}/changes`, { inputs })).status).toBe(200);
		// A line break in a title would end the heading early.
		expect((await readme()).split("\n")[0]).toBe("# 배터리 조사");
	});
});

/** A GET with a `Host` header of our choosing, which `fetch` does not allow. */
function statusWithHost(server: Server, host: string): Promise<number> {
	return new Promise((resolve, reject) => {
		const url = new URL(`${server.base}/api/session`);
		const req = request(
			{ hostname: url.hostname, port: url.port, path: url.pathname, headers: { host } },
			(response) => {
				response.resume();
				resolve(response.statusCode ?? 0);
			},
		);
		req.on("error", reject);
		req.end();
	});
}

describe("the guard in front of every route", () => {
	it("requires the token when the server is started with --require-token", async () => {
		const server = await start(dataDir, ["--require-token"]);
		const token = (await readFile(join(dataDir, "token"), "utf8")).trim();
		const get = (path: string, headers: Record<string, string> = {}) =>
			fetch(`${server.base}${path}`, { headers });

		expect((await get("/api/workbooks")).status).toBe(401);
		expect((await get("/mcp")).status).toBe(401);
		expect((await get("/api/workbooks", { authorization: "Bearer wrong" })).status).toBe(401);
		expect((await get("/api/workbooks", { authorization: `Bearer ${token}` })).status).toBe(200);
		expect((await get(`/api/workbooks?token=${token}`)).status).toBe(200);

		// Opening the page with the token in the address sets a cookie, and the cookie is enough.
		const page = await get(`/?token=${token}`);
		const cookie = page.headers.get("set-cookie") ?? "";
		expect(cookie).toContain("HttpOnly");
		expect(cookie).toContain("SameSite=Strict");
		const pair = cookie.split(";")[0] ?? "";
		expect((await get("/api/workbooks", { cookie: pair })).status).toBe(200);
	});

	it("needs no token on loopback by default", async () => {
		const server = await start();
		expect((await api(server, "/api/workbooks")).status).toBe(200);
	});

	it("answers 403 to a Host that does not name this server", async () => {
		const server = await start();
		expect(await statusWithHost(server, "evil.example")).toBe(403);
		expect(await statusWithHost(server, new URL(server.base).host)).toBe(200);
	});

	it("answers 415 to a body that is not JSON, which is what a cross-site form sends", async () => {
		const server = await start();
		const response = await fetch(`${server.base}/api/workbooks`, {
			method: "POST",
			headers: { "content-type": "text/plain" },
			body: JSON.stringify({ title: "from a form" }),
		});
		expect(response.status).toBe(415);
		expect(await (await api(server, "/api/workbooks")).json()).toEqual({
			folders: [],
			workbooks: [],
		});
	});
});

describe("MCP tools", () => {
	async function tool(client: Client, name: string, args: Record<string, unknown> = {}) {
		const result = await client.callTool({ name, arguments: args });
		return { text: textOf(result), isError: result.isError === true };
	}

	it("cover a whole session: schema, rows, body, reads, and deletes", async () => {
		const server = await start();
		const client = await connectMcp(server);
		const created = await tool(client, "create_workbook", {
			title: "Suppliers",
			sheets: [{ name: "Makers", columns: [{ name: "Name", type: "text" }] }],
			reason: "Start the supplier research",
		});
		const id = /workbook (\S+)/.exec(created.text)?.[1] ?? "";
		// The id holds no part of the title (ADR 0015).
		expect(id).toMatch(/^[a-z0-9]{10}$/);

		const edited = await tool(client, "edit_workbook", {
			workbook: id,
			reason: "Add the columns for the comparison",
			actions: [
				{ action: "set_info", info: "Compare the makers." },
				{
					action: "add_column",
					sheet: "Makers",
					name: "Country",
					type: "select",
					options: ["KR", "CN"],
				},
				{ action: "add_column", sheet: "Makers", name: "Revenue", type: "number" },
				{ action: "rename_sheet", sheet: "Makers", name: "Companies" },
			],
		});
		expect(edited.isError).toBe(false);

		const rows = [
			{ cells: { Name: "LG", Country: "KR", Revenue: 33.7 } },
			{ cells: { Name: "CATL", Country: "CN", Revenue: 76.2 } },
			{ cells: { Name: "SK On", Country: "KR", Revenue: 12.9 } },
		];
		await tool(client, "write_rows", {
			workbook: id,
			sheet: "Companies",
			rows,
			reason: "First pass",
		});
		const body = { root: "t", elements: { t: { type: "Text", props: { text: "LG detail" } } } };
		const wrote = await tool(client, "write_body", {
			workbook: id,
			sheet: "Companies",
			row_id: "r1",
			body,
			reason: "Add the detail page for LG",
		});
		expect(wrote.text).toBe("rev 4");

		expect(
			(await tool(client, "read_body", { workbook: id, sheet: "Companies", row_id: "r1" })).text,
		).toBe(JSON.stringify(body));
		expect(
			(await tool(client, "read_body", { workbook: id, sheet: "Companies", row_id: "r2" })).text,
		).toBe("Row r2 has no body.");
		expect((await tool(client, "describe_body_format")).text).toContain("- Text {text: string}");

		const overview = await tool(client, "get_workbook", { workbook: id });
		expect(overview.text).toContain("Compare the makers.");
		expect(overview.text).toContain('Sheet s1 "Companies" (3 rows)');
		expect(overview.text).toContain("- Country (select: KR, CN)");

		const filtered = await tool(client, "read_rows", {
			workbook: id,
			sheet: "Companies",
			columns: ["Name", "Revenue"],
			filter: { Country: "kr" },
		});
		expect(filtered.text).toBe(
			"_id,_body,Name,Revenue\r\nr1,1,LG,33.7\r\nr3,,SK On,12.9\r\nrows 1-2 of 2 matched (sheet has 3) | rev 4",
		);
		const searched = await tool(client, "read_rows", {
			workbook: id,
			sheet: "s1",
			search: "catl",
			columns: ["Name"],
		});
		expect(searched.text).toContain("r2,,CATL");
		expect(searched.text).toContain("rows 1-1 of 1 matched");
		const byId = await tool(client, "read_rows", {
			workbook: id,
			sheet: "Companies",
			row_ids: ["r3"],
			columns: ["Name"],
		});
		expect(byId.text).toContain("r3,,SK On");

		const deleted = await tool(client, "delete_rows", {
			workbook: id,
			sheet: "Companies",
			row_ids: ["r2"],
			reason: "CATL is out of scope",
		});
		expect(deleted.text).toBe("rev 5");
		expect((await tool(client, "list_workbooks")).text).toContain("| Suppliers | / | rev 5 |");
		expect((await tool(client, "list_workbooks")).text).toContain("Companies (2 rows)");
		await client.close();
	});

	it("move a column and a sheet, and the order shows in reads and in the CSV on disk", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		const edit = (actions: unknown[]) =>
			tool(client, "edit_workbook", {
				workbook: id,
				reason: "Put the columns in reading order",
				actions,
			});
		await edit([
			{ action: "add_column", sheet: "Sheet 1", name: "Country", type: "text" },
			{ action: "add_column", sheet: "Sheet 1", name: "Revenue", type: "number" },
			{ action: "add_sheet", name: "Notes" },
		]);
		await tool(client, "write_rows", {
			workbook: id,
			sheet: "Sheet 1",
			rows: [{ cells: { Name: "LG", Country: "KR", Revenue: 33.7 } }],
			reason: "Add a row",
		});

		const moved = await edit([
			{ action: "move_column", sheet: "Sheet 1", column: "Revenue", after: "Name" },
			{ action: "move_column", sheet: "Sheet 1", column: "Country", after: null },
			{ action: "move_sheet", sheet: "Notes", after: null },
		]);
		expect(moved.isError).toBe(false);
		const rows = await tool(client, "read_rows", { workbook: id, sheet: "Sheet 1" });
		expect(rows.text.split("\r\n").slice(0, 2)).toEqual([
			"_id,_body,Country,Name,Revenue",
			"r1,,KR,LG,33.7",
		]);
		const state = await getWorkbook(server, id);
		expect(state.sheets.map((sheet) => sheet.name)).toEqual(["Notes", "Sheet 1"]);
		const csv = await readFile(join(dataDir, "workbooks", id, "sheets", "s1-sheet-1.csv"), "utf8");
		expect(csv).toBe(`${BOM}_id,Country,Name,Revenue\r\nr1,KR,LG,33.7\r\n`);
		const changes = await tool(client, "get_changes", { workbook: id, since_rev: 3 });
		expect(changes.text).toContain('Sheet 1: moved the column "Revenue"');
		expect(changes.text).toContain('Moved the sheet "Notes"');

		const unknown = await edit([
			{ action: "move_column", sheet: "Sheet 1", column: "Name", after: "Nope" },
		]);
		expect(unknown.isError).toBe(true);
		await client.close();
	});

	it("move rows and add a row at a position with write_rows", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		const write = (rows: unknown[]) =>
			tool(client, "write_rows", {
				workbook: id,
				sheet: "Sheet 1",
				rows,
				reason: "Order the rows",
			});
		const names = async () =>
			(await tool(client, "read_rows", { workbook: id, sheet: "Sheet 1" })).text
				.split("\r\n")
				.slice(1, -1)
				.map((line) => line.split(",")[2]);
		await write([{ cells: { Name: "a" } }, { cells: { Name: "b" } }, { cells: { Name: "c" } }]);

		// A move alone, a move with an update, and a new row at a position.
		expect((await write([{ id: "r3", after: null }])).isError).toBe(false);
		expect(await names()).toEqual(["c", "a", "b"]);
		await write([
			{ id: "r1", cells: { Name: "a2" }, after: "r2" },
			{ cells: { Name: "d" }, after: "r3" },
		]);
		expect(await names()).toEqual(["c", "d", "b", "a2"]);

		const csv = await readFile(join(dataDir, "workbooks", id, "sheets", "s1-sheet-1.csv"), "utf8");
		expect(csv).toBe(`${BOM}_id,Name\r\nr3,c\r\nr4,d\r\nr2,b\r\nr1,a2\r\n`);
		const changes = await tool(client, "get_changes", { workbook: id, since_rev: 2 });
		expect(changes.text).toContain('Sheet 1: moved row "c"');
		expect((await write([{ id: "r1", after: "r9" }])).isError).toBe(true);
		await client.close();
	});

	it("rename a select option without clearing the cells that hold it", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		const edit = (actions: unknown[]) =>
			tool(client, "edit_workbook", { workbook: id, reason: "Adjust the status column", actions });
		const statusOfRow = async () =>
			(await tool(client, "read_rows", { workbook: id, sheet: "Sheet 1" })).text.split("\r\n")[1];

		await edit([
			{
				action: "add_column",
				sheet: "Sheet 1",
				name: "Status",
				type: "select",
				options: ["Todo", "Done"],
			},
		]);
		await tool(client, "write_rows", {
			workbook: id,
			sheet: "Sheet 1",
			rows: [{ cells: { Name: "a", Status: "Todo" } }],
			reason: "Add a row",
		});
		const renamed = await edit([
			{
				action: "update_column",
				sheet: "Sheet 1",
				column: "Status",
				rename_options: { todo: "Backlog" },
			},
		]);
		expect(renamed.isError).toBe(false);
		expect(await statusOfRow()).toBe("r1,,a,Backlog");

		// Leaving an option out of the full list removes it, and that clears the cell.
		await edit([
			{ action: "update_column", sheet: "Sheet 1", column: "Status", options: ["Done"] },
		]);
		expect(await statusOfRow()).toBe("r1,,a,");

		const unknown = await edit([
			{
				action: "update_column",
				sheet: "Sheet 1",
				column: "Status",
				rename_options: { Nope: "X" },
			},
		]);
		expect(unknown.isError).toBe(true);
		await client.close();
	});

	it("list only the first options of a column with many options", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		const options = Array.from({ length: 35 }, (_, index) => `tag-${index + 1}`);
		await tool(client, "edit_workbook", {
			workbook: id,
			reason: "Add tags",
			actions: [
				{ action: "add_column", sheet: "Sheet 1", name: "Tags", type: "multi_select", options },
			],
		});
		const overview = (await tool(client, "get_workbook", { workbook: id })).text;
		expect(overview).toContain("tag-30, +5 more)");
		expect(overview).not.toContain("tag-31");
		await client.close();
	});

	it("reject names and titles that are empty or too long, as the HTTP API does", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		const attempts = [
			await tool(client, "edit_workbook", {
				workbook: id,
				reason: "x",
				actions: [{ action: "add_sheet", name: "   " }],
			}),
			await tool(client, "edit_workbook", {
				workbook: id,
				reason: "x",
				actions: [{ action: "set_title", title: "" }],
			}),
			await tool(client, "edit_workbook", {
				workbook: id,
				reason: "x",
				actions: [{ action: "add_column", sheet: "Sheet 1", name: "n".repeat(101), type: "text" }],
			}),
			await tool(client, "write_rows", {
				workbook: id,
				sheet: "Sheet 1",
				rows: [{ cells: { Name: "c".repeat(50_001) } }],
				reason: "x",
			}),
		];
		expect(attempts.map((attempt) => attempt.isError)).toEqual([true, true, true, true]);
		const state = await getWorkbook(server, id);
		expect(state.rev).toBe(1);
		expect(state.sheets.map((sheet) => sheet.name)).toEqual(["Sheet 1"]);
		await client.close();
	});

	it("say that older changes exist when get_changes shows only the latest", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		for (const name of ["a", "b", "c"]) await addRow(server, id, name);
		const client = await connectMcp(server);
		const latest = (await tool(client, "get_changes", { workbook: id, limit: 2 })).text.split("\n");
		expect(latest[0]).toBe(
			"Showing the latest changes, from rev 3. For earlier ones, pass since_rev (0 starts at the first).",
		);
		expect(latest.slice(1).map((line) => line.split(" | ")[0])).toEqual(["rev 3", "rev 4"]);
		const all = (await tool(client, "get_changes", { workbook: id, since_rev: 0 })).text.split(
			"\n",
		);
		expect(all.map((line) => line.split(" | ")[0])).toEqual(["rev 1", "rev 2", "rev 3", "rev 4"]);
		await client.close();
	});
});

describe("exports", () => {
	it("give the workbook as one HTML file and as a zip of pages, both with the row bodies", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const body = {
			root: "t",
			elements: { t: { type: "Text", props: { text: "BODY-ONLY-TEXT" } } },
		};
		const inputs = [{ op: "row.add", sheetId: "s1", cells: { c1: "<b>Acme</b>" }, body }];
		expect((await api(server, `/api/workbooks/${id}/changes`, { inputs })).status).toBe(200);

		const single = await api(server, `/api/workbooks/${id}/export.html?lang=ko`);
		expect(single.status).toBe(200);
		expect(single.headers.get("content-type")).toBe("text/html; charset=utf-8");
		expect(single.headers.get("content-disposition")).toContain("Competitors.html");
		const html = await single.text();
		expect(html).toContain("BODY-ONLY-TEXT");
		expect(html).toContain("&lt;b&gt;Acme&lt;/b&gt;");
		expect(html).toContain("1 행");

		const archive = await api(server, `/api/workbooks/${id}/export-html.zip`);
		expect(archive.status).toBe(200);
		expect(archive.headers.get("content-type")).toBe("application/zip");
		const files = unzip(Buffer.from(await archive.arrayBuffer()));
		expect([...files.keys()].sort()).toEqual([
			"index.html",
			"manifest.json",
			"rows/s1/r1.html",
			"sheets/s1.html",
			"style.css",
		]);
		expect(files.get("rows/s1/r1.html")).toContain("BODY-ONLY-TEXT");
		expect(JSON.parse(files.get("manifest.json") ?? "{}")).toMatchObject({ id, rev: 2 });

		expect((await api(server, `/api/workbooks/${id}/export.html?lang=fr`)).status).toBe(400);
	});

	it("hold the cells and leave out the row bodies", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const body = {
			root: "t",
			elements: { t: { type: "Text", props: { text: "BODY-ONLY-TEXT" } } },
		};
		const inputs = [
			{ op: "column.add", sheetId: "s1", name: "Founded", type: "date" },
			{ op: "row.add", sheetId: "s1", cells: { c1: "=cmd|x", c2: "2020-12-01" }, body },
		];
		expect((await api(server, `/api/workbooks/${id}/changes`, { inputs })).status).toBe(200);

		const csv = await (await api(server, `/api/workbooks/${id}/sheets/s1/export.csv`)).text();
		expect(csv).toContain("'=cmd|x,2020-12-01");
		expect(csv).not.toContain("BODY-ONLY-TEXT");

		const xlsx = await api(server, `/api/workbooks/${id}/export.xlsx`);
		const files = unzip(Buffer.from(await xlsx.arrayBuffer()));
		const everything = [...files.values()].join("\n");
		expect(everything).toContain("=cmd|x");
		expect(everything).not.toContain("BODY-ONLY-TEXT");
		// The formula-looking text is a string cell, and the date is a number with a date format.
		const sheet = files.get("xl/worksheets/sheet1.xml") ?? "";
		expect(sheet).toMatch(/<c r="A2"[^>]*t="s"/);
		expect(sheet).toContain("<v>44166</v>");
		expect(sheet).not.toContain("<f>");
		expect([...files.keys()].some((name) => name.startsWith("docProps"))).toBe(false);
	});
});

describe("folders", () => {
	async function createIn(server: Server, folder: string, title = "Memo"): Promise<string> {
		const response = await api(server, "/api/workbooks", { title, folder });
		expect(response.status).toBe(201);
		return ((await response.json()) as Workbook).id;
	}

	async function library(server: Server): Promise<{
		folders: string[];
		workbooks: { id: string; folder: string }[];
	}> {
		return (await api(server, "/api/workbooks")).json() as Promise<{
			folders: string[];
			workbooks: { id: string; folder: string }[];
		}>;
	}

	async function lastLine(file: string): Promise<{ rev: number }> {
		const lines = (await readFile(file, "utf8")).trim().split("\n");
		return JSON.parse(lines.at(-1) ?? "{}");
	}

	const disk = (...names: string[]) => join(dataDir, "workbooks", ...names);

	it("are created, renamed, moved, and deleted as directories", async () => {
		const server = await start();
		expect((await api(server, "/api/folders", { path: "research" })).status).toBe(201);
		const nested = await api(server, "/api/folders", { path: "research/batteries" });
		expect(nested.status).toBe(201);
		expect(await nested.json()).toEqual({ path: "research/batteries" });
		expect((await api(server, "/api/folders", { path: "notes" })).status).toBe(201);
		expect((await api(server, "/api/folders", { path: "research" })).status).toBe(409);
		expect((await api(server, "/api/folders", { path: "Research" })).status).toBe(409);

		const moved = await api(server, "/api/folders/move", { from: "notes", to: "research/notes" });
		expect(await moved.json()).toEqual({ path: "research/notes" });
		const renamed = await api(server, "/api/folders/move", { from: "research", to: "study" });
		expect(renamed.status).toBe(200);
		expect((await library(server)).folders).toEqual(["study", "study/batteries", "study/notes"]);
		expect(existsSync(disk("study", "notes"))).toBe(true);
		expect(existsSync(disk("research"))).toBe(false);

		const intoItself = { from: "study", to: "study/batteries/study" };
		expect((await api(server, "/api/folders/move", intoItself)).status).toBe(400);
		const taken = { from: "study/notes", to: "study/Batteries" };
		expect((await api(server, "/api/folders/move", taken)).status).toBe(409);

		expect((await api(server, "/api/folders/delete", { path: "study/notes" })).status).toBe(204);
		expect(await readdir(disk("study"))).toEqual(["batteries"]);
		// A folder goes with the folders inside it.
		expect((await api(server, "/api/folders/delete", { path: "study" })).status).toBe(204);
		expect(await readdir(disk())).toEqual([]);
		expect((await api(server, "/api/folders/delete", { path: "study" })).status).toBe(404);
	});

	it("move a workbook with its id and content, and its next write lands in the moved log", async () => {
		const server = await start();
		const id = await createIn(server, "inbox");
		await addRow(server, id, "Samsung SDI");
		const before = await getWorkbook(server, id);

		const response = await api(server, `/api/workbooks/${id}/move`, { folder: "research/2026" });
		expect(await response.json()).toEqual({ folder: "research/2026" });
		expect(existsSync(disk("inbox", id))).toBe(false);
		expect(existsSync(disk("research", "2026", id, "changes.jsonl"))).toBe(true);
		expect(await getWorkbook(server, id)).toEqual(before);
		expect((await library(server)).workbooks).toMatchObject([{ id, folder: "research/2026" }]);

		await addRow(server, id, "LG Energy");
		expect(await lastLine(disk("research", "2026", id, "changes.jsonl"))).toMatchObject({ rev: 3 });
		const again = await api(server, `/api/workbooks/${id}/move`, { folder: "research/2026" });
		expect(again.status).toBe(409);
	});

	it("move the workbooks inside a renamed folder, which still take writes and load after a restart", async () => {
		const first = await start();
		const id = await createIn(first, "outer/inner");
		await addRow(first, id, "before");
		const renamed = await api(first, "/api/folders/move", { from: "outer", to: "renamed" });
		expect(renamed.status).toBe(200);
		await addRow(first, id, "after");
		const log = disk("renamed", "inner", id, "changes.jsonl");
		expect(await lastLine(log)).toMatchObject({ rev: 3 });
		await stop(first);

		const second = await start();
		const state = await getWorkbook(second, id);
		expect(state.rev).toBe(3);
		expect(state.sheets[0]?.rows.map((row) => row.cells)).toEqual([
			{ c1: "before" },
			{ c1: "after" },
		]);
		expect((await library(second)).workbooks).toMatchObject([{ id, folder: "renamed/inner" }]);
	});

	it("keep every write in the log while folders move under a stream of writes", async () => {
		const server = await start();
		const id = await createIn(server, "a");
		const writes = Array.from({ length: 30 }, (_, index) => addRow(server, id, `row ${index}`));
		const moves = [
			api(server, "/api/folders/move", { from: "a", to: "b" }),
			api(server, `/api/workbooks/${id}/move`, { folder: "c" }),
			api(server, "/api/folders/move", { from: "c", to: "d/e" }),
		];
		await Promise.all([...writes, ...moves]);
		expect((await getWorkbook(server, id)).rev).toBe(31);
		const lines = (await readFile(disk("d", "e", id, "changes.jsonl"), "utf8")).trim().split("\n");
		expect(lines.map((line) => JSON.parse(line).rev)).toEqual(
			Array.from({ length: 31 }, (_, index) => index + 1),
		);
		// No snapshot sync recreated a folder that had moved away.
		expect((await readdir(disk())).sort()).toEqual(["b", "d"]);
		expect(await readdir(disk("b"))).toEqual([]);
	});

	it("move every workbook of a deleted folder to the trash, and restore them to the same folders", async () => {
		const server = await start();
		const outer = await createIn(server, "keep", "Outer");
		const inner = await createIn(server, "keep/deep/er", "Inner");
		const other = await createIn(server, "other", "Other");
		await addRow(server, inner, "kept row");
		const before = await getWorkbook(server, inner);

		const response = await api(server, "/api/folders/delete", { path: "keep" });
		expect(response.status).toBe(204);
		expect(existsSync(disk("keep"))).toBe(false);
		expect((await library(server)).workbooks).toMatchObject([{ id: other }]);
		const trash = await trashOf(server);
		expect(trash.map((entry) => [entry.id, entry.title, entry.folder]).sort()).toEqual(
			[
				[outer, "Outer", "keep"],
				[inner, "Inner", "keep/deep/er"],
			].sort(),
		);

		for (const id of [outer, inner]) {
			expect((await api(server, `/api/trash/${id}/restore`, {})).status).toBe(200);
		}
		expect(existsSync(disk("keep", outer, "changes.jsonl"))).toBe(true);
		expect(existsSync(disk("keep", "deep", "er", inner, "changes.jsonl"))).toBe(true);
		expect(await getWorkbook(server, inner)).toEqual(before);
		expect(await trashOf(server)).toEqual([]);
	});

	it("refuse to delete a folder that holds a file of a person, and move nothing", async () => {
		const server = await start();
		const id = await createIn(server, "keep");
		await mkdir(disk("keep", "notes"));
		await writeFile(disk("keep", "notes", "todo.txt"), "x");
		const response = await api(server, "/api/folders/delete", { path: "keep" });
		expect(response.status).toBe(409);
		expect(existsSync(disk("keep", id, "changes.jsonl"))).toBe(true);
		expect(await trashOf(server)).toEqual([]);
	});

	it("delete a folder that holds only a file from the operating system", async () => {
		const server = await start();
		expect((await api(server, "/api/folders", { path: "mac" })).status).toBe(201);
		await writeFile(disk("mac", ".DS_Store"), "x");
		expect((await api(server, "/api/folders/delete", { path: "mac" })).status).toBe(204);
		expect(existsSync(disk("mac"))).toBe(false);

		// Any other file still counts: the folder is not ours to empty.
		expect((await api(server, "/api/folders", { path: "notes" })).status).toBe(201);
		await writeFile(disk("notes", "todo.txt"), "x");
		expect((await api(server, "/api/folders/delete", { path: "notes" })).status).toBe(409);
		expect(existsSync(disk("notes", "todo.txt"))).toBe(true);
	});

	it("do not follow a symbolic link under workbooks/ to a place outside the data directory", async () => {
		const outside = await mkdtemp(join(tmpdir(), "duo-seen-outside-"));
		try {
			await mkdir(join(outside, "x"));
			const server = await start();
			await createWorkbook(server);
			await symlink(outside, disk("link"));

			expect((await api(server, "/api/folders", { path: "link/sub" })).status).toBe(409);
			expect((await api(server, "/api/workbooks", { title: "Leak", folder: "link" })).status).toBe(
				409,
			);
			expect((await api(server, "/api/folders/delete", { path: "link/x" })).status).toBe(404);
			expect((await api(server, "/api/folders/move", { from: "link/x", to: "y" })).status).toBe(
				404,
			);
			expect((await readdir(outside)).sort()).toEqual(["x"]);
			const library = (await (await api(server, "/api/workbooks")).json()) as { folders: string[] };
			expect(library.folders).toEqual([]);
		} finally {
			await rm(outside, { recursive: true, force: true });
		}
	});

	it("keep writing to the directory in use when a copy of the workbook appears elsewhere", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		await addRow(server, id, "before the copy");
		// A person makes a backup copy inside the tree. It sorts before the original.
		await mkdir(disk("0-backup"));
		await cp(disk(id), disk("0-backup", id), { recursive: true });

		const listed = (await (await api(server, "/api/workbooks")).json()) as {
			workbooks: { id: string; folder: string }[];
		};
		expect(listed.workbooks.filter((workbook) => workbook.id === id)).toEqual([
			expect.objectContaining({ folder: "" }),
		]);
		await addRow(server, id, "after the copy");
		const lines = async (...path: string[]) =>
			(await readFile(disk(...path, "changes.jsonl"), "utf8")).trim().split("\n").length;
		expect(await lines(id)).toBe(3);
		expect(await lines("0-backup", id)).toBe(2);
	});

	it("do not treat a directory as a workbook when its change log is a link", async () => {
		const outside = await mkdtemp(join(tmpdir(), "duo-seen-outside-"));
		try {
			const target = join(outside, "log.jsonl");
			await writeFile(target, "not a change log");
			const server = await start();
			await createWorkbook(server);
			await mkdir(disk("planted-ab12"));
			await symlink(target, disk("planted-ab12", "changes.jsonl"));

			const listed = (await (await api(server, "/api/workbooks")).json()) as {
				workbooks: { id: string }[];
			};
			expect(listed.workbooks.map((workbook) => workbook.id)).not.toContain("planted-ab12");
			expect((await api(server, "/api/workbooks/planted-ab12")).status).toBe(404);
			expect(await readFile(target, "utf8")).toBe("not a change log");
		} finally {
			await rm(outside, { recursive: true, force: true });
		}
	});

	it("refuse a folder move that would nest its subfolders more than eight levels deep", async () => {
		const server = await start();
		expect((await api(server, "/api/folders", { path: "deep/1/2/3/4" })).status).toBe(201);
		expect((await api(server, "/api/folders", { path: "target/1/2/3" })).status).toBe(201);
		const moved = await api(server, "/api/folders/move", { from: "deep", to: "target/1/2/3/deep" });
		expect(moved.status).toBe(400);
		expect(existsSync(disk("deep", "1", "2", "3", "4"))).toBe(true);
		// One level less fits.
		expect(
			(await api(server, "/api/folders/move", { from: "deep", to: "target/1/2/deep" })).status,
		).toBe(200);
		expect(existsSync(disk("target", "1", "2", "deep", "1", "2", "3", "4"))).toBe(true);
	});

	it("refuse a path that leaves workbooks/ and create nothing outside it", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		for (const path of ["../outside", "a/../../b", "..", "./x"]) {
			expect((await api(server, "/api/folders", { path })).status).toBe(400);
			expect((await api(server, "/api/workbooks", { title: "x", folder: path })).status).toBe(400);
			expect((await api(server, `/api/workbooks/${id}/move`, { folder: path })).status).toBe(400);
		}
		await api(server, "/api/folders", { path: "inside" });
		const outward = { from: "inside", to: "../../escaped" };
		expect((await api(server, "/api/folders/move", outward)).status).toBe(400);
		expect((await readdir(dataDir)).sort()).toEqual(["server.lock", "token", "workbooks"]);
		expect((await readdir(disk())).sort()).toEqual(["inside", id].sort());
	});

	it("find a workbook that was moved with the file system while the server runs", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		await addRow(server, id, "before");
		await mkdir(disk("moved by hand"));
		await rename(disk(id), disk("moved by hand", id));

		const listed = await library(server);
		expect(listed.folders).toEqual(["moved by hand"]);
		expect(listed.workbooks).toMatchObject([{ id, folder: "moved by hand" }]);
		await addRow(server, id, "after");
		expect(await lastLine(disk("moved by hand", id, "changes.jsonl"))).toMatchObject({ rev: 3 });
	});

	it("send a library event on /api/events and on the stream of a workbook", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const streams = [
			await fetch(`${server.base}/api/events`),
			await fetch(`${server.base}/api/workbooks/${id}/events`),
		];
		expect((await api(server, "/api/folders", { path: "new" })).status).toBe(201);
		for (const stream of streams) {
			const reader = stream.body?.getReader();
			if (reader === undefined) throw new Error("The event stream has no body.");
			let text = "";
			while (!/event: library\ndata: \{\}\n\n/.test(text)) {
				const chunk = await reader.read();
				if (chunk.done) break;
				text += new TextDecoder().decode(chunk.value);
			}
			await reader.cancel();
			expect(text).toContain("event: library\ndata: {}\n\n");
		}
	});

	it("are given to list_workbooks and create_workbook over MCP", async () => {
		const server = await start();
		const rootId = await createWorkbook(server);
		const client = await connectMcp(server);
		const created = textOf(
			await client.callTool({
				name: "create_workbook",
				arguments: { title: "Cells", folder: "research/batteries", reason: "Start the research" },
			}),
		);
		const id = /workbook (\S+)/.exec(created)?.[1] ?? "";
		expect(created).toContain(" in /research/batteries | rev 1");
		expect(existsSync(disk("research", "batteries", id, "changes.jsonl"))).toBe(true);

		const inResearch = textOf(
			await client.callTool({ name: "list_workbooks", arguments: { folder: "research" } }),
		);
		expect(inResearch).toContain(`${id} | Cells | /research/batteries | rev 1`);
		expect(inResearch).not.toContain(rootId);
		const all = textOf(await client.callTool({ name: "list_workbooks", arguments: {} }));
		expect(all).toContain(`${rootId} | Competitors | / | rev 1`);
		const other = await client.callTool({ name: "list_workbooks", arguments: { folder: "other" } });
		expect(textOf(other)).toBe("No workbooks in /other.");
		const overview = textOf(
			await client.callTool({ name: "get_workbook", arguments: { workbook: id } }),
		);
		expect(overview).toContain("| folder /research/batteries |");
		const bad = await client.callTool({
			name: "create_workbook",
			arguments: { title: "x", folder: "../out", reason: "Try a bad folder" },
		});
		expect(bad.isError).toBe(true);
		await client.close();
	});
});

describe("trash", () => {
	const disk = (...names: string[]) => join(dataDir, "workbooks", ...names);
	const trashDir = (...names: string[]) => join(dataDir, "trash", ...names);
	const remove = (server: Server, path: string) =>
		fetch(`${server.base}${path}`, { method: "DELETE" });

	async function createIn(server: Server, folder: string, title: string): Promise<string> {
		const response = await api(server, "/api/workbooks", { title, folder });
		expect(response.status).toBe(201);
		return ((await response.json()) as Workbook).id;
	}

	it("keeps a deleted workbook with its record, and restores it to its folder with its id and rows", async () => {
		const server = await start();
		const id = await createIn(server, "research/batteries", "Cells");
		await addRow(server, id, "Samsung SDI");
		const before = await getWorkbook(server, id);

		expect((await remove(server, `/api/workbooks/${id}`)).status).toBe(204);
		expect(existsSync(disk("research", "batteries", id))).toBe(false);
		const names = await readdir(trashDir());
		const name = names.find((entry) => !entry.endsWith(".json")) ?? "";
		expect(name).toMatch(new RegExp(`^${id}-\\d{8}T\\d{9}Z$`));
		expect(names.sort()).toEqual([name, `${name}.json`].sort());
		expect(existsSync(trashDir(name, "changes.jsonl"))).toBe(true);
		const record = JSON.parse(await readFile(trashDir(`${name}.json`), "utf8"));
		expect(record).toEqual({
			id,
			title: "Cells",
			folder: "research/batteries",
			deletedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
			actor: { kind: "user", name: "owner" },
			reason: null,
		});
		expect(await trashOf(server)).toEqual([record]);
		expect((await api(server, `/api/workbooks/${id}`)).status).toBe(404);

		// The folder that held it is gone too, and the restore makes it again.
		expect((await api(server, "/api/folders/delete", { path: "research" })).status).toBe(204);
		const restored = await api(server, `/api/trash/${id}/restore`, {});
		expect(await restored.json()).toEqual({ folder: "research/batteries" });
		expect(existsSync(disk("research", "batteries", id, "changes.jsonl"))).toBe(true);
		expect(await getWorkbook(server, id)).toEqual(before);
		expect(await readdir(trashDir())).toEqual([]);
		expect(await trashOf(server)).toEqual([]);
		await addRow(server, id, "after the restore");
		expect((await getWorkbook(server, id)).rev).toBe(3);
	});

	it("restores into a chosen folder, created when missing, and refuses a place that is taken", async () => {
		const server = await start();
		const id = await createIn(server, "inbox", "Memo");
		expect((await remove(server, `/api/workbooks/${id}`)).status).toBe(204);
		const restored = await api(server, `/api/trash/${id}/restore`, { folder: "archive/2026" });
		expect(await restored.json()).toEqual({ folder: "archive/2026" });
		expect(existsSync(disk("archive", "2026", id, "changes.jsonl"))).toBe(true);
		expect((await api(server, `/api/trash/${id}/restore`, {})).status).toBe(404);

		// A folder by the name of the workbook id takes its place in the folder it was in.
		expect((await remove(server, `/api/workbooks/${id}`)).status).toBe(204);
		expect((await api(server, "/api/folders", { path: `archive/2026/${id}` })).status).toBe(201);
		expect((await api(server, `/api/trash/${id}/restore`, {})).status).toBe(409);
		expect(await trashOf(server)).toMatchObject([{ id }]);
	});

	it("lists an entry from before trash records, the newest of two with one id, and restores it to the top level", async () => {
		const server = await start();
		const id = await createIn(server, "old", "From an older version");
		await addRow(server, id, "row");
		await mkdir(trashDir(), { recursive: true });
		await cp(disk("old", id), trashDir(`${id}-20261201T000000000Z`), { recursive: true });
		await cp(disk("old", id), trashDir(`${id}-20261203T040506007Z`), { recursive: true });

		expect(await trashOf(server)).toEqual([
			{
				id,
				title: "From an older version",
				folder: "",
				deletedAt: "2026-12-03T04:05:06.007Z",
				actor: null,
				reason: null,
			},
		]);
		// An id is in the trash at most once.
		expect((await remove(server, `/api/workbooks/${id}`)).status).toBe(409);
		expect(existsSync(disk("old", id, "changes.jsonl"))).toBe(true);

		await rm(disk("old", id), { recursive: true });
		expect(await (await api(server, `/api/trash/${id}/restore`, {})).json()).toEqual({
			folder: "",
		});
		expect((await getWorkbook(server, id)).rev).toBe(2);
		expect(await readdir(trashDir())).toEqual([`${id}-20261201T000000000Z`]);
		expect(await trashOf(server)).toMatchObject([{ deletedAt: "2026-12-01T00:00:00.000Z" }]);
	});

	it("deletes a workbook in the trash for good, and tells the pages", async () => {
		const server = await start();
		const id = await createIn(server, "", "Gone");
		expect((await remove(server, `/api/workbooks/${id}`)).status).toBe(204);
		const events = await fetch(`${server.base}/api/events`);
		expect((await remove(server, `/api/trash/${id}`)).status).toBe(204);
		expect(await readdir(trashDir())).toEqual([]);
		expect(await trashOf(server)).toEqual([]);
		expect((await remove(server, `/api/trash/${id}`)).status).toBe(404);
		expect((await api(server, `/api/trash/${id}/restore`, {})).status).toBe(404);

		const reader = events.body?.getReader();
		if (reader === undefined) throw new Error("The event stream has no body.");
		let text = "";
		while (!text.includes("event: library")) {
			const chunk = await reader.read();
			if (chunk.done) break;
			text += new TextDecoder().decode(chunk.value);
		}
		await reader.cancel();
		expect(text).toContain("event: library\ndata: {}\n\n");
	});
});

describe("the library over MCP", () => {
	const disk = (...names: string[]) => join(dataDir, "workbooks", ...names);

	async function tool(client: Client, name: string, args: Record<string, unknown>) {
		const result = await client.callTool({ name, arguments: args });
		return { text: textOf(result), isError: result.isError === true };
	}

	it("move, delete, and restore workbooks and create, rename, and delete folders with edit_library", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		const edit = (actions: unknown[], reason = "Sort the research") =>
			tool(client, "edit_library", { actions, reason });

		const first = await edit([
			{ action: "create_folder", path: "inbox" },
			{ action: "move_workbook", workbook: id, folder: "inbox" },
			{ action: "move_folder", from: "inbox", to: "archive" },
			{ action: "delete_workbook", workbook: id },
		]);
		expect(first).toEqual({
			isError: false,
			text: [
				"created /inbox",
				`moved ${id} to /inbox`,
				"moved /inbox to /archive",
				`moved ${id} to the trash`,
			].join("\n"),
		});
		const trash = await tool(client, "list_workbooks", { trash: true });
		expect(trash.text).toMatch(
			new RegExp(
				`^${id} \\| Competitors \\| from /archive \\| deleted \\S+ \\| by agent test-agent \\| Sort the research$`,
			),
		);
		expect((await tool(client, "list_workbooks", { trash: true, folder: "other" })).text).toBe(
			"The trash holds no workbooks from /other.",
		);

		const second = await edit([
			{ action: "restore_workbook", workbook: id, folder: "kept/2026" },
			{ action: "delete_folder", path: "archive" },
			{ action: "delete_folder", path: "kept" },
		]);
		expect(second.text).toBe(
			[
				`restored ${id} from the trash to /kept/2026`,
				"deleted /archive, 0 workbooks moved to the trash",
				"deleted /kept, 1 workbook moved to the trash",
			].join("\n"),
		);
		expect(await trashOf(server)).toMatchObject([
			{ id, folder: "kept/2026", actor: { kind: "agent" }, reason: "Sort the research" },
		]);
		expect(await readdir(disk())).toEqual([]);
		await client.close();
	});

	it("stop edit_library at the first failure, say which actions ran, and never delete for good", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		const client = await connectMcp(server);
		const failed = await tool(client, "edit_library", {
			actions: [
				{ action: "create_folder", path: "a" },
				{ action: "move_workbook", workbook: "nosuchbook", folder: "a" },
				{ action: "create_folder", path: "b" },
				{ action: "create_folder", path: "c" },
			],
			reason: "Sort",
		});
		expect(failed.isError).toBe(true);
		const lines = failed.text.split("\n");
		expect(lines[0]).toBe("created /a");
		expect(lines[1]).toMatch(
			/^stopped at action 2 \(move_workbook\): Unknown workbook "nosuchbook"/,
		);
		expect(lines[2]).toBe("2 later actions did not run");
		expect(await readdir(disk())).toEqual(["a", id].sort());

		const silent = await tool(client, "edit_library", {
			actions: [{ action: "delete_workbook", workbook: id }],
			reason: " ",
		});
		expect(silent.isError).toBe(true);
		expect(existsSync(disk(id, "changes.jsonl"))).toBe(true);

		await tool(client, "edit_library", {
			actions: [{ action: "delete_workbook", workbook: id }],
			reason: "Try to delete for good next",
		});
		const purge = await tool(client, "edit_library", {
			actions: [{ action: "purge_workbook", workbook: id }],
			reason: "Delete it for good",
		});
		expect(purge.isError).toBe(true);
		expect(await trashOf(server)).toMatchObject([{ id }]);
		await client.close();
	});

	it("give export_workbook a URL of this server that downloads the file", async () => {
		const server = await start();
		const id = await createWorkbook(server);
		await addRow(server, id, "Samsung SDI");
		const client = await connectMcp(server);
		const exportUrl = async (args: Record<string, unknown>) =>
			tool(client, "export_workbook", { workbook: id, ...args });

		const xlsx = await exportUrl({ format: "xlsx" });
		expect(xlsx.text).toBe(`${server.base}/api/workbooks/${id}/export.xlsx`);
		const file = await fetch(xlsx.text);
		expect(file.status).toBe(200);
		expect(
			Buffer.from(await file.arrayBuffer())
				.subarray(0, 2)
				.toString(),
		).toBe("PK");

		expect((await exportUrl({ format: "csv" })).isError).toBe(true);
		const csv = await exportUrl({ format: "csv", sheet: "Sheet 1" });
		expect(csv.text).toBe(`${server.base}/api/workbooks/${id}/sheets/s1/export.csv`);
		expect(await (await fetch(csv.text)).text()).toContain("Samsung SDI");
		const zip = await exportUrl({ format: "html_zip", lang: "ko" });
		expect(zip.text).toBe(`${server.base}/api/workbooks/${id}/export-html.zip?lang=ko`);
		expect((await exportUrl({ format: "html", sheet: "Nope" })).isError).toBe(true);
		await client.close();
	});

	it("tell an agent to send the token with an export URL when the server requires it", async () => {
		const server = await start(dataDir, ["--require-token"]);
		const token = (await readFile(join(dataDir, "token"), "utf8")).trim();
		const authorization = `Bearer ${token}`;
		const created = await fetch(`${server.base}/api/workbooks`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization },
			body: JSON.stringify({ title: "Locked" }),
		});
		const { id } = (await created.json()) as Workbook;
		const client = new Client({ name: "vitest", version: "1.0.0" });
		await client.connect(
			new StreamableHTTPClientTransport(new URL(`${server.base}/mcp`), {
				requestInit: { headers: { authorization } },
			}),
		);
		const [url, hint] = (
			await tool(client, "export_workbook", { workbook: id, format: "xlsx" })
		).text.split("\n");
		expect(hint).toContain('"Authorization: Bearer <token>"');
		expect((await fetch(url ?? "")).status).toBe(401);
		expect((await fetch(url ?? "", { headers: { authorization } })).status).toBe(200);
		await client.close();
	});
});
