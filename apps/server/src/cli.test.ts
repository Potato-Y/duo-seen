import { type ChildProcess, spawn } from "node:child_process";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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

function launch(dir: string): { child: ChildProcess; output: () => string; exit: Promise<number> } {
	const child = spawn(process.execPath, [CLI, "--port", "0", "--data-dir", dir], {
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

async function start(dir = dataDir): Promise<Server> {
	const { child, output, exit } = launch(dir);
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
