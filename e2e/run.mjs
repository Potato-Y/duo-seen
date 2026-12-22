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

// Puppeteer cannot emulate prefers-color-scheme in Firefox, so the system theme is a preference
// of the browser, light for the main run and dark for a second, short one.
const launch = (systemTheme) =>
	puppeteer.launch({
		browser: "firefox",
		executablePath: FIREFOX,
		headless: true,
		extraPrefsFirefox: {
			"intl.accept_languages": "ko-KR, ko",
			"ui.systemUsesDarkTheme": systemTheme === "dark" ? 1 : 0,
		},
	});
const newPage = async (browser) => {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (["error", "warn"].includes(message.type()))
			consoleErrors.push(`${message.type()}: ${message.text()}`);
	});
	page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));
	return page;
};
/**
 * The `data-theme` of the page and the lightness, from 0 to 1, of what a person sees: the page
 * background, and the background and the text of the grid cell that shows `cellText`. NaN where
 * there is no such cell.
 */
const themeView = async (page, cellText) => {
	const cellOf = (text) =>
		[...document.querySelectorAll(".rdg [role=gridcell]")].find((cell) =>
			cell.textContent.includes(text),
		);
	if (cellText !== undefined)
		await page.waitForFunction(cellOf, { timeout: 6000, polling: 100 }, cellText).catch(() => null);
	const cell = cellText === undefined ? null : await page.evaluateHandle(cellOf, cellText);
	return page.evaluate((cell) => {
		const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
		const pixel = (color) => {
			canvas.clearRect(0, 0, 1, 1);
			canvas.fillStyle = color;
			canvas.fillRect(0, 0, 1, 1);
			return canvas.getImageData(0, 0, 1, 1).data;
		};
		const lightness = (color) => {
			const [r, g, b] = pixel(color);
			return Math.round((0.2126 * r + 0.7152 * g + 0.0722 * b) / 2.55) / 100;
		};
		const background = (element) => {
			for (let at = element; at !== null; at = at.parentElement) {
				const color = getComputedStyle(at).backgroundColor;
				if (pixel(color)[3] > 0) return lightness(color);
			}
			return Number.NaN;
		};
		const shown = cell instanceof Element;
		return {
			theme: document.documentElement.getAttribute("data-theme"),
			page: background(document.body),
			cell: shown ? background(cell) : Number.NaN,
			text: shown ? lightness(getComputedStyle(cell).color) : Number.NaN,
		};
	}, cell);
};
const looksDark = (view) => view.page < 0.25 && view.cell < 0.25 && view.text > 0.6;
const looksLight = (view) => view.page > 0.9 && view.cell > 0.9 && view.text < 0.4;
const browser = await launch("light");
try {
	const page = await newPage(browser);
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

	check(
		"the project title heads the home page",
		(await page.$eval("main h1", (h1) => h1.textContent.trim())) === "duo-seen",
	);

	// Settings: the person picks a language. The browser prefers Korean throughout, and the page
	// is in Korean again at the end.
	/** The heading, the shown option of the language select, and the `lang` of the page. */
	const settingsView = () =>
		page.waitForSelector("main select", { timeout: 6000 }).then(() =>
			page.evaluate(() => ({
				heading: document.querySelector("main h1")?.textContent,
				shown: document.querySelector("main select")?.selectedOptions[0]?.textContent,
				lang: document.documentElement.lang,
			})),
		);
	// A page that does not reload fails the checks after it instead of stopping the run.
	const chooseLanguage = (value) =>
		Promise.all([
			page.waitForNavigation({ timeout: 6000 }).catch(() => null),
			page.select("main select", value),
		]);
	const MENU_TRASH = '[role=menu] a[href="/trash"]';
	const MENU_SETTINGS = '[role=menu] a[href="/settings"]';
	const openAppMenu = async (button) => {
		await (await page.waitForSelector(button, { timeout: 6000 })).click();
		await page.waitForSelector("[role=menu]", { timeout: 6000 });
		return page.$$eval("[role=menu] a", (links) => links.map((a) => a.textContent).join(","));
	};
	const HOME_MENU = 'main button[aria-label="메뉴"]';
	const SIDEBAR_MENU = "nav > div:last-child > button";
	const homeMenu = await openAppMenu(HOME_MENU);
	check(
		"the menu of the home page has the trash and the settings, and the page has no other link to them",
		homeMenu === "휴지통,설정" &&
			(await page.$('main a[href="/trash"], main a[href="/settings"]')) === null,
		homeMenu,
	);
	await page.click(MENU_SETTINGS);
	const koSettings = await settingsView();
	check(
		"the menu of the home page opens the settings page in Korean",
		new URL(page.url()).pathname === "/settings" &&
			koSettings.heading === "설정" &&
			koSettings.shown === "한국어",
		JSON.stringify(koSettings),
	);
	await chooseLanguage("en");
	const enSettings = await settingsView();
	check(
		"choosing English reloads the settings page in English",
		enSettings.lang === "en" && enSettings.heading === "Settings" && enSettings.shown === "English",
		JSON.stringify(enSettings),
	);
	await page.goto(`${base}/`);
	check(
		"the choice of English holds on a fresh load although the browser prefers Korean",
		(await page.evaluate(() => document.documentElement.lang)) === "en" &&
			(await page.waitForSelector('main button[aria-label="New workbook"]', { timeout: 6000 }).then(
				() => true,
				() => false,
			)),
	);
	// The default names follow the page language. Escape closes each draft and creates nothing.
	const draftValue = async (button, label) => {
		await page.click(`main button[aria-label="${button}"]`);
		const box = await page
			.waitForSelector(`main input[aria-label="${label}"]`, { timeout: 3000 })
			.catch(() => null);
		const value = await box?.evaluate((input) => input.value);
		await page.keyboard.press("Escape");
		return value;
	};
	const enDrafts = [
		await draftValue("New workbook", "Title of the new workbook"),
		await draftValue("New folder", "Name of the new folder"),
	].join(", ");
	check(
		"an English page offers English default names for a new workbook and a new folder",
		enDrafts === "Untitled workbook, New folder",
		enDrafts,
	);
	await page.goto(`${base}/w/${encodeURIComponent(id)}`);
	const sidebarMenu = await openAppMenu(SIDEBAR_MENU);
	const menuBoxes = await page.evaluate((button) => {
		const box = (selector) => document.querySelector(selector).getBoundingClientRect();
		return { menuBottom: box("[role=menu]").bottom, buttonTop: box(button).top };
	}, SIDEBAR_MENU);
	check(
		"the menu below the sidebar has the trash and the settings, and opens above its button",
		sidebarMenu === "Trash,Settings" && menuBoxes.menuBottom <= menuBoxes.buttonTop,
		JSON.stringify([sidebarMenu, menuBoxes]),
	);
	await page.click(MENU_SETTINGS);
	await page.waitForSelector("main select", { timeout: 6000 });
	await chooseLanguage("ko");
	const backToKo = await settingsView();
	check(
		"choosing 한국어 brings the Korean page back",
		backToKo.lang === "ko" && backToKo.heading === "설정" && backToKo.shown === "한국어",
		JSON.stringify(backToKo),
	);

	// The theme. Without a stored choice the page follows the system. A choice on the settings page
	// applies at once, and `theme.js` applies it on a load.
	const themeUrl = `${base}/w/${encodeURIComponent(id)}`;
	const themeSelect = "main select:has(option[value=dark])";
	const chooseTheme = async (target, value) => {
		await target.goto(`${base}/settings`);
		await target.waitForSelector(themeSelect, { timeout: 6000 });
		await target.select(themeSelect, value);
		return themeView(target);
	};
	await page.goto(themeUrl);
	const systemLight = await themeView(page, "CATL");
	check(
		"with a light system and no choice, the page and the grid are light",
		systemLight.theme === null && looksLight(systemLight),
		JSON.stringify(systemLight),
	);
	const darkBrowser = await launch("dark");
	try {
		const darkPage = await newPage(darkBrowser);
		await darkPage.goto(themeUrl);
		const systemDark = await themeView(darkPage, "CATL");
		check(
			"with a dark system and no choice, the page and the grid are dark",
			systemDark.theme === null && looksDark(systemDark),
			JSON.stringify(systemDark),
		);
		const lightChosen = await chooseTheme(darkPage, "light");
		await darkPage.goto(themeUrl);
		const lightLoaded = await themeView(darkPage, "CATL");
		check(
			"with a dark system, choosing 라이트 lightens the page at once and on a fresh load",
			lightChosen.page > 0.9 && lightLoaded.theme === "light" && looksLight(lightLoaded),
			JSON.stringify({ lightChosen, lightLoaded }),
		);
	} finally {
		await darkBrowser.close();
	}
	const palette = await page.evaluate(() => {
		const tailwind = new Set();
		const own = new Set();
		const colors = (rule, into) => {
			for (const name of rule.style) if (name.startsWith("--color-")) into.add(name);
		};
		const walk = (rules, layer) => {
			for (const rule of rules) {
				if (rule instanceof CSSLayerBlockRule) walk(rule.cssRules, rule.name);
				else if (rule instanceof CSSStyleRule && layer === "theme") colors(rule, tailwind);
				else if (rule instanceof CSSStyleRule && layer === null && rule.selectorText === ":root")
					colors(rule, own);
			}
		};
		for (const sheet of document.styleSheets) walk(sheet.cssRules, null);
		return { tailwind: tailwind.size, missing: [...tailwind].filter((name) => !own.has(name)) };
	});
	check(
		"every color in Tailwind's theme layer has a dark value in the app's :root rule",
		palette.tailwind > 0 && palette.missing.length === 0,
		JSON.stringify(palette),
	);
	const darkChosen = await chooseTheme(page, "dark");
	check(
		"choosing 다크 darkens the settings page at once",
		darkChosen.theme === "dark" && darkChosen.page < 0.25,
		JSON.stringify(darkChosen),
	);
	await page.goto(themeUrl);
	const darkLoaded = await themeView(page, "CATL");
	check(
		"the choice of 다크 holds on a fresh load, on the page and in the grid",
		darkLoaded.theme === "dark" && looksDark(darkLoaded),
		JSON.stringify(darkLoaded),
	);
	await page.goto(`${base}/settings`);
	const shownTheme = await page
		.waitForSelector(themeSelect, { timeout: 6000 })
		.then((select) => select.evaluate((element) => element.selectedOptions[0]?.textContent));
	check("the settings page shows the stored theme", shownTheme === "다크", String(shownTheme));
	const lightChosen = await chooseTheme(page, "light");
	await page.goto(themeUrl);
	const lightLoaded = await themeView(page, "CATL");
	check(
		"choosing 라이트 gives the light page, at once and on a fresh load",
		lightChosen.theme === "light" && lightChosen.page > 0.9 && looksLight(lightLoaded),
		JSON.stringify({ lightChosen, lightLoaded }),
	);
	const autoChosen = await chooseTheme(page, "auto");
	await page.goto(themeUrl);
	const autoLoaded = await themeView(page, "CATL");
	check(
		"choosing 자동 removes data-theme, and the page follows the light system again",
		autoChosen.theme === null && autoLoaded.theme === null && looksLight(autoLoaded),
		JSON.stringify({ autoChosen, autoLoaded }),
	);
	await page.goto(`${base}/`);
	// The tree's create button shows a draft row. Nothing is created before the person saves it.
	const creates = [];
	page.on("request", (request) => {
		if (request.method() === "POST" && /\/api\/(workbooks|folders)$/.test(request.url()))
			creates.push(request.url());
	});
	/** The name box with the accessible name `label` under `scope`, or null when none shows. */
	const nameBox = (scope, label) =>
		page
			.waitForSelector(`${scope} input[aria-label="${label.replaceAll('"', '\\"')}"]`, {
				timeout: 3000,
			})
			.catch(() => null);
	await page.click('main button[aria-label="새 워크북"]');
	const draft = await nameBox("main", "새 워크북의 제목");
	const draftState = await draft?.evaluate((input) => ({
		value: input.value,
		focused: document.activeElement === input,
		selected: input.selectionStart === 0 && input.selectionEnd === input.value.length,
	}));
	check(
		"a new workbook starts as a draft row with the default title, focused and selected",
		draftState?.value === "제목 없는 워크북" && draftState.focused && draftState.selected,
		JSON.stringify(draftState),
	);
	await page.keyboard.press("Escape");
	await sleep(300);
	check(
		"Escape closes the draft and creates nothing",
		(await page.$('main input[aria-label="새 워크북의 제목"]')) === null &&
			creates.length === 0 &&
			(await fetch(`${base}/api/workbooks`).then((r) => r.json())).workbooks.length === 1,
		`${creates.length} requests`,
	);
	await page.click('main button[aria-label="새 워크북"]');
	await nameBox("main", "새 워크북의 제목");
	await page.keyboard.type("홈에서 만든 워크북");
	// The Enter that ends a syllable of a Korean input method arrives as a composing key. Headless
	// Firefox has no input method, so the page sends the two forms that browsers use.
	await page.$eval('main input[aria-label="새 워크북의 제목"]', (input) => {
		input.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
		);
		input.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true }),
		);
	});
	await sleep(300);
	check(
		"an Enter that ends a composed syllable does not save the draft",
		creates.length === 0 && (await page.$('main input[aria-label="새 워크북의 제목"]')) !== null,
		`${creates.length} requests`,
	);
	await page.keyboard.press("Enter");
	const opened = await page
		.waitForFunction(() => location.pathname.startsWith("/w/"), { timeout: 6000 })
		.then(
			() => true,
			() => false,
		);
	const homeMadeId = decodeURIComponent(new URL(page.url()).pathname.split("/")[2] ?? "");
	const homeMade = await fetch(`${base}/api/workbooks/${encodeURIComponent(homeMadeId)}`).then(
		(r) => r.json(),
	);
	check(
		"a workbook made in the draft row has the typed title at revision 1, and its page opens",
		opened &&
			homeMade.rev === 1 &&
			homeMade.title === "홈에서 만든 워크북" &&
			(await has("header", "홈에서 만든 워크북")),
		`${homeMade.rev} ${homeMade.title}`,
	);
	const homeSheets = JSON.stringify(
		homeMade.sheets?.map((sheet) => [sheet.name, ...sheet.columns.map((column) => column.name)]),
	);
	check(
		"a workbook made on a Korean page has its first sheet and column named in Korean",
		homeSheets === '[["시트 1","이름"]]',
		homeSheets,
	);
	await page.goto(`${base}/`);
	check(
		"the list shows both workbooks",
		(await has("main a", "홈에서 만든 워크북")) && (await has("main a", "전기차 배터리 시장 조사")),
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

	// The person types new options into a multi-select cell with a Korean input method.
	const tags = await page.evaluateHandle(() =>
		[...document.querySelectorAll(".rdg-row")]
			.find((row) => row.textContent.includes("파나소닉"))
			.querySelector('[role="gridcell"][aria-colindex="6"]'),
	);
	await tags.click({ count: 2 });
	const OPTION_BOX = 'input[aria-label="옵션을 검색하거나 새로 만드세요"]';
	await page.waitForSelector(OPTION_BOX, { timeout: 6000 });
	await page.keyboard.type("아무말");
	// The Enter that ends the last syllable arrives as a composing key, in one of two forms.
	await page.$eval(OPTION_BOX, (input) => {
		input.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
		);
		input.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true }),
		);
	});
	await sleep(200);
	check(
		"an Enter that ends a composed syllable does not create an option",
		(await page.$eval(OPTION_BOX, (input) => input.value).catch(() => null)) === "아무말",
	);
	await page.keyboard.press("Enter");
	await sleep(200);
	check(
		"Enter on a new option adds it and keeps the box open and empty for the next one",
		await page
			.$eval(OPTION_BOX, (input) => input.value === "" && input === document.activeElement)
			.catch(() => false),
	);
	check(
		"the list shows the new option as selected before the cell is written",
		await page.evaluate(() =>
			[...document.querySelectorAll("button[aria-pressed=true]")].some(
				(button) => button.textContent.trim() === "아무말",
			),
		),
	);
	await page.keyboard.type("테스트");
	await page.keyboard.press("Enter");
	await sleep(200);
	await page.keyboard.press("Enter");
	await sleep(500);
	const tagged = (await call("read_rows", { workbook: id, sheet: "제조사" }))
		.split("\n")
		.find((line) => line.includes("파나소닉"));
	check(
		"two typed options are both created and both selected, and nothing else",
		tagged?.includes("아무말") &&
			tagged.includes("테스트") &&
			!/,말|말,/.test(tagged.replace("아무말", "")),
		tagged,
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

	// The person names folders and workbooks in a text box in the tree: create, a refused name, a
	// workbook inside, move, rename, and delete.
	const folderMenu = async (name, item) => {
		await page.click(`nav button[aria-label="\\"${name}\\" 폴더 옵션"]`);
		await clickMenuItem(item);
	};
	const libraryNow = () => fetch(`${base}/api/workbooks`).then((r) => r.json());
	const newFolderBox = async () => {
		await page.click('nav button[aria-label="새 폴더"]');
		return nameBox("nav", "새 폴더의 이름");
	};
	const firstDefault = await (await newFolderBox())?.evaluate((input) => input.value);
	await page.keyboard.press("Enter");
	await sleep(300);
	const secondDefault = await (await newFolderBox())?.evaluate((input) => input.value);
	await page.keyboard.press("Enter");
	await sleep(300);
	const defaults = (await libraryNow()).folders.filter((path) => path.startsWith("새 폴더"));
	check(
		"a new folder takes the Korean default name, and the next one the next free name",
		firstDefault === "새 폴더" &&
			secondDefault === "새 폴더 2" &&
			defaults.join(",") === "새 폴더,새 폴더 2" &&
			(await has("nav button[aria-expanded]", "새 폴더 2")),
		`${firstDefault} ${secondDefault} ${defaults.join(",")}`,
	);
	// The rows below a deleted folder move up once the delete lands. A click aimed before that
	// opens the menu of the row that took the place, so the next delete waits for the first.
	await folderMenu("새 폴더", /폴더 삭제/);
	await page.waitForFunction(
		() =>
			![...document.querySelectorAll("nav button[aria-expanded]")].some(
				(button) => button.textContent.trim() === "새 폴더",
			),
		{ timeout: 6000, polling: 100 },
	);
	await folderMenu("새 폴더 2", /폴더 삭제/);

	const sentBefore = creates.length;
	await newFolderBox();
	await page.keyboard.type("a/b");
	const refused = await has("nav [role=alert]", "문자를 쓸 수 없습니다");
	await page.keyboard.press("Enter");
	await sleep(300);
	check(
		"a folder name with a slash is refused in Korean, Enter keeps the box, and nothing is sent",
		refused &&
			(await page.$('nav input[aria-label="새 폴더의 이름"]')) !== null &&
			creates.length === sentBefore,
		`${creates.length - sentBefore} requests`,
	);
	await page.keyboard.press("Tab");
	await sleep(300);
	check(
		"leaving a box with a refused name closes it and sends nothing",
		(await page.$('nav input[aria-label="새 폴더의 이름"]')) === null &&
			creates.length === sentBefore,
	);
	await newFolderBox();
	await page.keyboard.type("자료");
	await page.keyboard.press("Enter");
	check(
		"a folder with a typed name appears in the sidebar and on the server",
		(await has("nav button[aria-expanded]", "자료")) &&
			(await libraryNow()).folders.includes("자료"),
	);

	await folderMenu("자료", /이 폴더에 새 워크북/);
	check(
		"the folder menu shows a draft row inside the folder",
		(await page.evaluate(
			() =>
				document
					.querySelector('nav input[aria-label="새 워크북의 제목"]')
					?.closest("ul")
					?.closest("li")
					?.querySelector("button[aria-expanded]")
					?.textContent.trim() ?? "",
		)) === "자료",
	);
	await page.keyboard.press("Enter");
	check(
		"a workbook created from the folder menu opens",
		await has("nav a[aria-current=page]", "제목 없는 워크북"),
	);
	const made = (await libraryNow()).workbooks.find((w) => w.folder === "자료");
	check("the new workbook is in that folder", made !== undefined, JSON.stringify(made?.folder));

	const ownMenu = () =>
		page.evaluateHandle(() =>
			document
				.querySelector("nav a[aria-current=page]")
				.closest("li")
				.querySelector("button[aria-haspopup]"),
		);
	await (await ownMenu()).asElement().click();
	await clickMenuItem(/다른 폴더로 이동/);
	await page.waitForSelector("[role=dialog]");
	await clickText("[role=dialog] button", "연구");
	await sleep(500);
	check(
		"the move dialog moves the workbook, and its page stays open",
		(await libraryNow()).workbooks.find((w) => w.id === made?.id)?.folder === "연구" &&
			(await has("nav a[aria-current=page]", "제목 없는 워크북")),
	);

	await (await ownMenu()).asElement().click();
	await clickMenuItem(/이름 바꾸기/);
	const titleBox = await nameBox("nav", '"제목 없는 워크북" 워크북의 새 제목');
	await page.keyboard.type("사이드바에서 바꾼 제목");
	await page.keyboard.press("Enter");
	check(
		"a workbook renamed in the sidebar shows its title there, in the header, and in the timeline",
		titleBox !== null &&
			(await has("nav a[aria-current=page]", "사이드바에서 바꾼 제목")) &&
			(await has("header", "사이드바에서 바꾼 제목")) &&
			(await has("aside li", "사이드바에서 바꾼 제목")),
	);

	await folderMenu("자료", /이름 바꾸기/);
	const folderBox = await nameBox("nav", '"자료" 폴더의 새 이름');
	const folderBoxValue = await folderBox?.evaluate((input) => input.value);
	await page.keyboard.type("보관");
	await page.keyboard.press("Enter");
	check(
		"a folder renamed in the tree shows its new name, in the tree and on the server",
		folderBoxValue === "자료" &&
			(await has("nav button[aria-expanded]", "보관")) &&
			(await gone("nav button[aria-expanded]", "자료")) &&
			(await libraryNow()).folders.includes("보관"),
		folderBoxValue,
	);
	await folderMenu("보관", /폴더 삭제/);
	check(
		"an empty folder is deleted from the sidebar and from the server",
		(await gone("nav", "보관")) && !(await libraryNow()).folders.includes("보관"),
	);

	// The sidebar links home. The home page searches the library and renames a workbook in place.
	const workbookUrl = page.url();
	await page.click('nav a[href="/"]');
	check(
		"the duo-seen link of the sidebar opens the home page",
		(await page
			.waitForFunction(() => location.pathname === "/", { timeout: 6000 })
			.then(
				() => true,
				() => false,
			)) && (await has("main h1", "duo-seen")),
	);
	const search = await page.waitForSelector('main input[aria-label="워크북과 폴더 검색"]');
	await search.type("폴더 안");
	await sleep(300);
	const found = await page.evaluate(() => ({
		workbooks: [...document.querySelectorAll("main section li a")].map((a) => a.textContent.trim()),
		folders: [...document.querySelectorAll("main button[aria-expanded=true]")].map((b) =>
			b.textContent.trim(),
		),
		closed: document.querySelectorAll("main button[aria-expanded=false]:not([aria-haspopup])")
			.length,
	}));
	check(
		"a search shows the match and the open folders that hold it, and hides the rest",
		found.workbooks.join(",") === "폴더 안의 조사" &&
			found.folders.join(",") === "연구,배터리" &&
			found.closed === 0,
		JSON.stringify(found),
	);
	await search.click({ count: 3 });
	await page.keyboard.type("없는 이름");
	check(
		"a search without a match says so",
		await has("main", "일치하는 워크북이나 폴더가 없습니다"),
	);
	await page.click('main button[aria-label="새 폴더"]');
	const searchDraft = await nameBox("main", "새 폴더의 이름");
	check(
		"a create button empties the search, so the draft row shows",
		searchDraft !== null && (await search.evaluate((input) => input.value)) === "",
	);
	await page.keyboard.press("Escape");
	await page.click('main button[aria-label="\\"홈에서 만든 워크북\\" 워크북 옵션"]');
	await clickMenuItem(/이름 바꾸기/);
	await nameBox("main", '"홈에서 만든 워크북" 워크북의 새 제목');
	await page.keyboard.type("홈에서 바꾼 제목");
	await page.keyboard.press("Enter");
	const renamedHome = await has("main a", "홈에서 바꾼 제목");
	await page.goto(`${base}/w/${encodeURIComponent(homeMadeId)}`);
	check(
		"a workbook renamed on the home page shows its title there and in its timeline",
		renamedHome && (await has("aside li", "홈에서 바꾼 제목")),
	);
	await page.goto(workbookUrl);
	await page.waitForSelector("nav a[aria-current=page]");

	// The person drags a workbook in the sidebar: into a folder, back to the top level, and onto the
	// folder that already holds it.
	const moves = [];
	page.on("request", (request) => {
		if (request.url().endsWith("/move")) moves.push(request.url());
	});
	const TITLE = "전기차 배터리 시장 조사";
	// A mouse drag of puppeteer fires no drag event in headless Firefox, so the page dispatches the
	// events that a drag fires, with one DataTransfer, as the browser would. With `hold` the item
	// stays over the point for a second and is not dropped. `source` is the dragged row: the
	// workbook, or a folder by its name. Returns whether the folder row under the point was marked
	// and is open.
	const WORKBOOK_ROW = { selector: "nav a", text: TITLE };
	const folderSource = (name) => ({ selector: "nav button[aria-expanded]", text: name });
	const dragTo = async (point, hold = false, source = WORKBOOK_ROW) => {
		const seen = await page.evaluate(
			async (from, x, y, h) => {
				const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
				const link = [...document.querySelectorAll(from.selector)].find(
					(el) => el.textContent.trim() === from.text,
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
				const root = document.querySelector("nav > div > div");
				const rootRing = getComputedStyle(root, "::after").boxShadow;
				if (!h) fire(target, "drop");
				fire(link, "dragend");
				return {
					marked,
					open: row?.querySelector("button[aria-expanded=true]") != null,
					rootRing,
				};
			},
			source,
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
		page.$eval("nav > div > div", (root) => {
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
	const heldTop = await dragTo(await topLevel(), true);
	check(
		"while a workbook is held over the top level, the ring over the tree shows",
		heldTop.rootRing !== "none",
		heldTop.rootRing,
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

	// The person drags a folder: to the top level, into another folder, and to places that move
	// nothing. "배터리" is inside "연구" here, and it is there again at the end.
	const foldersNow = async () => (await libraryNow()).folders;
	/** The name of the folder whose row holds the folder `name` in the tree, "" at the top level. */
	const treeParentOf = (name) =>
		page.evaluate((n) => {
			const row = [...document.querySelectorAll("nav button[aria-expanded]")].find(
				(button) => button.textContent.trim() === n,
			);
			const parent = row?.closest("li")?.parentElement?.closest("li");
			return parent?.querySelector("button[aria-expanded]")?.textContent.trim() ?? "";
		}, name);
	await dragTo(await topLevel(), false, folderSource("배터리"));
	check(
		"a folder dragged to the top level is listed there, in the tree and on the server",
		(await foldersNow()).includes("배터리") &&
			!(await foldersNow()).includes("연구/배터리") &&
			(await treeParentOf("배터리")) === "",
		`${(await foldersNow()).join(" ")} | ${await treeParentOf("배터리")}`,
	);
	await dragTo(await folderRow("연구"), false, folderSource("배터리"));
	check(
		"a folder dragged onto a folder moves into it, in the tree and on the server",
		(await foldersNow()).includes("연구/배터리") && (await treeParentOf("배터리")) === "연구",
		`${(await foldersNow()).join(" ")} | ${await treeParentOf("배터리")}`,
	);
	const folderMoves = moves.length;
	const onItself = await dragTo(await folderRow("배터리"), false, folderSource("배터리"));
	const onParent = await dragTo(await folderRow("연구"), false, folderSource("배터리"));
	const intoChild = await dragTo(await folderRow("배터리"), false, folderSource("연구"));
	check(
		"a folder dropped on itself, on the folder that holds it, or into its own folder sends no move",
		folderMoves === 4 &&
			moves.length === folderMoves &&
			!onItself.marked &&
			!onParent.marked &&
			!intoChild.marked,
		`${folderMoves} then ${moves.length} ${JSON.stringify([onItself, onParent, intoChild])}`,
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
	const dragOnto = async (selector, from, to) => {
		for (const type of ["dragstart", "dragenter", "dragover", "drop", "dragend"]) {
			await page.evaluate(
				(s, f, t, event) => {
					const find = (text) =>
						[...document.querySelectorAll(s)].find((el) => el.textContent.trim() === text);
					window.e2eDrag ??= new DataTransfer();
					const target = ["dragstart", "dragend"].includes(event) ? find(f) : find(t);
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

	// Rows: a drag on the row numbers selects rows, and a drag on selected rows moves them. The
	// grid follows the pointer itself, with no drag events, so the mouse is real from here on.
	const rowHeader = async (title) => {
		const cell = await page.evaluateHandle(
			(s, t) =>
				[...document.querySelectorAll(s)]
					.find((el) => el.textContent.trim() === t)
					.closest("[role=row]")
					.querySelector("[role=gridcell]"),
			ROW_TITLES,
			title,
		);
		const box = await cell.asElement().boundingBox();
		// The row number is at the left of the cell.
		return { x: box.x + 10, y: box.y + box.height / 2 };
	};
	const dragRows = async (from, to) => {
		const a = await rowHeader(from);
		const b = await rowHeader(to);
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(a.x, a.y + 8, { steps: 3 });
		await page.mouse.move(b.x, b.y, { steps: 6 });
		await sleep(150);
		await page.mouse.up();
		await sleep(200);
	};
	const selectedRows = () =>
		page.$$eval(".rdg-row", (rows) =>
			rows
				.filter((row) => row.querySelector(".row-header-selected") !== null)
				.map((row) => row.querySelector('[aria-colindex="2"]').textContent.trim())
				.join(","),
		);
	const revStart = await revOf(reorderId);
	await dragRows("일", "이");
	check(
		"a drag on the row numbers selects those rows and moves nothing",
		(await selectedRows()) === "일,이" && (await revOf(reorderId)) === revStart,
		await selectedRows(),
	);
	await dragRows("일", "삼");
	check(
		"selected rows dragged onto a row below them land after it",
		await inOrder(ROW_TITLES, "삼,일,이"),
	);
	check("several rows move in one change", (await revOf(reorderId)) === revStart + 1);
	check("the moved rows stay selected", (await selectedRows()) === "일,이", await selectedRows());
	// The last cell of each CSV line of a `read_rows` result.
	const readOrder = async (args) =>
		(await call("read_rows", args))
			.split(/\r?\n/)
			.flatMap((line) => /^r\d+,[^,]*,(.+)$/.exec(line)?.[1] ?? [])
			.join(",");
	const agentOrder = await readOrder({ workbook: reorderId, sheet: "가", columns: ["A"] });
	check(
		"an agent reads the rows in the order the person gave them",
		agentOrder === "삼,일,이",
		agentOrder,
	);
	await dragRows("이", "삼");
	check(
		"selected rows dragged onto a row above them land before it",
		await inOrder(ROW_TITLES, "일,이,삼"),
	);
	const oneRow = await rowHeader("이");
	await page.mouse.click(oneRow.x, oneRow.y);
	await sleep(150);
	check(
		"a click on one of the selected rows selects that row alone",
		(await selectedRows()) === "이",
		await selectedRows(),
	);
	const revHeld = await revOf(reorderId);
	await dragRows("이", "이");
	await sleep(300);
	check("a selected row dropped on itself sends nothing", (await revOf(reorderId)) === revHeld);
	// The page loses a press when the person switches to another window before the button comes up.
	const pressed = await rowHeader("이");
	const elsewhere = await rowHeader("삼");
	await page.mouse.move(pressed.x, pressed.y);
	await page.mouse.down();
	await page.mouse.move(pressed.x, pressed.y + 8, { steps: 3 });
	await page.evaluate(() => window.dispatchEvent(new Event("blur")));
	await page.mouse.move(elsewhere.x, elsewhere.y, { steps: 4 });
	await page.mouse.up();
	await sleep(300);
	check("a press that the page lost moves no row", (await revOf(reorderId)) === revHeld);

	// Rows: the Delete key deletes the selected rows after a confirm. The row header has no button for it.
	await call("write_rows", {
		workbook: reorderId,
		sheet: "가",
		reason: "행 삭제 확인용 행 추가",
		rows: ["사", "오", "육"].map((name) => ({ cells: { A: name } })),
	});
	await inOrder(ROW_TITLES, "일,이,삼,사,오,육");
	const deleteButtons = await page.$$eval(
		'.rdg [role=gridcell] button[aria-label="행 삭제"]',
		(found) => found.length,
	);
	check("the row header has no delete button", deleteButtons === 0, String(deleteButtons));
	const confirmDialog = (title) => has("[role=alertdialog]", title);
	const revDelete = await revOf(reorderId);
	const single = await rowHeader("사");
	await page.mouse.click(single.x, single.y);
	await page.keyboard.press("Delete");
	const askedOne = await confirmDialog('"사" 행을 삭제할까요?');
	check("Delete on a selected row asks first", askedOne);
	if (askedOne) await clickText("[role=alertdialog] button", "삭제");
	check("the confirmed row is deleted", await inOrder(ROW_TITLES, "일,이,삼,오,육"));
	check(
		"the delete of one row is one change in the timeline",
		(await revOf(reorderId)) === revDelete + 1 &&
			(await has("aside ol > li:first-child", '"사" 행을 삭제했습니다')),
	);
	const focusInGrid = await page.evaluate(() =>
		document.querySelector(".rdg").contains(document.activeElement),
	);
	check("after a delete the focus stays in the grid", focusInGrid);
	const kept = await rowHeader("오");
	await page.mouse.click(kept.x, kept.y);
	await page.keyboard.press("Backspace");
	const askedBack = await confirmDialog('"오" 행을 삭제할까요?');
	check("Backspace on a selected row asks as well", askedBack);
	if (askedBack) await clickText("[role=alertdialog] button", "취소");
	await sleep(400);
	check(
		"a cancelled delete keeps the row",
		(await inOrder(ROW_TITLES, "일,이,삼,오,육")) && (await revOf(reorderId)) === revDelete + 1,
	);
	// From the row that is not selected: a drag that starts on a selected row moves it.
	await dragRows("육", "오");
	await page.keyboard.press("Delete");
	const askedTwo = await confirmDialog("행 2개를 삭제할까요?");
	check("Delete on several rows asks for all of them", askedTwo);
	if (askedTwo) await clickText("[role=alertdialog] button", "삭제");
	check("the confirmed rows are deleted", await inOrder(ROW_TITLES, "일,이,삼"));
	check(
		"the delete of several rows is one change in the timeline",
		(await revOf(reorderId)) === revDelete + 2 &&
			(await has("aside ol > li:first-child", "행 2개를 삭제했습니다")),
	);
	await clickText(ROW_TITLES, "삼");
	await page.keyboard.press("Delete");
	await sleep(400);
	const cellDialog = await page.$("[role=alertdialog]");
	await page.keyboard.press("Escape");
	check(
		"Delete on a selected cell deletes no row",
		cellDialog === null &&
			(await inOrder(ROW_TITLES, "일,이,삼")) &&
			(await revOf(reorderId)) === revDelete + 2,
	);

	// Sheet names: an agent's workbook starts with `Sheet 1`, a new sheet is named `시트 N` on a
	// Korean page, and the person names it in its tab. A double click on a tab renames the sheet in the same text box.
	const namesCreated = await call("create_workbook", {
		title: "시트 이름",
		reason: "시트 이름 확인용 workbook 생성",
	});
	const namesId = /workbook (\S+)/.exec(namesCreated)?.[1];
	await page.goto(`${base}/w/${encodeURIComponent(namesId)}`);
	const NAME_BOX = 'nav[aria-label="시트"] input[aria-label="시트 이름"]';
	const TIMELINE = "aside ol > li";
	const timelineHas = (count) =>
		page
			.waitForFunction((s, n) => document.querySelectorAll(s).length === n, {}, TIMELINE, count)
			.then(
				() => true,
				() => false,
			);
	const sheetNameBox = async () =>
		(await nameBox('nav[aria-label="시트"]', "시트 이름"))?.evaluate((input) => ({
			value: input.value,
			focused: document.activeElement === input,
			selected: input.selectionStart === 0 && input.selectionEnd === input.value.length,
		})) ?? null;
	const renameTab = async (name) => {
		const handle = await page.evaluateHandle(
			(s, t) => [...document.querySelectorAll(s)].find((el) => el.textContent.trim() === t),
			`${SHEET_TABS} > button`,
			name,
		);
		await handle.asElement().click({ count: 2 });
		return sheetNameBox();
	};
	check("the names workbook shows its first sheet", await inOrder(SHEET_TABS, "Sheet 1"));
	const namesRev = await revOf(namesId);
	const namesEntries = await page.$$eval(TIMELINE, (items) => items.length);
	await page.click('nav[aria-label="시트"] button[aria-label="시트 추가"]');
	const added = await sheetNameBox();
	check(
		"a new sheet on a Korean page is named 시트 2 and its tab holds the name, focused and selected",
		JSON.stringify(added) === JSON.stringify({ value: "시트 2", focused: true, selected: true }),
		JSON.stringify(added),
	);
	check(
		"the first column of a new sheet on a Korean page is named 이름",
		await has(".rdg [role=columnheader]", "이름"),
	);
	await page.keyboard.type("조사 대상");
	await page.keyboard.press("Enter");
	check(
		"a name typed in the new tab renames the sheet, and the whole flow is two changes",
		(await inOrder(SHEET_TABS, "Sheet 1,조사 대상")) &&
			(await page.$(NAME_BOX)) === null &&
			(await revOf(namesId)) === namesRev + 2 &&
			(await timelineHas(namesEntries + 2)) &&
			(await has(`${TIMELINE}:first-child`, '시트 이름 변경: "시트 2" → "조사 대상"')),
		`rev ${(await revOf(namesId)) - namesRev}`,
	);

	await page.click('nav[aria-label="시트"] button[aria-label="시트 추가"]');
	const escaped = await sheetNameBox();
	await page.keyboard.press("Escape");
	check(
		"Escape in the tab of a new sheet keeps 시트 3 and writes only the add",
		escaped?.value === "시트 3" &&
			(await inOrder(SHEET_TABS, "Sheet 1,조사 대상,시트 3")) &&
			(await page.$(NAME_BOX)) === null &&
			(await revOf(namesId)) === namesRev + 3,
		JSON.stringify(escaped),
	);

	const doubled = await renameTab("시트 3");
	await page.keyboard.type("비교");
	await page.keyboard.press("Enter");
	check(
		"a double click on a tab opens its name in a text box, and Enter renames the sheet",
		doubled?.value === "시트 3" &&
			doubled.focused &&
			(await inOrder(SHEET_TABS, "Sheet 1,조사 대상,비교")) &&
			(await revOf(namesId)) === namesRev + 4,
		JSON.stringify(doubled),
	);

	await renameTab("비교");
	await page.keyboard.type("sheet 1");
	const taken = await has(
		'nav[aria-label="시트"] [role=alert]',
		"같은 이름의 시트가 이미 있습니다",
	);
	await page.keyboard.press("Enter");
	await sleep(300);
	const stillOpen = (await page.$(NAME_BOX)) !== null;
	await page.keyboard.press("Escape");
	check(
		"a name that another sheet has in any case shows the problem and writes nothing",
		taken &&
			stillOpen &&
			(await inOrder(SHEET_TABS, "Sheet 1,조사 대상,비교")) &&
			(await revOf(namesId)) === namesRev + 4,
		JSON.stringify({ taken, stillOpen }),
	);

	await page.click('button[aria-label="\\"비교\\" 시트 옵션"]');
	await clickMenuItem(/이름 바꾸기/);
	// The menu returns the focus to its trigger after it closes, unless the text box took it.
	await sleep(300);
	const fromMenu = await sheetNameBox();
	await page.keyboard.press("Escape");
	check(
		"Rename in the sheet menu opens the same text box in the tab, focused",
		fromMenu?.value === "비교" && fromMenu.focused && (await revOf(namesId)) === namesRev + 4,
		JSON.stringify(fromMenu),
	);

	// Cells: a drag across cells selects them, and copy and paste carry their text to another sheet.
	const clipCreated = await call("create_workbook", {
		title: "복사와 붙여넣기",
		sheets: ["원본", "사본"].map((name) => ({
			name,
			columns: [
				{ name: "이름", type: "text" },
				{ name: "수량", type: "number" },
				{ name: "완료", type: "checkbox" },
			],
		})),
		reason: "복사와 붙여넣기 확인용 workbook 생성",
	});
	const clipId = /workbook (\S+)/.exec(clipCreated)?.[1];
	await call("write_rows", {
		workbook: clipId,
		sheet: "원본",
		reason: "복사할 행 추가",
		rows: [
			{ cells: { 이름: "사과", 수량: 3, 완료: true } },
			{ cells: { 이름: "배", 수량: 5 } },
			{ cells: { 이름: "=합계", 수량: 8 } },
		],
	});
	await page.goto(`${base}/w/${encodeURIComponent(clipId)}`);
	await has(ROW_TITLES, "사과");
	const cellAt = async (text) => {
		const cell = await page.evaluateHandle(
			(t) =>
				[...document.querySelectorAll(".rdg [role=gridcell]")].find(
					(el) => el.textContent.trim() === t,
				),
			text,
		);
		const box = await cell.asElement().boundingBox();
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};
	const selectedCells = () =>
		page.$$eval(".rdg .cell-selected", (cells) =>
			cells.map((cell) => cell.textContent.trim()).join(","),
		);
	/** Presses Control and `key`, and gives the text that a copy put on the clipboard. */
	const command = async (key) => {
		const copied = page.evaluate(
			() =>
				new Promise((resolve) => {
					const taken = (event) => resolve(event.clipboardData.getData("text/plain"));
					window.addEventListener("copy", taken, { once: true });
					setTimeout(() => {
						window.removeEventListener("copy", taken);
						resolve(null);
					}, 800);
				}),
		);
		await page.keyboard.down("Control");
		await page.keyboard.press(key);
		await page.keyboard.up("Control");
		return copied;
	};
	const from = await cellAt("사과");
	const to = await cellAt("5");
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(to.x, to.y, { steps: 6 });
	await page.mouse.up();
	check(
		"a drag across cells selects the rectangle between them",
		(await selectedCells()) === "사과,3,배,5",
		await selectedCells(),
	);
	// The class alone does not show: the grid's own styles once hid the colour of a selected cell.
	const tinted = await page.evaluate(() => {
		const colour = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
		return colour(".rdg .cell-selected") !== colour(".rdg [role=gridcell]:not(.cell-selected)");
	});
	check("a selected cell has its own background colour", tinted);
	await page.keyboard.down("Shift");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.up("Shift");
	check(
		"Shift and an arrow key grow the selection",
		(await selectedCells()) === "사과,3,배,5,=합계,8",
		await selectedCells(),
	);
	const copiedText = await command("KeyC");
	check(
		"copy gives the selected cells as tab separated text, exactly as they are",
		copiedText === "사과\t3\r\n배\t5\r\n=합계\t8",
		JSON.stringify(copiedText),
	);
	// The other sheet has no row: its corner selects it, and the paste adds the rows.
	await clickText(`${SHEET_TABS} > button`, "사본");
	await page.click('.rdg [role=columnheader] button[aria-label="모든 셀 선택"]');
	await command("KeyV");
	// The cells of each CSV line of a `read_rows` result, after the row id and the body mark.
	const sheetText = async () =>
		(await call("read_rows", { workbook: clipId, sheet: "사본" }))
			.split(/\r?\n/)
			.flatMap((line) => /^r\d+,[^,]*,(.+)$/.exec(line)?.[1] ?? [])
			.join(" | ");
	await has(ROW_TITLES, "=합계");
	check(
		"paste in another sheet adds the copied rows, and an agent reads them",
		(await sheetText()) === "사과,3,false | 배,5,false | =합계,8,false",
		await sheetText(),
	);
	const second = await cellAt("배");
	await page.mouse.click(second.x, second.y);
	await command("KeyV");
	await sleep(400);
	check(
		"paste at a cell writes from that cell down and adds the row that is missing",
		(await sheetText()) === "사과,3,false | 사과,3,false | 배,5,false | =합계,8,false",
		await sheetText(),
	);
	check(
		"a paste is one entry in the timeline",
		(await revOf(clipId)) === 4,
		String(await revOf(clipId)),
	);
	const everything = await command("KeyA").then(selectedCells);
	check("Control and A select every cell", everything.split(",").length === 12, everything);

	// A large sheet: the grid draws only the visible rows. A row dragged to the bottom edge
	// scrolls the grid until the last row is there to drop on.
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
	const top = await rowHeader("행 1");
	await page.mouse.click(top.x, top.y);
	await page.mouse.move(top.x, top.y);
	await page.mouse.down();
	await page.mouse.move(top.x, top.y + 10, { steps: 3 });
	const gridBox = await (await page.$(".rdg")).boundingBox();
	await page.mouse.move(top.x, gridBox.y + gridBox.height - 4, { steps: 4 });
	const scrolledToEnd = await has(ROW_TITLES, "행 300");
	if (scrolledToEnd) {
		const bottom = await rowHeader("행 300");
		await page.mouse.move(bottom.x, bottom.y, { steps: 3 });
		await sleep(200);
	}
	await page.mouse.up();
	await sleep(300);
	const bigTail = await readOrder({ workbook: bigId, sheet: "목록", offset: 298 });
	check(
		"in a sheet of 300 rows, a row dragged to the bottom edge scrolls the grid and lands last",
		scrolledToEnd && bigTail === "행 300,행 1",
		bigTail,
	);
	const marks = await page.$$eval(
		".rdg-row",
		(rows) => rows.filter((row) => /opacity-50|row-drop/.test(row.className)).length,
	);
	check("after the move no row shows a moving mark", marks === 0, String(marks));

	// A long timeline, row panel, or row page scrolls inside its own area. The header has nothing
	// to scroll, so the wheel over it shows whether the page itself scrolls.
	const scrollOverHeader = async (content) => {
		const long = await page.$eval(
			content,
			(el) => el.getBoundingClientRect().height > window.innerHeight,
		);
		const header = await (await page.$("header")).boundingBox();
		await page.mouse.move(header.x + header.width / 2, header.y + 4);
		await page.mouse.wheel({ deltaY: 600 });
		await sleep(300);
		const headerTop = await page.$eval("header", (el) => el.getBoundingClientRect().top);
		return { long, headerTop };
	};
	const staysInPlace = (scroll) => scroll.long && scroll.headerTop === 0;
	for (let n = 1; n <= 30; n += 1)
		await call("write_rows", {
			workbook: bigId,
			sheet: "목록",
			reason: `긴 타임라인 ${n}`,
			rows: [{ cells: { 이름: `추가 ${n}` } }],
		});
	const paragraphs = Array.from({ length: 30 }, (_, n) => `text${n + 1}`);
	await call("write_body", {
		workbook: bigId,
		sheet: "목록",
		row_id: "r2",
		reason: "긴 본문 추가",
		body: {
			root: "page",
			elements: {
				page: { type: "Stack", props: {}, children: paragraphs },
				...Object.fromEntries(
					paragraphs.map((key) => [key, { type: "Text", props: { text: key } }]),
				),
			},
		},
	});
	const bigUrl = `${base}/w/${encodeURIComponent(bigId)}`;
	await page.goto(bigUrl);
	await has("aside li", "긴 타임라인 1");
	const longTimeline = await scrollOverHeader("aside ol");
	check(
		"a long timeline does not make the page scroll",
		staysInPlace(longTimeline),
		JSON.stringify(longTimeline),
	);
	await page.goto(bigUrl);
	await (await page.waitForSelector('button[aria-label="\\"행 2\\" 열기"]')).click();
	await has("aside button", "본문 편집");
	await clickText("aside button", "본문 편집");
	await page.waitForSelector("aside fieldset");
	const longPanel = await scrollOverHeader("aside section");
	check(
		"a long body in the editor of the row panel does not make the page scroll",
		staysInPlace(longPanel),
		JSON.stringify(longPanel),
	);
	await page.goto(`${bigUrl}/r/s1/r2`);
	await has("main button", "본문 편집");
	// Without the timeline, so that only the row page can make the page scroll.
	await clickText("header button", "타임라인");
	await page.waitForFunction(() => document.querySelector("aside") === null, { timeout: 6000 });
	await clickText("main button", "본문 편집");
	await page.waitForSelector("main fieldset");
	const longRowPage = await scrollOverHeader("main article");
	check(
		"a long body in the editor of the row page does not make the page scroll",
		staysInPlace(longRowPage),
		JSON.stringify(longRowPage),
	);

	// The info area: the person folds it and changes its height, and both hold after a reload.
	const makeInfo = async (title, lines) =>
		/workbook (\S+)/.exec(
			await call("create_workbook", {
				title,
				info: Array.from({ length: lines }, (_, n) => `메모 ${n + 1}`).join("\n\n"),
				reason: "정보 영역 확인용 workbook 생성",
			}),
		)?.[1];
	const longInfoUrl = `${base}/w/${encodeURIComponent(await makeInfo("긴 정보", 60))}`;
	const shortInfoUrl = `${base}/w/${encodeURIComponent(await makeInfo("짧은 정보", 5))}`;
	const INFO = 'main section[aria-label="정보"]';
	const INFO_GRIP = `${INFO} [role=separator]`;
	const infoView = async () => {
		await page.waitForSelector(`${INFO} button[aria-expanded]`, { timeout: 6000 });
		await page.waitForSelector(".rdg", { timeout: 6000 });
		return page.evaluate((selector) => {
			const info = document.querySelector(selector);
			return {
				open: info.querySelector("button[aria-expanded]").getAttribute("aria-expanded") === "true",
				text: info.textContent.includes("메모 1"),
				height: Math.round(info.getBoundingClientRect().height),
				gridTop: Math.round(document.querySelector(".rdg").getBoundingClientRect().top),
			};
		}, INFO);
	};
	const dragGrip = async (distance) => {
		const box = await (await page.$(INFO_GRIP)).boundingBox();
		const x = box.x + box.width / 2;
		const y = box.y + box.height / 2;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x, y + distance, { steps: 8 });
		await page.mouse.up();
		await sleep(200);
		return infoView();
	};
	await page.goto(longInfoUrl);
	const infoOpen = await infoView();
	await clickText(`${INFO} button`, "정보");
	const infoFolded = await infoView();
	check(
		"folding the info area hides its text and gives the space to the grid",
		infoOpen.open &&
			infoOpen.text &&
			!infoFolded.open &&
			!infoFolded.text &&
			infoFolded.height < 50 &&
			infoOpen.gridTop - infoFolded.gridTop === infoOpen.height - infoFolded.height,
		JSON.stringify([infoOpen, infoFolded]),
	);
	await page.goto(shortInfoUrl);
	const shortInfo = await infoView();
	await page.goto(longInfoUrl);
	const infoStillFolded = await infoView();
	check(
		"the fold holds after a reload and leaves the other workbooks open",
		shortInfo.open && !infoStillFolded.open,
		JSON.stringify([shortInfo, infoStillFolded]),
	);
	await clickText(`${INFO} button`, "정보");
	const infoSmaller = await dragGrip(-120);
	const infoLarger = await dragGrip(200);
	check(
		"dragging the bottom edge of the info area changes its height",
		infoSmaller.height === infoOpen.height - 120 && infoLarger.height === infoOpen.height + 80,
		JSON.stringify([infoOpen, infoSmaller, infoLarger]),
	);
	await page.focus(INFO_GRIP);
	await page.keyboard.press("ArrowUp");
	await page.reload();
	const infoKept = await infoView();
	check(
		"an arrow key changes the height of the info area, and the height holds after a reload",
		infoKept.open && infoKept.height === infoLarger.height - 16,
		JSON.stringify([infoLarger, infoKept]),
	);
	const infoHighest = await dragGrip(400);
	check(
		"the info area cannot push the grid off the page",
		infoHighest.height > infoKept.height && infoHighest.gridTop < 800,
		JSON.stringify(infoHighest),
	);
	await page.goto(shortInfoUrl);
	const shortDragged = await dragGrip(300);
	check(
		"a short info text leaves no empty space when its edge is dragged down",
		shortDragged.height === shortInfo.height,
		JSON.stringify([shortInfo, shortDragged]),
	);

	// The reference: the person copies it from the header or from the tree, and pastes it to an
	// agent. The search box of the home page stands for the message.
	const pasted = async () => {
		await page.focus("main input[type=search]");
		await page.keyboard.down("Control");
		await page.keyboard.press("a");
		await page.keyboard.press("v");
		await page.keyboard.up("Control");
		return page.$eval("main input[type=search]", (input) => input.value);
	};
	await page.goto(bigUrl);
	await has("header button", "에이전트용 복사");
	await clickText("header button", "에이전트용 복사");
	const copyToast = await has("[role=status]", `duo-seen:${bigId} 코드를 복사했습니다`);
	await page.goto(`${base}/`);
	await page.waitForSelector("main input[type=search]");
	const fromHeader = await pasted();
	check(
		"the header copies a reference that an agent can use as the workbook",
		copyToast &&
			fromHeader === `duo-seen:${bigId}` &&
			(await call("get_workbook", { workbook: fromHeader })).startsWith("많은 행 |"),
		fromHeader,
	);
	await page.goto(`${base}/`);
	await has("main a", "짧은 정보");
	await page.click('main button[aria-label="\\"짧은 정보\\" 워크북 옵션"]');
	await clickMenuItem(/^에이전트용 복사$/);
	await has("[role=status]", "코드를 복사했습니다");
	const fromTree = await pasted();
	check(
		"the menu of a workbook in the tree copies its reference",
		`${base}/w/${fromTree.replace("duo-seen:", "")}` === shortInfoUrl,
		fromTree,
	);
	await page.goto(bigUrl);

	// The trash: an agent deletes over MCP with a reason, and the person restores, deletes forever,
	// and deletes a folder. The agent also restores a revision and exports.
	const makeWorkbook = async (title, folder) =>
		/workbook (\S+)/.exec(
			await call("create_workbook", {
				title,
				folder,
				sheets: [{ name: "목록", columns: [{ name: "이름", type: "text" }] }],
				reason: "휴지통 확인용 workbook 생성",
			}),
		)?.[1];
	const keptId = await makeWorkbook("원래 폴더로 복원", "보관함");
	await call("write_rows", {
		workbook: keptId,
		sheet: "목록",
		reason: "남길 행 추가",
		rows: [{ cells: { 이름: "남길 행" } }],
	});
	const movedId = await makeWorkbook("다른 폴더로 복원");
	const goneId = await makeWorkbook("영구 삭제할 워크북");
	await makeWorkbook("폴더째 삭제", "지울 폴더/안쪽");
	const trashEntry = (title, label) =>
		page.evaluateHandle(
			(t, l) =>
				[
					...([...document.querySelectorAll("main li")]
						.find((li) => li.textContent.includes(t))
						?.querySelectorAll("button") ?? []),
				].find((button) => button.textContent.trim() === l),
			title,
			label,
		);
	const inTrash = () => fetch(`${base}/api/trash`).then((r) => r.json());

	await openAppMenu(SIDEBAR_MENU);
	await page.click(MENU_TRASH);
	check(
		"the menu below the sidebar opens the trash, empty",
		await has("main", "휴지통이 비어 있습니다"),
	);
	await call("edit_library", {
		actions: [{ action: "delete_workbook", workbook: keptId }],
		reason: "중복된 조사라서 휴지통으로 이동",
	});
	check(
		"an agent's delete shows in the trash without a reload, with its reason, folder, and agent",
		(await has("main li", "원래 폴더로 복원")) &&
			(await has("main li", "중복된 조사라서 휴지통으로 이동")) &&
			(await has("main li", "원래 위치: 보관함")) &&
			(await has("main li", "에이전트 claude-code")),
	);
	await (await trashEntry("원래 폴더로 복원", "복원")).asElement().click();
	await page.waitForSelector("[role=dialog]");
	const firstChoice = await page.$eval("[role=dialog] button", (button) => ({
		text: button.textContent.trim(),
		focused: document.activeElement === button,
	}));
	check(
		"the restore dialog offers the original folder by name first, with the focus",
		firstChoice.text === "원래 폴더: 보관함" && firstChoice.focused,
		JSON.stringify(firstChoice),
	);
	await clickText("[role=dialog] button", "원래 폴더: 보관함");
	const keptRows = await call("read_rows", { workbook: keptId, sheet: "목록" });
	check(
		"a workbook restored to its folder leaves the trash and is back there with its rows",
		(await gone("main li", "원래 폴더로 복원")) &&
			(await libraryNow()).workbooks.find((w) => w.id === keptId)?.folder === "보관함" &&
			keptRows.includes("남길 행"),
		keptRows,
	);

	await call("edit_library", {
		actions: [{ action: "delete_workbook", workbook: movedId }],
		reason: "다른 폴더에 복원하기 위해 삭제",
	});
	await has("main li", "다른 폴더로 복원");
	await (await trashEntry("다른 폴더로 복원", "복원")).asElement().click();
	await page.waitForSelector("[role=dialog]");
	await clickText("[role=dialog] li button", "연구");
	check(
		"a workbook restored to a chosen folder lands in it",
		(await gone("main li", "다른 폴더로 복원")) &&
			(await libraryNow()).workbooks.find((w) => w.id === movedId)?.folder === "연구",
	);

	// The person deletes from the tree of the home page, and the confirmation says where it goes.
	await page.click('main a[href="/"]');
	await page.waitForSelector(HOME_MENU);
	await page.click('main button[aria-label="\\"영구 삭제할 워크북\\" 워크북 옵션"]');
	await clickMenuItem(/^삭제$/);
	check(
		"the workbook delete confirmation says that it goes to the trash and can be restored",
		await has("[role=alertdialog]", "휴지통으로 이동합니다. 휴지통에서 다시 복원할 수 있습니다"),
	);
	await clickText("[role=alertdialog] button", "삭제");
	await gone("main a", "영구 삭제할 워크북");
	await page.click('main button[aria-label="\\"지울 폴더\\" 폴더 옵션"]');
	await clickMenuItem(/폴더 삭제/);
	check(
		"the folder delete confirmation counts the workbooks that go to the trash",
		await has("[role=alertdialog]", "워크북 1개는 휴지통으로 이동"),
	);
	await clickText("[role=alertdialog] button", "삭제");
	check(
		"a deleted folder leaves the tree, and its workbook is in the trash with the folder it was in",
		(await gone("main button[aria-expanded]", "지울 폴더")) &&
			(await inTrash()).some((e) => e.title === "폴더째 삭제" && e.folder === "지울 폴더/안쪽"),
	);

	await openAppMenu(HOME_MENU);
	await page.click(MENU_TRASH);
	await has("main li", "영구 삭제할 워크북");
	const agentPurge = await mcp.callTool({
		name: "edit_library",
		arguments: {
			actions: [{ action: "purge_workbook", workbook: goneId }],
			reason: "영구 삭제 시도",
		},
	});
	check(
		"an agent cannot delete for good over MCP",
		agentPurge.isError === true && (await inTrash()).some((e) => e.id === goneId),
	);
	await (await trashEntry("영구 삭제할 워크북", "영구 삭제")).asElement().click();
	check(
		"delete forever asks first and says that it cannot be undone",
		await has("[role=alertdialog]", "되돌릴 수 없습니다"),
	);
	await clickText("[role=alertdialog] button", "영구 삭제");
	check(
		"delete forever removes the entry from the page and the directory from the disk",
		(await gone("main li", "영구 삭제할 워크북")) &&
			!readdirSync(join(dataDir, "trash")).some((name) => name.startsWith(goneId)),
	);
	check(
		"the trash still lists the workbook of the deleted folder",
		await has("main li", "원래 위치: 지울 폴더/안쪽"),
	);

	// Several entries at once: the checked ones go back to their own folders or into one folder,
	// and the heading checkbox checks all of them for delete forever.
	const trashAll = async (titles, reason) => {
		const ids = [];
		for (const [title, folder] of titles) ids.push(await makeWorkbook(title, folder));
		await call("edit_library", {
			actions: ids.map((workbook) => ({ action: "delete_workbook", workbook })),
			reason,
		});
		for (const [title] of titles) await has("main li", title);
		return ids;
	};
	const checkEntry = (title) => page.click(`main li input[aria-label="\\"${title}\\" 선택"]`);
	const SELECT_ALL = 'main input[aria-label="모두 선택"]';
	const clickBulk = async (label) => {
		const handle = await page.evaluateHandle(
			(l) =>
				[...document.querySelectorAll("main button")].find(
					(button) => button.closest("li") === null && button.textContent.trim() === l,
				),
			label,
		);
		if (handle.asElement() === null) throw new Error(`No selection bar button ${label}`);
		await handle.asElement().click();
	};
	const [bulkKeptId, bulkResearchId] = await trashAll(
		[
			["일괄 복원 하나", "보관함"],
			["일괄 복원 둘", "연구"],
		],
		"일괄 복원 확인용 삭제",
	);
	await checkEntry("일괄 복원 하나");
	await checkEntry("일괄 복원 둘");
	check(
		"two of three checked entries show a selection bar with the count, and the heading checkbox is mixed",
		(await has("main", "2개를 선택했습니다.")) &&
			(await page.$eval(SELECT_ALL, (input) => input.indeterminate && !input.checked)),
	);
	await clickBulk("복원");
	await page.waitForSelector("[role=dialog]");
	check(
		"the restore dialog for checked entries counts them and offers each its original folder",
		(await has("[role=dialog]", "워크북 2개 복원")) &&
			(await has("[role=dialog] button", "각 워크북의 원래 폴더")),
	);
	await clickText("[role=dialog] button", "각 워크북의 원래 폴더");
	const bulkKept = async () => {
		const workbooks = (await libraryNow()).workbooks;
		return (
			workbooks.find((w) => w.id === bulkKeptId)?.folder === "보관함" &&
			workbooks.find((w) => w.id === bulkResearchId)?.folder === "연구"
		);
	};
	check(
		"the checked entries go back to their own folders, the third stays, and the selection clears",
		(await gone("main li", "일괄 복원 하나")) &&
			(await gone("main li", "일괄 복원 둘")) &&
			(await bulkKept()) &&
			(await has("main li", "폴더째 삭제")) &&
			(await gone("main", "개를 선택했습니다")),
	);

	const movedIds = await trashAll(
		[
			["일괄 이동 하나", "보관함"],
			["일괄 이동 둘", undefined],
			["일괄 영구 삭제", undefined],
		],
		"일괄 이동 확인용 삭제",
	);
	await checkEntry("일괄 이동 하나");
	await checkEntry("일괄 이동 둘");
	await clickBulk("복원");
	await page.waitForSelector("[role=dialog]");
	await clickText("[role=dialog] li button", "연구");
	const movedFolders = async () =>
		(await libraryNow()).workbooks.filter((w) => movedIds.includes(w.id)).map((w) => w.folder);
	check(
		"checked entries restored into a chosen folder all land in it",
		(await gone("main li", "일괄 이동 하나")) &&
			(await gone("main li", "일괄 이동 둘")) &&
			JSON.stringify(await movedFolders()) === '["연구","연구"]',
		JSON.stringify(await movedFolders()),
	);

	await page.click(SELECT_ALL);
	await has("main", "2개를 선택했습니다.");
	await clickBulk("영구 삭제");
	check(
		"delete forever of the checked entries asks once, with the count, and says it cannot be undone",
		(await has("[role=alertdialog]", "워크북 2개를 영구 삭제할까요?")) &&
			(await has("[role=alertdialog]", "되돌릴 수 없습니다")),
	);
	await clickText("[role=alertdialog] button", "영구 삭제");
	check(
		"delete forever of all checked entries empties the trash and removes the selection bar",
		(await has("main", "휴지통이 비어 있습니다")) &&
			(await gone("main", "개를 선택했습니다")) &&
			(await inTrash()).length === 0,
	);

	// The tree of the home page: checked workbooks and folders go to the trash in one go, and a
	// checked folder takes what is inside it.
	await makeWorkbook("트리 일괄 하나");
	await makeWorkbook("일괄 폴더 하나", "일괄 폴더");
	await makeWorkbook("일괄 폴더 둘", "일괄 폴더/안쪽");
	await page.click('main a[href="/"]');
	const checkItem = (label) =>
		page.click(`main li input[aria-label="${label.replaceAll('"', '\\"')}"]`);
	const treeCheckboxes = () =>
		page.$$eval("main li input[type=checkbox]", (boxes) => ({
			shown: boxes.length,
			checked: boxes.filter((box) => box.checked).length,
		}));
	await has("main li", "트리 일괄 하나");
	const beforeEdit = await treeCheckboxes();
	await page.click('main button[aria-label="수정"]');
	await page.waitForSelector('main input[aria-label="\\"트리 일괄 하나\\" 워크북 선택"]');
	await checkItem('"트리 일괄 하나" 워크북 선택');
	const whileEditing = await treeCheckboxes();
	await page.click('main button[aria-label="완료"]');
	const afterEdit = await treeCheckboxes();
	const barGone = await gone("main", "개를 선택했습니다");
	await page.click('main button[aria-label="수정"]');
	const editAgain = await treeCheckboxes();
	check(
		"the home page shows checkboxes only between a click on 수정 and on 완료, which unchecks all",
		beforeEdit.shown === 0 &&
			whileEditing.checked === 1 &&
			afterEdit.shown === 0 &&
			barGone &&
			editAgain.shown === whileEditing.shown &&
			editAgain.checked === 0,
		JSON.stringify([beforeEdit, whileEditing, afterEdit, editAgain]),
	);
	await checkItem('"트리 일괄 하나" 워크북 선택');
	await checkItem('"일괄 폴더" 폴더 선택');
	check("two checked items in the tree show the count", await has("main", "2개를 선택했습니다."));
	await clickBulk("삭제");
	check(
		"the delete confirmation of the tree counts the workbooks inside the checked folder",
		(await has("[role=alertdialog]", "선택한 항목 2개를 삭제할까요?")) &&
			(await has("[role=alertdialog]", "워크북 3개가 휴지통으로 이동합니다")),
	);
	await clickText("[role=alertdialog] button", "삭제");
	const treeTrash = async () =>
		JSON.stringify((await inTrash()).map((entry) => `${entry.title}:${entry.folder}`).sort());
	check(
		"checked items leave the tree and the selection, and the trash has each workbook with its folder",
		(await gone("main a", "트리 일괄 하나")) &&
			(await gone("main button[aria-expanded]", "일괄 폴더")) &&
			(await gone("main", "개를 선택했습니다")) &&
			(await treeTrash()) ===
				'["일괄 폴더 둘:일괄 폴더/안쪽","일괄 폴더 하나:일괄 폴더","트리 일괄 하나:"]',
		await treeTrash(),
	);

	await makeWorkbook("한 번 세는 워크북", "한 번 세는 폴더");
	await has("main button[aria-expanded]", "한 번 세는 폴더");
	await clickText("main button[aria-expanded=false]", "한 번 세는 폴더");
	await page.waitForSelector('main input[aria-label="\\"한 번 세는 워크북\\" 워크북 선택"]');
	await checkItem('"한 번 세는 폴더" 폴더 선택');
	await checkItem('"한 번 세는 워크북" 워크북 선택');
	await clickBulk("삭제");
	check(
		"a workbook checked with its folder counts once in the confirmation",
		(await has("[role=alertdialog]", "선택한 항목 2개를 삭제할까요?")) &&
			(await has("[role=alertdialog]", "워크북 1개가 휴지통으로 이동합니다")),
	);
	await clickText("[role=alertdialog] button", "삭제");
	check(
		"the folder and the workbook in it go to the trash without a failure",
		(await gone("main button[aria-expanded]", "한 번 세는 폴더")) &&
			(await inTrash()).length === 4 &&
			(await page.$$eval("[role=status]", (toasts) => toasts.every((t) => t.textContent === ""))),
	);

	await call("write_rows", {
		workbook: keptId,
		sheet: "목록",
		reason: "잘못 추가한 행",
		rows: [{ cells: { 이름: "지울 행" } }],
	});
	const restoredRev = await call("restore_version", {
		workbook: keptId,
		rev: 2,
		reason: "잘못 추가한 행을 되돌림",
	});
	await page.goto(`${base}/w/${encodeURIComponent(keptId)}`);
	check(
		"a restore_version over MCP is the newest timeline entry, marked as a restore, with its reason",
		restoredRev === "rev 4" &&
			(await has("aside ol > li:first-child", "잘못 추가한 행을 되돌림")) &&
			(await has("aside ol > li:first-child", "복원")) &&
			(await gone(".rdg-row", "지울 행")),
		restoredRev,
	);
	check(
		"the tree in the sidebar of a workbook page has no checkboxes",
		(await has("nav a", "원래 폴더로 복원")) && (await page.$("nav input[type=checkbox]")) === null,
	);

	// The person leaves by a full navigation while the agent writes, then comes back. Firefox
	// keeps no page with an open event stream in its back/forward cache, so the page loads again.
	await page.goto(`${base}/`);
	await call("write_rows", {
		workbook: keptId,
		sheet: "목록",
		reason: "페이지를 떠난 사이에 추가",
		rows: [{ cells: { 이름: "떠난 사이의 행" } }],
	});
	await page.goBack();
	check(
		"a page that the person returns to shows the row that the agent wrote while it was away",
		await has(".rdg-row", "떠난 사이의 행"),
	);
	await call("write_rows", {
		workbook: keptId,
		sheet: "목록",
		reason: "돌아온 페이지에 추가",
		rows: [{ cells: { 이름: "돌아온 뒤의 행" } }],
	});
	check("a page that the person returns to is live again", await has(".rdg-row", "돌아온 뒤의 행"));

	const xlsxUrl = await call("export_workbook", { workbook: keptId, format: "xlsx" });
	const xlsxFile = await fetch(xlsxUrl);
	const csvUrl = await call("export_workbook", { workbook: keptId, format: "csv", sheet: "목록" });
	const csvText = await fetch(csvUrl).then((r) => r.text());
	check(
		"export_workbook returns URLs of this server that download the XLSX and the CSV",
		xlsxUrl.startsWith(`${base}/api/`) &&
			xlsxFile.status === 200 &&
			(xlsxFile.headers.get("content-type") ?? "").includes("spreadsheetml") &&
			csvText.includes("남길 행"),
		`${xlsxUrl} ${xlsxFile.status}`,
	);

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
