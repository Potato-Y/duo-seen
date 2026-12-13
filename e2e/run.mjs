// End-to-end check of the built app in a real browser. Run `npm run build` first, then
// `npm run e2e`. It starts the bundled server on a free port with a temporary data directory,
// writes to it as an agent over MCP, and drives the page in Firefox.
//
// DUO_SEEN_E2E_BROWSER is the path of the Firefox binary. Default: /usr/bin/firefox.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import puppeteer from "puppeteer-core";

const CLI = fileURLToPath(new URL("../apps/server/dist/cli.mjs", import.meta.url));
const FIREFOX = process.env.DUO_SEEN_E2E_BROWSER ?? "/usr/bin/firefox";
if (!existsSync(CLI))
	throw new Error("apps/server/dist/cli.mjs is missing. Run `npm run build` first.");
if (!existsSync(FIREFOX)) throw new Error(`No Firefox at ${FIREFOX}. Set DUO_SEEN_E2E_BROWSER.`);

const dataDir = mkdtempSync(join(tmpdir(), "duo-seen-e2e-"));
const results = [];
const consoleErrors = [];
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
server.stderr.on("data", (chunk) => {
	serverLog += chunk;
});
let base;
for (let tries = 0; tries < 100 && base === undefined; tries += 1) {
	await sleep(100);
	base = /MCP: +(http:\/\/\S+)\/mcp/.exec(serverLog)?.[1];
}
if (base === undefined) throw new Error(`The server did not start: ${serverLog}`);

const mcp = new Client({ name: "e2e", version: "1.0.0" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp?agent=claude-code`)));
async function call(name, args = {}) {
	const result = await mcp.callTool({ name, arguments: args });
	const text = result.content.map((block) => block.text).join("\n");
	if (result.isError) throw new Error(`${name}: ${text}`);
	return text;
}

const BODY = {
	root: "page",
	elements: {
		page: { type: "Stack", props: {}, children: ["heading", "facts", "note", "plants", "source"] },
		heading: { type: "Heading", props: { text: "LG에너지솔루션 요약", level: 2 } },
		facts: { type: "KeyValue", props: { items: [{ key: "본사", value: "서울" }] } },
		note: {
			type: "Callout",
			props: { tone: "warning", title: "확인 필요", text: "잠정치입니다." },
		},
		plants: {
			type: "Table",
			props: { columns: ["공장", "생산 능력"], rows: [["폴란드", "86 GWh"]] },
		},
		source: {
			type: "Markdown",
			props: {
				text: "출처: [사업보고서](https://example.com/report) <script>alert(1)</script> ![x](https://example.com/pixel.png)",
			},
		},
	},
};

const created = await call("create_workbook", {
	title: "전기차 배터리 시장 조사",
	info: "## 목표\n\n배터리 제조사의 **생산 능력**을 비교한다.",
	sheets: [
		{
			name: "제조사",
			columns: [
				{ name: "회사", type: "text" },
				{ name: "국가", type: "select", options: ["한국", "중국", "일본"] },
				{ name: "매출", type: "number" },
				{ name: "상장", type: "checkbox" },
				{ name: "제품", type: "multi_select" },
			],
		},
	],
	reason: "배터리 시장 조사 workbook 생성",
});
const id = /workbook (\S+)/.exec(created)?.[1];
await call("write_rows", {
	workbook: id,
	sheet: "제조사",
	reason: "1차 조사 결과 입력",
	rows: [
		{
			cells: { 회사: "LG에너지솔루션", 국가: "한국", 매출: 33.7, 상장: true, 제품: ["파우치"] },
			body: BODY,
		},
		{ cells: { 회사: "CATL", 국가: "중국", 매출: 76.2, 상장: true } },
		{ cells: { 회사: "파나소닉", 국가: "일본", 매출: 9.1 } },
	],
});

const browser = await puppeteer.launch({
	browser: "firefox",
	executablePath: FIREFOX,
	headless: true,
	extraPrefsFirefox: { "intl.accept_languages": "ko-KR, ko" },
});
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (["error", "warn"].includes(message.type()))
			consoleErrors.push(`${message.type()}: ${message.text()}`);
	});
	page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));
	const has = (selector, text) =>
		page
			.waitForFunction(
				(s, t) => [...document.querySelectorAll(s)].some((el) => el.textContent.includes(t)),
				{ timeout: 6000, polling: 100 },
				selector,
				text,
			)
			.then(
				() => true,
				() => false,
			);
	const gone = (selector, text) =>
		page
			.waitForFunction(
				(s, t) => ![...document.querySelectorAll(s)].some((el) => el.textContent.includes(t)),
				{ timeout: 6000, polling: 100 },
				selector,
				text,
			)
			.then(
				() => true,
				() => false,
			);
	const clickMenuItem = async (pattern) => {
		await sleep(300);
		for (const item of await page.$$("[role=menuitem]")) {
			if (pattern.test(await item.evaluate((el) => el.textContent))) return item.click();
		}
		throw new Error(`No menu item matches ${pattern}`);
	};

	await page.setViewport({ width: 1440, height: 900 });
	const response = await page.goto(`${base}/`);
	const policy = response.headers()["content-security-policy"] ?? "";
	check(
		"the server sends the page with a content security policy",
		policy.includes("default-src 'self'"),
	);
	check("the list shows the workbook", await has("main a", "전기차 배터리 시장 조사"));
	// The page and the server are from one build, so the page shows no warning about it.
	const builds = await page.evaluate(async () => ({
		page: document.querySelector("script[type=module][src]").getAttribute("src").split("/").at(-1),
		server: (await fetch("/api/session").then((r) => r.json())).web,
		warning: [...document.querySelectorAll("[role=alert]")].some((el) =>
			el.textContent.includes("버전이 다릅니다"),
		),
	}));
	check(
		"the server reports the web build that the page runs, and the page shows no version warning",
		builds.page === builds.server && !builds.warning,
		JSON.stringify(builds),
	);

	// The create button works without a title. It used to be disabled and silent.
	await page.click("main form button[type=submit]");
	check(
		"creating a workbook without a title opens it with a default title",
		(await page
			.waitForFunction(() => location.pathname.startsWith("/w/"), { timeout: 6000 })
			.then(
				() => true,
				() => false,
			)) && (await has("header", "제목 없는 워크북")),
	);
	await page.goto(`${base}/`);
	check(
		"the list shows both workbooks",
		(await has("main a", "제목 없는 워크북")) && (await has("main a", "전기차 배터리 시장 조사")),
	);

	await page.click(`a[href="/w/${encodeURIComponent(id)}"]`);
	check(
		"the grid shows the rows",
		(await has(".rdg-row", "LG에너지솔루션")) && (await has(".rdg-row", "CATL")),
	);
	check(
		"the connection is live before any new change",
		await has("header [role=status]", "실시간"),
	);
	check("the info area renders Markdown", await has("h2", "목표"));
	check("the timeline shows the agent's reason", await has("aside li", "1차 조사 결과 입력"));
	const layout = await page.evaluate(() => {
		const aside = document.querySelector("aside")?.getBoundingClientRect();
		const grid = document.querySelector(".rdg")?.getBoundingClientRect();
		return aside && grid
			? { asideLeft: aside.left, gridLeft: grid.left, gridRight: grid.right }
			: null;
	});
	check(
		"on a wide window the table is on the left and the timeline on the right",
		layout !== null &&
			layout.gridLeft < layout.asideLeft &&
			layout.gridRight <= layout.asideLeft + 1,
		JSON.stringify(layout),
	);

	// The agent writes while the page is open.
	await call("write_rows", {
		workbook: id,
		sheet: "제조사",
		reason: "삼성SDI 추가 및 CATL 매출 정정",
		rows: [
			{ cells: { 회사: "삼성SDI", 국가: "한국", 매출: 22.7 } },
			{ id: "r2", cells: { 매출: 80.1 } },
		],
	});
	check("a row that the agent adds appears without a reload", await has(".rdg-row", "삼성SDI"));
	check("a cell that the agent updates shows the new value", await has(".rdg-row", "80.1"));
	const flashed = await page.waitForSelector(".cell-flash", { timeout: 1500 }).then(
		() => true,
		() => false,
	);
	check("cells that the agent touched flash", flashed);
	check(
		"the timeline shows the new reason",
		await has("aside li", "삼성SDI 추가 및 CATL 매출 정정"),
	);

	// The person edits a cell in the page.
	const cell = await page.evaluateHandle(() =>
		[...document.querySelectorAll(".rdg-row")]
			.find((row) => row.textContent.includes("파나소닉"))
			.querySelector('[role="gridcell"][aria-colindex="4"]'),
	);
	await cell.click({ count: 2 });
	await page.keyboard.down("Control");
	await page.keyboard.press("a");
	await page.keyboard.up("Control");
	await page.keyboard.type("9.5");
	await page.keyboard.press("Enter");
	check("an edit in the page is saved", await has(".rdg-row", "9.5"));
	check(
		"the person's edit appears in the timeline with a summary",
		await has("aside ol > li:first-child", "9.1 → 9.5"),
	);
	const changes = await call("get_changes", { workbook: id, since_rev: 3 });
	check(
		"the agent sees the person's edit in get_changes",
		/user owner .*매출: 9.1 → 9.5/.test(changes),
	);

	// The person writes a description for their own edit.
	await (await page.$("aside ol > li:first-child button[aria-haspopup]")).click();
	await clickMenuItem(/설명 편집/);
	await page.waitForSelector("aside li textarea");
	await page.keyboard.type("파나소닉 IR 자료 기준으로 정정");
	await page.keyboard.press("Tab");
	await page.keyboard.press("Tab");
	await page.keyboard.press("Enter");
	check(
		"the edited description shows on the entry",
		await has("aside ol > li:first-child", "파나소닉 IR 자료 기준으로 정정"),
	);
	const listed = await page.$$eval("aside ol > li", (items) =>
		items.some((li) => li.textContent.includes("설명을 수정")),
	);
	check("the description edit is not a timeline entry of its own", !listed);

	// The row with a body.
	await page.click('button[aria-label="\\"LG에너지솔루션\\" 열기"]');
	check(
		"the row detail renders the body",
		(await has("aside", "LG에너지솔루션 요약")) && (await has("aside td", "폴란드")),
	);
	const unsafe = await page.evaluate(() => ({
		scripts: document.querySelectorAll("aside script").length,
		images: document.querySelectorAll("aside img").length,
		rel: document.querySelector('aside a[href="https://example.com/report"]')?.rel ?? "",
	}));
	check(
		"the body renders no script and no image, and its link carries noreferrer",
		unsafe.scripts === 0 && unsafe.images === 0 && unsafe.rel.includes("noreferrer"),
		JSON.stringify(unsafe),
	);
	await page.click('aside button[aria-label="타임라인으로 돌아가기"]');

	// Restore the revision that the first agent write produced. The timeline loads again after
	// the row detail closes, so wait for the entry.
	check(
		"the timeline is back after the row detail closes",
		await has("aside ol > li", "1차 조사 결과 입력"),
	);
	const target = await page.evaluateHandle(() =>
		[...document.querySelectorAll("aside ol > li")].find((li) =>
			li.textContent.includes("1차 조사 결과 입력"),
		),
	);
	await (await target.$("button[aria-haspopup]")).click();
	await clickMenuItem(/복원/);
	check(
		"the restore dialog says that history is kept",
		await has("[role=alertdialog]", "기록은 그대로"),
	);
	for (const button of await page.$$("[role=alertdialog] button")) {
		if (/^복원$/.test(await button.evaluate((el) => el.textContent))) {
			await button.click();
			break;
		}
	}
	check(
		"after the restore the table is back at that revision",
		(await gone(".rdg-row", "삼성SDI")) &&
			(await has(".rdg-row", "76.2")) &&
			(await has(".rdg-row", "9.1")),
	);
	check(
		"the restore is the newest timeline entry",
		await has("aside ol > li:first-child", "버전으로 복원했습니다"),
	);
	check(
		"the earlier entries are still listed",
		await has("aside li", "삼성SDI 추가 및 CATL 매출 정정"),
	);

	// Export.
	// A Radix menu opens on a pointer event, so this must be a real click.
	const exportButton = await page.evaluateHandle(() =>
		[...document.querySelectorAll("header button")].find((b) => b.textContent.includes("내보내기")),
	);
	await exportButton.click();
	await sleep(300);
	const hrefs = await page.$$eval("[role=menu] a", (links) =>
		links.map((link) => link.getAttribute("href")),
	);
	const statuses = await Promise.all(
		hrefs.map((href) => fetch(`${base}${href}`).then((r) => r.status)),
	);
	check(
		"the export menu offers XLSX, CSV, HTML, and the HTML zip, and all download",
		["/export.xlsx", "/export.csv", "/export.html?lang=ko", "/export-html.zip?lang=ko"].every(
			(end) => hrefs.some((h) => h.endsWith(end)),
		) && statuses.every((s) => s === 200),
		`${hrefs.join(" ")} ${statuses.join(",")}`,
	);
	const htmlHref = hrefs.find((h) => h.includes("/export.html"));
	const exported = await fetch(`${base}${htmlHref}`).then((r) => r.text());
	check(
		"the HTML export holds the table and the row body, in the page language",
		exported.includes("LG에너지솔루션 요약") &&
			exported.includes("<th>회사</th>") &&
			exported.includes("3 행"),
	);
	await page.keyboard.press("Escape");

	// The row page: one row in the middle of the workbook, on the same live store.
	const clickText = async (selector, text) => {
		const handle = await page.evaluateHandle(
			(s, t) => [...document.querySelectorAll(s)].find((el) => el.textContent.trim() === t),
			selector,
			text,
		);
		if (handle.asElement() === null) throw new Error(`No ${selector} with the text ${text}`);
		await handle.asElement().click();
	};
	// The field `selector` of the editor block whose legend is `legend`.
	const fillBlock = async (legend, selector, text) => {
		const handle = await page.evaluateHandle(
			(l, s) =>
				[...document.querySelectorAll("main fieldset")]
					.find((f) => f.querySelector(":scope > legend")?.textContent === l)
					?.querySelector(s),
			legend,
			selector,
		);
		if (handle.asElement() === null) throw new Error(`No block ${legend} with ${selector}`);
		await handle.asElement().click();
		await page.keyboard.down("Control");
		await page.keyboard.press("a");
		await page.keyboard.up("Control");
		await page.keyboard.type(text);
	};
	await page.click('button[aria-label="\\"LG에너지솔루션\\" 열기"]');
	const pageLink = await page.waitForSelector('aside a[aria-label="페이지로 열기"]');
	const rowHref = await pageLink.evaluate((a) => a.getAttribute("href"));
	await pageLink.click();
	const onRowPage = await page
		.waitForFunction((href) => location.pathname === href, { timeout: 6000 }, rowHref)
		.then(
			() => true,
			() => false,
		);
	check(
		"the panel link opens the row page with its fields and body, beside the sidebar and header",
		/^\/w\/[^/]+\/r\/s\d+\/r\d+$/.test(rowHref) &&
			onRowPage &&
			(await has("main h1", "LG에너지솔루션")) &&
			(await has("main td", "폴란드")) &&
			(await has("nav a[aria-current=page]", "전기차 배터리 시장 조사")) &&
			(await has("header", "전기차 배터리 시장 조사")),
		rowHref,
	);
	const columnWidth = await page.$eval("main article", (el) => el.getBoundingClientRect().width);
	check("the row page is a reading column", columnWidth <= 860, String(columnWidth));
	const [, rowSheetId, rowId] = /\/r\/([^/]+)\/([^/]+)$/.exec(rowHref) ?? [];
	await call("write_body", {
		workbook: id,
		sheet: "제조사",
		row_id: rowId,
		body: {
			...BODY,
			elements: {
				...BODY.elements,
				heading: { type: "Heading", props: { text: "에이전트가 고친 요약", level: 2 } },
			},
		},
		reason: "요약 제목 수정",
	});
	check(
		"an agent's change to the body appears on the row page without a reload",
		await has("main h4", "에이전트가 고친 요약"),
	);

	await clickText("main button", "본문 편집");
	await fillBlock("제목", "input", "사람이 고친 요약");
	await page.click('main button[aria-label="제목 뒤에 블록 추가"]');
	await clickMenuItem(/^문단$/);
	await fillBlock("문단", "textarea", "새로 쓴 문단");
	await page.click('main button[aria-label="강조 상자 삭제"]');
	await clickText("main button", "저장");
	check(
		"a heading edited in the body editor is saved and rendered",
		await has("main h4", "사람이 고친 요약"),
	);
	check(
		"a block added in the editor is rendered, and a removed one is gone",
		(await has("main p", "새로 쓴 문단")) && (await gone("main", "잠정치입니다.")),
	);

	await clickText("main button", "본문 편집");
	await fillBlock("제목", "input", "JSON에서 볼 제목");
	await clickText("main button", "JSON");
	const raw = await page
		.waitForSelector('main textarea[aria-label="본문 JSON"]')
		.then((textarea) => textarea.evaluate((el) => el.value));
	check(
		"the JSON mode shows the draft with the text edited in the editor",
		JSON.parse(raw).elements.heading.props.text === "JSON에서 볼 제목",
	);
	await clickText("main button", "편집기");
	await page.click('main button[aria-label="묶음 안에 블록 추가"]');
	await clickMenuItem(/^링크$/);
	await fillBlock("링크", "label:nth-of-type(2) input", "javascript:alert(1)");
	await clickText("main button", "저장");
	check(
		"saving a link whose address is not allowed shows the validation message",
		await has("main [role=alert]", "href"),
	);
	await call("write_body", {
		workbook: id,
		sheet: "제조사",
		row_id: rowId,
		body: BODY,
		reason: "원래 본문으로 되돌림",
	});
	check(
		"a change to the body while a draft is open is announced, and the draft stays",
		(await has("main [role=status]", "편집하는 동안")) &&
			(await page.$$eval("main fieldset legend", (legends) =>
				legends.some((legend) => legend.textContent === "링크"),
			)),
	);
	await clickText("main button", "취소");
	check(
		"cancel discards the draft and shows the stored body",
		(await has("main h4", "LG에너지솔루션 요약")) && (await gone("main", "JSON에서 볼 제목")),
	);

	// The raw mode: JSON that is not a body cannot go to the editor, and valid JSON can be saved.
	const typeJson = async (text) => {
		await page.click('main textarea[aria-label="본문 JSON"]');
		await page.keyboard.down("Control");
		await page.keyboard.press("a");
		await page.keyboard.up("Control");
		await page.keyboard.press("Backspace");
		await page.keyboard.type(text);
	};
	await clickText("main button", "본문 편집");
	await clickText("main button", "JSON");
	await page.waitForSelector('main textarea[aria-label="본문 JSON"]');
	await typeJson('{"root":"a","elements":{"a":{"type":"Stack","props":{},"children":["a"]}}}');
	await clickText("main button", "편집기");
	check(
		"JSON whose elements form a cycle stays in the raw mode with a message",
		(await page.waitForSelector("main [role=alert]", { timeout: 3000 }).then(
			() => true,
			() => false,
		)) && (await page.$('main textarea[aria-label="본문 JSON"]')) !== null,
	);
	await typeJson("{ not json");
	await clickText("main button", "저장");
	check(
		"JSON that does not parse is not saved",
		(await has("main [role=alert]", "")) &&
			(await page.$('main textarea[aria-label="본문 JSON"]')) !== null,
	);
	await typeJson(
		'{"root":"t","elements":{"t":{"type":"Text","props":{"text":"raw 방식으로 저장한 문단"}}}}',
	);
	await clickText("main button", "저장");
	check(
		"a body saved from the raw mode is rendered",
		await has("main p", "raw 방식으로 저장한 문단"),
	);
	await call("write_body", {
		workbook: id,
		sheet: "제조사",
		row_id: rowId,
		body: BODY,
		reason: "본문을 원래대로 복구",
	});
	check(
		"the page shows the body that the agent wrote back",
		await has("main h4", "LG에너지솔루션 요약"),
	);

	await page.goto(`${base}/w/${encodeURIComponent(id)}/r/${rowSheetId}/r3`);
	check("a row page opened by its address shows the row", await has("main h1", "파나소닉"));
	await call("delete_rows", {
		workbook: id,
		sheet: "제조사",
		row_ids: ["r3"],
		reason: "파나소닉 삭제",
	});
	check(
		"a row deleted while its page is open shows a message and the link back",
		(await has("main p", "이 행은 더 이상 존재하지 않습니다.")) &&
			(await has("main a", "표로 돌아가기")),
	);
	await clickText("main a", "표로 돌아가기");
	check(
		"the link back shows the table again",
		(await has(".rdg-row", "LG에너지솔루션")) && (await gone(".rdg-row", "파나소닉")),
	);

	// Folders:an agent creates a workbook in a folder, and the sidebar shows it without a reload.
	await call("create_workbook", {
		title: "폴더 안의 조사",
		folder: "연구/배터리",
		reason: "폴더에 workbook 생성",
	});
	check("the sidebar shows a folder that an agent created", await has("nav", "연구"));
	for (const name of ["연구", "배터리"]) {
		const toggle = await page.evaluateHandle(
			(text) =>
				[...document.querySelectorAll("nav button[aria-expanded=false]")].find(
					(button) => button.textContent.trim() === text,
				),
			name,
		);
		if (toggle.asElement() !== null) await toggle.asElement().click();
		await sleep(200);
	}
	check("the workbook inside the folders is listed", await has("nav a", "폴더 안의 조사"));
	const current = await page.$eval("nav a[aria-current=page]", (link) => link.textContent.trim());
	check("the sidebar marks the open workbook", current === "전기차 배터리 시장 조사", current);
	const inFolder = await page.evaluateHandle(() =>
		[...document.querySelectorAll("nav a")].find((a) => a.textContent.includes("폴더 안의 조사")),
	);
	await inFolder.asElement().click();
	check(
		"a click in the sidebar opens the other workbook",
		(await has("header", "폴더 안의 조사")) &&
			(await has("nav a[aria-current=page]", "폴더 안의 조사")),
	);
	const library = await fetch(`${base}/api/workbooks`).then((r) => r.json());
	check(
		"the listing has the folders and the folder of each workbook",
		library.folders.includes("연구/배터리") &&
			library.workbooks.some((w) => w.title === "폴더 안의 조사" && w.folder === "연구/배터리"),
	);

	// The person manages folders in the page: create, a refused name, a workbook inside, move,
	// rename, and delete.
	const dialogInput = () => page.waitForSelector("[role=dialog] input");
	const folderMenu = async (name, item) => {
		await page.click(`nav button[aria-label="\\"${name}\\" 폴더 옵션"]`);
		await clickMenuItem(item);
	};
	const libraryNow = () => fetch(`${base}/api/workbooks`).then((r) => r.json());
	await page.click('nav button[aria-label="새 폴더"]');
	await (await dialogInput()).type("a/b");
	check(
		"a folder name with a slash is refused in Korean before it is sent",
		await has("[role=dialog]", "문자를 쓸 수 없습니다"),
	);
	await page.keyboard.down("Control");
	await page.keyboard.press("a");
	await page.keyboard.up("Control");
	await page.keyboard.type("자료");
	await page.keyboard.press("Enter");
	check("a folder that the person creates appears in the sidebar", await has("nav", "자료"));

	await folderMenu("자료", /이 폴더에 새 워크북/);
	check(
		"a workbook created from the folder menu opens",
		await has("nav a[aria-current=page]", "제목 없는 워크북"),
	);
	const made = (await libraryNow()).workbooks.find((w) => w.folder === "자료");
	check("the new workbook is in that folder", made !== undefined, JSON.stringify(made?.folder));

	const ownMenu = await page.evaluateHandle(() =>
		document
			.querySelector("nav a[aria-current=page]")
			.closest("li")
			.querySelector("button[aria-haspopup]"),
	);
	await ownMenu.asElement().click();
	await clickMenuItem(/다른 폴더로 이동/);
	await page.waitForSelector("[role=dialog]");
	await clickText("[role=dialog] button", "연구");
	await sleep(500);
	check(
		"the move dialog moves the workbook, and its page stays open",
		(await libraryNow()).workbooks.find((w) => w.id === made?.id)?.folder === "연구" &&
			(await has("nav a[aria-current=page]", "제목 없는 워크북")),
	);

	await folderMenu("자료", /이름 바꾸기/);
	const renameInput = await dialogInput();
	await renameInput.click({ count: 3 });
	await page.keyboard.type("보관");
	await page.keyboard.press("Enter");
	check(
		"a renamed folder shows its new name",
		(await has("nav", "보관")) && (await gone("nav", "자료")),
	);
	await folderMenu("보관", /폴더 삭제/);
	check(
		"an empty folder is deleted from the sidebar and from the server",
		(await gone("nav", "보관")) && !(await libraryNow()).folders.includes("보관"),
	);

	// The person drags a workbook in the sidebar: into a folder, back to the top level, and onto the
	// folder that already holds it.
	const moves = [];
	page.on("request", (request) => {
		if (request.url().endsWith("/move")) moves.push(request.url());
	});
	const TITLE = "전기차 배터리 시장 조사";
	// A mouse drag of puppeteer fires no drag event in headless Firefox, so the page dispatches the
	// events that a drag fires, with one DataTransfer, as the browser would. With `hold` the workbook
	// stays over the point for a second and is not dropped. Returns whether the folder row under the
	// point was marked and is open.
	const dragTo = async (point, hold = false) => {
		const seen = await page.evaluate(
			async (t, x, y, h) => {
				const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
				const link = [...document.querySelectorAll("nav a")].find(
					(a) => a.textContent.trim() === t,
				);
				const dataTransfer = new DataTransfer();
				const fire = (target, type) =>
					target.dispatchEvent(
						new DragEvent(type, {
							bubbles: true,
							cancelable: true,
							clientX: x,
							clientY: y,
							dataTransfer,
						}),
					);
				fire(link, "dragstart");
				await pause();
				const target = document.elementFromPoint(x, y);
				fire(target, "dragenter");
				fire(target, "dragover");
				await pause();
				const row = target.closest("li")?.querySelector("div");
				const marked = row !== undefined && getComputedStyle(row).boxShadow !== "none";
				for (let i = 0; h && i < 20; i += 1) {
					fire(target, "dragover");
					await pause();
				}
				if (!h) fire(target, "drop");
				fire(link, "dragend");
				return { marked, open: row?.querySelector("button[aria-expanded=true]") != null };
			},
			TITLE,
			point.x,
			point.y,
			hold,
		);
		await sleep(500);
		return seen;
	};
	const folderRow = (name) =>
		page.$$eval(
			"nav button[aria-expanded]",
			(buttons, n) => {
				const box = buttons.find((b) => b.textContent.trim() === n).getBoundingClientRect();
				return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
			},
			name,
		);
	const topLevel = () =>
		page.$eval("nav > div", (root) => {
			const box = root.getBoundingClientRect();
			return { x: box.x + box.width / 2, y: box.bottom - 10 };
		});
	const treeFolderOf = (title) =>
		page.evaluate((t) => {
			const link = [...document.querySelectorAll("nav a")].find((a) => a.textContent.trim() === t);
			const folder = link?.closest("li")?.parentElement?.closest("li");
			return folder?.querySelector("button[aria-expanded]")?.textContent.trim() ?? "";
		}, title);
	const folderOf = async () => (await libraryNow()).workbooks.find((w) => w.id === id)?.folder;

	await dragTo(await folderRow("연구"));
	check(
		"a workbook dragged onto a folder is listed in it, in the tree and on the server",
		(await folderOf()) === "연구" && (await treeFolderOf(TITLE)) === "연구",
		`${await folderOf()} ${await treeFolderOf(TITLE)}`,
	);
	await dragTo(await topLevel());
	check(
		"a workbook dragged to the top level is listed there",
		(await folderOf()) === "" && (await treeFolderOf(TITLE)) === "",
		`${await folderOf()} ${await treeFolderOf(TITLE)}`,
	);
	await clickText("nav button", "배터리");
	await sleep(200);
	const held = await dragTo(await folderRow("배터리"), true);
	check(
		"a closed folder that a workbook is held over is marked, then opens",
		held.marked && held.open,
		JSON.stringify(held),
	);
	const before = moves.length;
	await dragTo(await topLevel());
	check(
		"a drop on the folder that holds the workbook sends no move",
		before === 2 && moves.length === before && (await folderOf()) === "",
		`${before} then ${moves.length}`,
	);

	// Reorder: the person moves columns and sheets with the menu and by drag, on a workbook of
	// its own, so the checks above keep their column order.
	const reorderCreated = await call("create_workbook", {
		title: "순서 바꾸기",
		sheets: [
			{
				name: "가",
				columns: ["A", "B", "C"].map((name) => ({ name, type: "text" })),
			},
			{ name: "나" },
			{ name: "다" },
		],
		reason: "순서 바꾸기 확인용 workbook 생성",
	});
	const reorderId = /workbook (\S+)/.exec(reorderCreated)?.[1];
	await page.goto(`${base}/w/${encodeURIComponent(reorderId)}`);
	const COLUMN_HEADERS = ".rdg [role=columnheader]";
	const SHEET_TABS = 'nav[aria-label="시트"] > div';
	const inOrder = (selector, expected) =>
		page
			.waitForFunction(
				(s, e) =>
					[...document.querySelectorAll(s)]
						.map((el) => el.textContent.trim())
						.filter((text) => text !== "")
						.join(",") === e,
				{ timeout: 6000, polling: 100 },
				selector,
				expected,
			)
			.then(
				() => true,
				() => false,
			);
	// A mouse drag in headless Firefox fires dragstart but never drop, so the page gets the drag
	// events from a script. The pauses let React render the drop targets between the events.
	// `handle`, when given, is the part of the source's grid row that starts the drag.
	const dragOnto = async (selector, from, to, handle = "") => {
		for (const type of ["dragstart", "dragenter", "dragover", "drop", "dragend"]) {
			await page.evaluate(
				(s, f, t, event, h) => {
					const find = (text) =>
						[...document.querySelectorAll(s)].find((el) => el.textContent.trim() === text);
					window.e2eDrag ??= new DataTransfer();
					const source = h === "" ? find(f) : find(f).closest("[role=row]").querySelector(h);
					const target = ["dragstart", "dragend"].includes(event) ? source : find(t);
					target.dispatchEvent(
						new DragEvent(event, {
							bubbles: true,
							cancelable: true,
							dataTransfer: window.e2eDrag,
						}),
					);
					if (event === "dragend") window.e2eDrag = undefined;
				},
				selector,
				from,
				to,
				type,
				handle,
			);
			await sleep(50);
		}
	};
	check("the reorder workbook shows its columns in order", await inOrder(COLUMN_HEADERS, "A,B,C"));

	await page.click('button[aria-label="\\"B\\" 열 옵션"]');
	await clickMenuItem(/왼쪽으로 이동/);
	check(
		"moving a column left from its menu changes the header order and reaches the timeline",
		(await inOrder(COLUMN_HEADERS, "B,A,C")) &&
			(await has("aside ol > li:first-child", '"B" 열의 순서를 바꿨습니다')),
	);
	await page.click('button[aria-label="\\"B\\" 열 옵션"]');
	await sleep(300);
	const edge = await page.$$eval("[role=menuitem]", (items) =>
		items
			.filter((item) => item.textContent.includes("이동"))
			.map((item) => `${item.textContent}:${item.hasAttribute("data-disabled")}`),
	);
	check(
		"the first column cannot move further left",
		edge.join(",") === "왼쪽으로 이동:true,오른쪽으로 이동:false",
		edge.join(","),
	);
	await page.keyboard.press("Escape");

	await dragOnto(COLUMN_HEADERS, "A", "C");
	check(
		"a column dragged onto a column to its right lands after it",
		(await inOrder(COLUMN_HEADERS, "B,C,A")) &&
			(await has("aside ol > li:first-child", '"A" 열의 순서를 바꿨습니다')),
	);
	await dragOnto(COLUMN_HEADERS, "A", "B");
	check(
		"a column dragged onto the first column takes the first place",
		await inOrder(COLUMN_HEADERS, "A,B,C"),
	);

	check("the reorder workbook shows its sheets in order", await inOrder(SHEET_TABS, "가,나,다"));
	await clickText(`${SHEET_TABS} > button`, "나");
	await page.click('button[aria-label="\\"나\\" 시트 옵션"]');
	await clickMenuItem(/오른쪽으로 이동/);
	check(
		"moving a sheet right from its menu changes the tab order and reaches the timeline",
		(await inOrder(SHEET_TABS, "가,다,나")) &&
			(await has("aside ol > li:first-child", '"나" 시트의 순서를 바꿨습니다')),
	);
	await dragOnto(SHEET_TABS, "가", "나");
	check(
		"a sheet tab dragged onto a tab to its right lands after it and reaches the timeline",
		(await inOrder(SHEET_TABS, "다,나,가")) &&
			(await has("aside ol > li:first-child", '"가" 시트의 순서를 바꿨습니다')),
	);
	await dragOnto(SHEET_TABS, "가", "다");
	check(
		"a sheet tab dragged onto the first tab takes the first place",
		await inOrder(SHEET_TABS, "가,다,나"),
	);

	// Rows: the person moves rows with the row panel by keyboard, and with the grid handle.
	await call("write_rows", {
		workbook: reorderId,
		sheet: "가",
		reason: "행 순서 확인용 행 추가",
		rows: ["일", "이", "삼"].map((name) => ({ cells: { A: name } })),
	});
	await clickText(`${SHEET_TABS} > button`, "가");
	const columnDragData = await page.evaluate(() => {
		const header = [...document.querySelectorAll(".rdg [role=columnheader]")].find(
			(el) => el.textContent.trim() === "B",
		);
		const data = new DataTransfer();
		for (const type of ["dragstart", "dragend"])
			header.dispatchEvent(
				new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }),
			);
		return data.getData("text/plain");
	});
	check(
		"a column header drag carries data, as Firefox needs",
		columnDragData === "B",
		columnDragData,
	);

	const ROW_TITLES = '.rdg-row [aria-colindex="2"]';
	const ROW_HANDLE = "[draggable=true]";
	const MOVE_UP = 'aside button[aria-label="위로 이동"]';
	const MOVE_DOWN = 'aside button[aria-label="아래로 이동"]';
	const revOf = async (workbook) =>
		(await fetch(`${base}/api/workbooks/${encodeURIComponent(workbook)}`).then((r) => r.json()))
			.rev;
	check("the reorder sheet shows its rows in order", await inOrder(ROW_TITLES, "일,이,삼"));
	await page.focus('button[aria-label="\\"일\\" 열기"]');
	await page.keyboard.press("Enter");
	await page.waitForSelector(MOVE_DOWN);
	const rowEdge = [
		await page.$eval(MOVE_UP, (el) => el.disabled),
		await page.$eval(MOVE_DOWN, (el) => el.disabled),
	];
	check(
		"the first row cannot move further up",
		rowEdge.join(",") === "true,false",
		rowEdge.join(","),
	);
	await page.focus(MOVE_DOWN);
	await page.keyboard.press("Enter");
	check(
		"moving a row down by keyboard in the row panel changes the row order",
		await inOrder(ROW_TITLES, "이,일,삼"),
	);
	await page.focus(MOVE_UP);
	await page.keyboard.press("Enter");
	check(
		"moving a row up by keyboard in the row panel changes the row order",
		await inOrder(ROW_TITLES, "일,이,삼"),
	);
	await page.click('aside button[aria-label="타임라인으로 돌아가기"]');
	check(
		"a row move reaches the timeline",
		await has("aside ol > li:first-child", '"일" 행의 순서를 바꿨습니다'),
	);

	await dragOnto(ROW_TITLES, "일", "삼", ROW_HANDLE);
	check("a row dragged onto a row below it lands after it", await inOrder(ROW_TITLES, "이,삼,일"));
	await dragOnto(ROW_TITLES, "삼", "이", ROW_HANDLE);
	check("a row dragged onto a row above it lands before it", await inOrder(ROW_TITLES, "삼,이,일"));
	const revBefore = await revOf(reorderId);
	await dragOnto(ROW_TITLES, "이", "이", ROW_HANDLE);
	await sleep(300);
	const revAfter = await revOf(reorderId);
	check(
		"a row dropped on itself sends nothing",
		revAfter === revBefore,
		`${revBefore} → ${revAfter}`,
	);
	// The last cell of each CSV line of a `read_rows` result.
	const readOrder = async (args) =>
		(await call("read_rows", args))
			.split(/\r?\n/)
			.flatMap((line) => /^r\d+,[^,]*,(.+)$/.exec(line)?.[1] ?? [])
			.join(",");
	const agentOrder = await readOrder({ workbook: reorderId, sheet: "가", columns: ["A"] });
	check(
		"an agent reads the rows in the order the person gave them",
		agentOrder === "삼,이,일",
		agentOrder,
	);

	// A large sheet: the grid draws only the visible rows, so the target row is not drawn when
	// the drag starts. The grid keeps the row of its active cell, which the handle press makes.
	const bigCreated = await call("create_workbook", {
		title: "많은 행",
		sheets: [{ name: "목록", columns: [{ name: "이름", type: "text" }] }],
		reason: "많은 행에서 순서 바꾸기 확인용 workbook 생성",
	});
	const bigId = /workbook (\S+)/.exec(bigCreated)?.[1];
	await call("write_rows", {
		workbook: bigId,
		sheet: "목록",
		reason: "행 300개 추가",
		rows: Array.from({ length: 300 }, (_, n) => ({ cells: { 이름: `행 ${n + 1}` } })),
	});
	await page.goto(`${base}/w/${encodeURIComponent(bigId)}`);
	await has(ROW_TITLES, "행 1");
	// The handle is pressed first, as a mouse does: the grid keeps the row of its active cell drawn.
	const bigDrag = async (from, to, scrollTop) => {
		const handle = await page.evaluateHandle(
			(s, h, f) =>
				[...document.querySelectorAll(s)]
					.find((el) => el.textContent.trim() === f)
					.closest("[role=row]")
					.querySelector(h),
			ROW_TITLES,
			ROW_HANDLE,
			from,
		);
		const fire = (element, type) =>
			element.evaluate((el, event) => {
				window.e2eDrag ??= new DataTransfer();
				el.dispatchEvent(
					new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer: window.e2eDrag }),
				);
			}, type);
		await handle.asElement().click();
		await fire(handle, "dragstart");
		await sleep(50);
		await page.$eval(".rdg", (grid, top) => grid.scrollTo(0, top), scrollTop);
		if (to !== undefined && (await has(ROW_TITLES, to))) {
			const target = await page.evaluateHandle(
				(s, t) => [...document.querySelectorAll(s)].find((el) => el.textContent.trim() === t),
				ROW_TITLES,
				to,
			);
			for (const type of ["dragenter", "dragover", "drop"]) {
				await fire(target, type);
				await sleep(50);
			}
		}
		await fire(handle, "dragend");
		await page.evaluate(() => {
			window.e2eDrag = undefined;
		});
		await sleep(50);
	};
	await bigDrag("행 1", "행 300", 1e6);
	const bigTail = await readOrder({ workbook: bigId, sheet: "목록", offset: 298 });
	check(
		"in a sheet of 300 rows, the first row dragged onto the last lands last",
		bigTail === "행 300,행 1",
		bigTail,
	);
	await bigDrag("행 1", undefined, 0);
	await page.$eval(".rdg", (grid) => grid.scrollTo(0, 1e6));
	await has(ROW_TITLES, "행 1");
	const stillDragging = await page.$$eval(".rdg-row", (rows) =>
		rows.some((row) => row.className.includes("opacity-50")),
	);
	check("a row drag that ends after its row scrolled out of view leaves no mark", !stillDragging);

	await page.setViewport({ width: 1000, height: 800 });
	await sleep(400);
	const narrow = await page.evaluate(() => {
		const aside = document.querySelector("aside");
		return aside === null || aside.closest("[role=dialog]") !== null;
	});
	check("on a narrow window the panel is not a fixed column", narrow);
	check(
		"the browser reported no error or warning",
		consoleErrors.length === 0,
		consoleErrors.slice(0, 3).join(" | "),
	);
} finally {
	await browser.close();
	const state = await fetch(`${base}/api/workbooks/${encodeURIComponent(id)}`).then((r) =>
		r.json(),
	);
	await mcp.close();
	server.kill("SIGTERM");
	await sleep(300);
	const dir = join(dataDir, "workbooks", id);
	const csv = readFileSync(join(dir, "sheets", readdirSync(join(dir, "sheets"))[0]), "utf8");
	const lines = readFileSync(join(dir, "changes.jsonl"), "utf8").trim().split("\n").length;
	check(
		"the sheet CSV on disk holds the restored rows",
		csv.includes("CATL,중국,76.2") && !csv.includes("삼성SDI"),
	);
	check(
		"changes.jsonl has one line per revision",
		lines === state.rev,
		`${lines} lines, rev ${state.rev}`,
	);
	rmSync(dataDir, { recursive: true, force: true });
}

console.log(results.join("\n"));
const failed = results.filter((line) => line.startsWith("FAIL")).length;
console.log(`${results.length - failed} of ${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
