import { type ChildProcess, spawn } from "node:child_process";
import { appendFile, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import type { Workbook } from "@duo-seen/core";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
});

/** The files of a zip archive, by name, as text. Reads the central directory. */
function unzip(zip: Buffer): Map<string, string> {
	const files = new Map<string, string>();
	const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
	let offset = zip.readUInt32LE(end + 16);
	for (let count = zip.readUInt16LE(end + 10); count > 0; count -= 1) {
		const method = zip.readUInt16LE(offset + 10);
		const size = zip.readUInt32LE(offset + 20);
		const nameLength = zip.readUInt16LE(offset + 28);
		const skip = zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
		const local = zip.readUInt32LE(offset + 42);
		const name = zip.toString("utf8", offset + 46, offset + 46 + nameLength);
		const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
		const data = zip.subarray(start, start + size);
		files.set(name, (method === 8 ? inflateRawSync(data) : data).toString("utf8"));
		offset += 46 + nameLength + skip;
	}
	return files;
}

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
		expect(await (await api(server, "/api/workbooks")).json()).toEqual([]);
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
		expect(id).toMatch(/^suppliers-/);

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
		expect((await tool(client, "list_workbooks")).text).toContain("| Suppliers | rev 5 |");
		expect((await tool(client, "list_workbooks")).text).toContain("Companies (2 rows)");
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
