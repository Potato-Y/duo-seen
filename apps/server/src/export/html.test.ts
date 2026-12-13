import { BODY_COMPONENTS, estimateTokens, type Workbook } from "@duo-seen/core";
import { expect, test } from "vitest";
import { startLog, write } from "../../../../packages/core/src/fixtures/scenario.ts";
import { MAX_PAGE_TOKENS, workbookToHtml, workbookToHtmlFiles } from "./html.ts";

const BODY = {
	root: "page",
	elements: {
		page: {
			type: "Stack",
			props: {},
			children: [
				"section",
				"heading",
				"text",
				"markdown",
				"list",
				"table",
				"pairs",
				"callout",
				"link",
				"code",
				"divider",
			],
		},
		section: { type: "Section", props: { title: "section-title" }, children: ["nested"] },
		nested: { type: "Text", props: { text: "nested-text" } },
		heading: { type: "Heading", props: { text: "heading-text", level: 1 } },
		text: { type: "Text", props: { text: "plain <b>text</b>" } },
		markdown: {
			type: "Markdown",
			props: {
				text: "**bold-text** <script>alert(1)</script> ![alt-text](https://example.com/a.png) [bad](javascript:alert(2))",
			},
		},
		list: { type: "List", props: { items: ["item-one", "item-two"], ordered: true } },
		table: { type: "Table", props: { columns: ["col-a"], rows: [["cell-a"]] } },
		pairs: { type: "KeyValue", props: { items: [{ key: "key-a", value: "value-a" }] } },
		callout: {
			type: "Callout",
			props: { tone: "warning", title: "callout-title", text: "callout-text" },
		},
		link: { type: "Link", props: { text: "link-text", href: "https://example.com/page" } },
		code: { type: "Code", props: { code: "if (a < b) {}" } },
		divider: { type: "Divider", props: {} },
	},
};

function sample(): Workbook {
	let log = startLog("배터리 <조사>", [
		{
			op: "sheet.add",
			name: "제조사",
			columns: [
				{ name: "회사", type: "text" },
				{ name: "매출", type: "number" },
				{ name: "상장", type: "checkbox" },
				{ name: "홈페이지", type: "url" },
				{ name: "상태", type: "select", options: ["완료"] },
			],
		},
		{ op: "sheet.add", name: "빈 시트", columns: [{ name: "이름", type: "text" }] },
	]);
	log = write(log, [
		{ op: "workbook.update", info: "## 목표\n\n제조사를 **비교**한다." },
		{
			op: "row.add",
			sheetId: "s1",
			cells: { c1: "LG", c2: 33.7, c3: true, c4: "https://example.com/lg", c5: "완료" },
			body: BODY,
		},
		{ op: "row.add", sheetId: "s1", cells: { c1: '<img src=x onerror="alert(1)">', c2: -5 } },
		{ op: "row.add", sheetId: "s1", cells: { c1: "=HYPERLINK(1)\n둘째 줄" } },
	]);
	return log.state;
}

function wideWorkbook(rows: number): Workbook {
	let log = startLog("Wide", [
		{ op: "sheet.add", name: "Notes", columns: [{ name: "Note", type: "text" }] },
	]);
	log = write(
		log,
		Array.from({ length: rows }, (_, index) => ({
			op: "row.add" as const,
			sheetId: "s1" as const,
			cells: { c1: `${index + 1} ${"가".repeat(200)}` },
		})),
	);
	return log.state;
}

test("the single file holds the title, the info text, every sheet, and every row body", () => {
	const html = workbookToHtml(sample(), "ko");
	for (const text of [
		"<title>배터리 &lt;조사&gt;</title>",
		"<h2>목표</h2>",
		"<strong>비교</strong>",
		'<a href="#s1">제조사</a> (3 행)',
		"<th>회사</th>",
		'<td class="number">33.7</td>',
		"<td>✓</td>",
		'<a href="https://example.com/lg" rel="noreferrer noopener">',
		'<a href="#body-s1-r1">r1</a>',
		'<article id="body-s1-r1">',
		"행이 없습니다.",
	]) {
		expect(html, text).toContain(text);
	}
});

test("the body of a row renders every component of the catalog", () => {
	const used = new Set(Object.values(BODY.elements).map((element) => element.type));
	expect([...used].sort()).toEqual(Object.keys(BODY_COMPONENTS).sort());
	const html = workbookToHtml(sample(), "en");
	for (const text of [
		"section-title",
		"nested-text",
		"heading-text",
		"<strong>bold-text</strong>",
		"<ol><li>item-one</li>",
		"<th>col-a</th>",
		"<dt>key-a</dt><dd>value-a</dd>",
		'class="callout callout-warning"',
		'<a href="https://example.com/page" rel="noreferrer noopener">link-text</a>',
		"if (a &lt; b) {}",
		"<hr>",
	]) {
		expect(html, text).toContain(text);
	}
});

test("text from cells and bodies cannot become markup, a script, an image, or a script link", () => {
	const html = workbookToHtml(sample(), "en");
	expect(html).not.toContain("<script");
	expect(html).not.toContain("<img");
	expect(html).not.toContain("javascript:");
	expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
	expect(html).toContain("plain &lt;b&gt;text&lt;/b&gt;");
	expect(html).toContain("=HYPERLINK(1)<br>둘째 줄");
	// The image keeps its alternative text, and the unsafe link keeps its words.
	expect(html).toContain("alt-text");
	expect(html).toContain("bad");
});

test("the zip export has an index, a stylesheet, a manifest, a page per sheet, and a page per row with a body", () => {
	const files = workbookToHtmlFiles(sample(), "en");
	expect([...files.keys()].sort()).toEqual([
		"index.html",
		"manifest.json",
		"rows/s1/r1.html",
		"sheets/s1.html",
		"sheets/s2.html",
		"style.css",
	]);
	const index = files.get("index.html") ?? "";
	expect(index).toContain('<a href="sheets/s1.html">sheets/s1.html</a>: rows r1 to r3 (3 rows');
	expect(index).toContain("1 rows have a detail page in rows/s1/");
	expect(index).toContain("회사 (text), 매출 (number)");
	const sheet = files.get("sheets/s1.html") ?? "";
	expect(sheet).toContain('<link rel="stylesheet" href="../style.css">');
	expect(sheet).toContain('<a href="../rows/s1/r1.html">r1</a>');
	expect(sheet).toContain("<td>r2</td>");
	expect(sheet).not.toContain("heading-text");
	const row = files.get("rows/s1/r1.html") ?? "";
	expect(row).toContain('<a href="../../sheets/s1.html#s1-r1">');
	expect(row).toContain("<dt>매출</dt><dd>33.7</dd>");
	expect(row).toContain("heading-text");
	const manifest = JSON.parse(files.get("manifest.json") ?? "{}");
	expect(manifest.sheets[0]).toMatchObject({
		id: "s1",
		name: "제조사",
		rows: 3,
		bodies: 1,
		bodyDir: "rows/s1/",
	});
	expect(manifest.sheets[0].files[0]).toMatchObject({
		path: "sheets/s1.html",
		firstRow: "r1",
		lastRow: "r3",
		rows: 3,
	});
	expect(manifest.sheets[1]).toMatchObject({ id: "s2", rows: 0, bodies: 0, bodyDir: null });
});

test("a large sheet is split into linked pages that each stay near the token limit", () => {
	const workbook = wideWorkbook(120);
	const files = workbookToHtmlFiles(workbook, "en");
	const pages = [...files.keys()]
		.filter((path) => path.startsWith("sheets/"))
		.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
	// 120 rows of 200 Korean characters are about 25,000 tokens, so several pages are needed.
	expect(pages.length).toBeGreaterThan(3);
	expect(pages[0]).toBe("sheets/s1-1.html");
	const seen: string[] = [];
	for (const path of pages) {
		const html = files.get(path) ?? "";
		expect(estimateTokens(html), path).toBeLessThan(MAX_PAGE_TOKENS + 500);
		seen.push(...[...html.matchAll(/<tr id="s1-(r\d+)">/g)].map((match) => match[1] ?? ""));
	}
	expect(seen).toEqual(Array.from({ length: 120 }, (_, index) => `r${index + 1}`));
	expect(files.get("sheets/s1-1.html")).toContain('<a href="s1-2.html">Next</a>');
	expect(files.get("sheets/s1-2.html")).toContain('<a href="s1-1.html">Previous</a>');
	const manifest = JSON.parse(files.get("manifest.json") ?? "{}");
	expect(manifest.sheets[0].files).toHaveLength(pages.length);
	expect(manifest.sheets[0].files[0].firstRow).toBe("r1");
	expect(manifest.sheets[0].files.at(-1).lastRow).toBe("r120");
});

test("the index stays small however many rows the workbook has", () => {
	const index = workbookToHtmlFiles(wideWorkbook(400), "en").get("index.html") ?? "";
	expect(estimateTokens(index)).toBeLessThan(2500);
});
