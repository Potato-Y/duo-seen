// The real mouse and keyboard in Chrome. `e2e/run.mjs` runs in Firefox, whose headless mode never
// fires `drop` for a mouse drag, so it sends the drag events of a workbook, a folder, a column,
// and a sheet tab from a script. That cannot show that a press on the element starts a drag at
// all: a menu that opened on pointer down once kept column drags from starting. This script
// presses, moves, and releases the mouse for those drags, and repeats the selection, copy, and
// paste checks in a second browser.
//
// Run `npm run build` first, then `npm run e2e:drag`.
// DUO_SEEN_E2E_CHROME is the path of the Chrome binary. Default: /opt/google/chrome/chrome.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const CLI = fileURLToPath(new URL("../apps/server/dist/cli.mjs", import.meta.url));
const CHROME = process.env.DUO_SEEN_E2E_CHROME ?? "/opt/google/chrome/chrome";
if (!existsSync(CLI))
	throw new Error("apps/server/dist/cli.mjs is missing. Run `npm run build` first.");
if (!existsSync(CHROME)) throw new Error(`No Chrome at ${CHROME}. Set DUO_SEEN_E2E_CHROME.`);

const dataDir = mkdtempSync(join(tmpdir(), "duo-seen-drag-"));
const results = [];
const check = (name, ok, detail = "") =>
	results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [CLI, "--port", "0", "--data-dir", dataDir], {
	cwd: tmpdir(),
});
let serverLog = "";
server.stdout.on("data", (chunk) => {
	serverLog += chunk;
});
let base;
for (let tries = 0; tries < 100 && base === undefined; tries += 1) {
	await sleep(100);
	base = /MCP: +(http:\/\/\S+)\/mcp/.exec(serverLog)?.[1];
}
if (base === undefined) throw new Error(`The server did not start: ${serverLog}`);

async function api(path, body) {
	const response = await fetch(`${base}${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers: { "Content-Type": "application/json" },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	return response.status === 204 ? null : response.json();
}

await api("/api/folders", { path: "Research" });
await api("/api/folders", { path: "Archive" });
const { id } = await api("/api/workbooks", { title: "Drag check" });
const path = `/api/workbooks/${encodeURIComponent(id)}`;
await api(`${path}/changes`, {
	inputs: [
		{ op: "column.add", sheetId: "s1", name: "Country", type: "text" },
		{ op: "column.add", sheetId: "s1", name: "Revenue", type: "number" },
		{ op: "sheet.add", name: "Second" },
		{ op: "sheet.add", name: "Third" },
		{ op: "row.add", sheetId: "s1", cells: { c1: "LG", c2: "KR", c3: 33.7 } },
		{ op: "row.add", sheetId: "s1", cells: { c1: "CATL", c2: "CN", c3: 76.2 } },
		{ op: "row.add", sheetId: "s1", cells: { c1: "Panasonic", c2: "JP", c3: 9.1 } },
	],
});
const workbook = () => api(path);
const firstSheet = async () => (await workbook()).sheets.find((sheet) => sheet.id === "s1");

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
try {
	const page = await browser.newPage();
	await page.setViewport({ width: 1440, height: 900 });
	const byText = (selector, text) =>
		page.evaluateHandle(
			(s, t) => [...document.querySelectorAll(s)].find((el) => el.textContent.trim().startsWith(t)),
			selector,
			text,
		);
	/** Presses the mouse on the middle of `from`, moves to the middle of `to`, and releases. */
	const drag = async (from, to) => {
		const a = await from.boundingBox();
		const b = await to.boundingBox();
		const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
		const end = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(start.x + 6, start.y + 6, { steps: 3 });
		await page.mouse.move(end.x, end.y, { steps: 12 });
		await sleep(150);
		await page.mouse.up();
		await sleep(500);
	};

	// A workbook onto a folder, on the home page.
	await page.goto(`${base}/`);
	await page.waitForSelector('main a[href^="/w/"]');
	await drag(
		await page.$('main a[href^="/w/"]'),
		await byText("main button[aria-expanded]", "Research"),
	);
	const folder = (await api("/api/workbooks")).workbooks.find((entry) => entry.id === id)?.folder;
	check(
		"a workbook dragged with the mouse onto a folder moves into it",
		folder === "Research",
		folder,
	);
	await drag(
		await byText("main button[aria-expanded]", "Archive"),
		await byText("main button[aria-expanded]", "Research"),
	);
	const folders = (await api("/api/workbooks")).folders.join(", ");
	check(
		"a folder dragged with the mouse onto a folder moves into it",
		folders === "Research, Research/Archive",
		folders,
	);

	await page.goto(`${base}/w/${encodeURIComponent(id)}`);
	await page.waitForSelector(".rdg-row");

	// A folder out of its folder, onto the empty part of the sidebar.
	const nested = await (await byText("nav button[aria-expanded]", "Archive")).boundingBox();
	const sidebar = await (await page.$("nav > div > div")).boundingBox();
	await page.mouse.move(nested.x + nested.width / 2, nested.y + nested.height / 2);
	await page.mouse.down();
	await page.mouse.move(nested.x + nested.width / 2 + 6, nested.y + nested.height / 2 + 6, {
		steps: 3,
	});
	await page.mouse.move(sidebar.x + sidebar.width / 2, sidebar.y + sidebar.height - 20, {
		steps: 12,
	});
	await sleep(150);
	await page.mouse.up();
	await sleep(500);
	const topLevel = (await api("/api/workbooks")).folders.join(", ");
	check(
		"a folder dragged with the mouse to the empty part of the sidebar moves to the top level",
		topLevel === "Archive, Research",
		topLevel,
	);

	// A column header onto another.
	await drag(
		await byText("[role=columnheader]", "Revenue"),
		await byText("[role=columnheader]", "Name"),
	);
	const columns = (await firstSheet()).columns.map((column) => column.name).join(", ");
	check(
		"a column header dragged with the mouse moves the column",
		columns === "Revenue, Name, Country",
		columns,
	);
	const menus = await page.$$eval("[role=menu]", (found) => found.length);
	check("a press on a column name opens no menu", menus === 0, `${menus} menus`);

	// Rows: a drag on the row headers selects rows, and a drag on selected rows moves them.
	const header = (name) =>
		page.evaluateHandle(
			(text) =>
				[...document.querySelectorAll(".rdg-row")]
					.find((row) => row.textContent.includes(text))
					?.querySelector("[role=gridcell]"),
			name,
		);
	const rowNames = async () => (await firstSheet()).rows.map((row) => row.cells.c1).join(", ");
	/** Presses the mouse near the left edge of `from`, where the row number is, and releases on `to`. */
	const dragHeader = async (from, to) => {
		const a = await from.boundingBox();
		const b = await to.boundingBox();
		await page.mouse.move(a.x + 8, a.y + a.height / 2);
		await page.mouse.down();
		await page.mouse.move(a.x + 8, a.y + a.height / 2 + 8, { steps: 3 });
		await page.mouse.move(b.x + 8, b.y + b.height / 2, { steps: 8 });
		await sleep(150);
		await page.mouse.up();
		await sleep(400);
	};
	const selectedHeaders = () =>
		page.$$eval(".rdg-row", (found) =>
			found
				.filter((row) =>
					row.querySelector("[role=gridcell]").className.includes("row-header-selected"),
				)
				.map((row) => row.querySelector("[role=gridcell]").textContent.trim())
				.join(","),
		);
	const before = (await workbook()).rev;
	await dragHeader(await header("LG"), await header("CATL"));
	check(
		"a drag on the row headers selects those rows and moves nothing",
		(await selectedHeaders()) === "1,2" && (await workbook()).rev === before,
		await selectedHeaders(),
	);
	await dragHeader(await header("LG"), await header("Panasonic"));
	check(
		"a drag on selected rows moves them after the row they are dropped on",
		(await rowNames()) === "Panasonic, LG, CATL",
		await rowNames(),
	);
	check("the moved rows are one change", (await workbook()).rev === before + 1);
	check(
		"the moved rows stay selected",
		(await selectedHeaders()) === "2,3",
		await selectedHeaders(),
	);
	// A row selected with the mouse alone holds the focus in the grid, so the Delete key reaches it.
	const catl = await (await header("CATL")).boundingBox();
	await page.mouse.click(catl.x + 8, catl.y + catl.height / 2);
	await page.keyboard.press("Delete");
	await sleep(300);
	const asked = await page.$$eval("[role=alertdialog]", (found) =>
		found.map((el) => el.textContent).join(""),
	);
	check(
		"a row selected with the mouse and the Delete key open the delete dialog",
		// The first column is Revenue since the column move above.
		asked.includes('Delete the row "76.2"?'),
		asked,
	);
	await page.keyboard.press("Escape");
	await sleep(300);

	// Cells: a drag across cells selects them, and copy and paste carry their text.
	const cell = (text) => byText("[role=gridcell]", text);
	const copied = () =>
		page.evaluate(
			() =>
				new Promise((resolve) => {
					window.addEventListener(
						"copy",
						(event) => resolve(event.clipboardData.getData("text/plain")),
						{ once: true },
					);
					setTimeout(() => resolve("no copy event"), 1500);
				}),
		);
	const press = async (key) => {
		await page.keyboard.down("Control");
		await page.keyboard.press(key);
		await page.keyboard.up("Control");
		await sleep(400);
	};
	await drag(await cell("9.1"), await cell("KR"));
	const selectedCells = await page.$$eval("[role=gridcell].cell-selected", (found) =>
		found.map((el) => el.textContent.trim()).join(","),
	);
	check(
		"a drag across cells selects the rectangle between them",
		selectedCells === "9.1,Panasonic,JP,33.7,LG,KR",
		selectedCells,
	);
	const text = copied();
	await press("KeyC");
	check(
		"copy puts the selected cells on the clipboard as tab separated text",
		(await text) === "9.1\tPanasonic\tJP\r\n33.7\tLG\tKR",
		JSON.stringify(await text),
	);
	await (await cell("76.2")).click();
	await press("KeyV");
	const pasted = (await firstSheet()).rows
		.map((row) => `${row.cells.c3} ${row.cells.c1} ${row.cells.c2}`)
		.join(" | ");
	check(
		"paste writes the copied cells from the selected cell and adds the row that is missing",
		pasted === "9.1 Panasonic JP | 33.7 LG KR | 9.1 Panasonic JP | 33.7 LG KR",
		pasted,
	);

	// The corner selects every cell.
	await page.click('[role=columnheader] button[aria-label="Select all cells"]');
	const all = copied();
	await press("KeyC");
	check(
		"the corner of the grid selects every cell",
		(await all).split("\r\n").length === 4,
		JSON.stringify(await all),
	);

	// A sheet tab onto another.
	await drag(await byText("main nav button", "Sheet 1"), await byText("main nav button", "Third"));
	const sheets = (await workbook()).sheets.map((sheet) => sheet.name).join(", ");
	check(
		"a sheet tab dragged with the mouse moves the sheet",
		sheets === "Second, Third, Sheet 1",
		sheets,
	);
} finally {
	await browser.close();
	server.kill("SIGTERM");
	await sleep(300);
	rmSync(dataDir, { recursive: true, force: true });
}

console.log(results.join("\n"));
const failed = results.filter((line) => line.startsWith("FAIL")).length;
console.log(`${results.length - failed} of ${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
