import {
	BODY_COMPONENTS,
	type Body,
	type BodyComponentName,
	type Column,
	estimateTokens,
	formatCell,
	isSafeUrl,
	type Row,
	rowLabel,
	type Sheet,
	type Workbook,
} from "@duo-seen/core";
import { Marked } from "marked";

// A workbook as HTML: one file with everything, or a set of small pages for a zip archive
// (ADR 0014). Cells, info text, and bodies hold text that an agent may have copied from a web
// page, so every piece of text is escaped, and the output has no script and no image.

export type HtmlLang = "en" | "ko";

/** A page of the zip export stops growing here, so an agent can read one page at a time. */
export const MAX_PAGE_TOKENS = 6000;

const LABELS = {
	en: {
		rev: "revision",
		updated: "updated",
		sheets: "Sheets",
		rows: "rows",
		columns: "Columns",
		pages: "Pages",
		details: "Row details",
		detailPages: (count: number, dir: string) => `${count} rows have a detail page in ${dir}`,
		rowsRange: (first: string, last: string, count: number, tokens: number) =>
			`rows ${first} to ${last} (${count} rows, about ${tokens} tokens)`,
		guide:
			"This export splits the workbook into small pages. Start here, then open only the sheet pages and row pages that you need. manifest.json lists every file.",
		backToIndex: "Index",
		backToSheet: "Back to the sheet",
		previous: "Previous",
		next: "Next",
		part: (number: number, total: number) => `page ${number} of ${total}`,
		empty: "No rows.",
	},
	ko: {
		rev: "revision",
		updated: "수정 시각",
		sheets: "시트",
		rows: "행",
		columns: "열",
		pages: "페이지",
		details: "행 본문",
		detailPages: (count: number, dir: string) => `본문 페이지가 있는 행 ${count}개: ${dir}`,
		rowsRange: (first: string, last: string, count: number, tokens: number) =>
			`${first}부터 ${last}까지 (${count}행, 약 ${tokens} token)`,
		guide:
			"이 내보내기는 workbook을 작은 페이지로 나눈 것입니다. 이 파일에서 시작하여, 필요한 시트 페이지와 행 페이지만 여십시오. manifest.json에 모든 파일의 목록이 있습니다.",
		backToIndex: "목록",
		backToSheet: "시트로 돌아가기",
		previous: "이전",
		next: "다음",
		part: (number: number, total: number) => `${total}개 중 ${number}번째 페이지`,
		empty: "행이 없습니다.",
	},
} as const;
type Labels = (typeof LABELS)[HtmlLang];

const STYLE = `body{font:15px/1.6 system-ui,-apple-system,"Segoe UI","Noto Sans KR",sans-serif;color:#1f2328;max-width:1100px;margin:2rem auto;padding:0 1rem}
h1{font-size:1.6rem}h2{font-size:1.25rem;margin-top:2rem}h3{font-size:1.05rem;margin-top:1.5rem}
h4,h5,h6{font-size:1rem;margin:1.1rem 0 .3rem}
a{color:#0b57d0}
table{border-collapse:collapse;margin:.75rem 0;font-size:.93em}
th,td{border:1px solid #d0d7de;padding:.3rem .55rem;text-align:left;vertical-align:top}
th{background:#f6f8fa}
td.number{text-align:right}
dl{display:grid;grid-template-columns:max-content 1fr;gap:.25rem 1rem}dt{color:#57606a}dd{margin:0}
pre{background:#f6f8fa;padding:.75rem;overflow-x:auto;border-radius:6px}
.meta,.nav{color:#57606a;font-size:.9em}
.callout{border:1px solid #d0d7de;border-left-width:4px;border-radius:6px;padding:.5rem .75rem;margin:.75rem 0}
.callout-info{border-left-color:#0969da}.callout-success{border-left-color:#1a7f37}
.callout-warning{border-left-color:#9a6700}.callout-danger{border-left-color:#cf222e}
article{border-top:1px solid #d0d7de;margin-top:1.5rem}
`;

export function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function multiline(text: string): string {
	return escapeHtml(text).replaceAll("\n", "<br>");
}

function link(href: string, text: string): string {
	return isSafeUrl(href)
		? `<a href="${escapeHtml(href)}" rel="noreferrer noopener">${text}</a>`
		: text;
}

// Matches the web client: CommonMark, no raw HTML, no images, and only http, https, and mailto links.
const markdown = new Marked({
	gfm: false,
	renderer: {
		html: () => "",
		image: ({ text }) => escapeHtml(text),
		link({ href, tokens }) {
			return link(href, this.parser.parseInline(tokens));
		},
	},
});

export function markdownToHtml(text: string): string {
	return markdown.parse(text, { async: false });
}

function isBodyComponent(type: string): type is BodyComponentName {
	return Object.hasOwn(BODY_COMPONENTS, type);
}

function heading(level: number, text: string): string {
	const tag = `h${Math.min(6, level)}`;
	return `<${tag}>${escapeHtml(text)}</${tag}>`;
}

/** One element of a body and everything below it. `base` is the heading level above the body. */
function elementHtml(body: Body, key: string, base: number): string {
	const element = body.elements[key];
	if (element === undefined || !isBodyComponent(element.type)) return "";
	const children = (element.children ?? [])
		.map((child) => elementHtml(body, child, base))
		.join("\n");
	switch (element.type) {
		case "Stack":
			return `<div>${children}</div>`;
		case "Section": {
			const props = BODY_COMPONENTS.Section.props.parse(element.props);
			return `<section>${heading(base + 1, props.title)}${children}</section>`;
		}
		case "Heading": {
			const props = BODY_COMPONENTS.Heading.props.parse(element.props);
			return heading(base + (props.level ?? 2), props.text);
		}
		case "Text":
			return `<p>${multiline(BODY_COMPONENTS.Text.props.parse(element.props).text)}</p>`;
		case "Markdown":
			return `<div>${markdownToHtml(BODY_COMPONENTS.Markdown.props.parse(element.props).text)}</div>`;
		case "List": {
			const props = BODY_COMPONENTS.List.props.parse(element.props);
			const tag = props.ordered === true ? "ol" : "ul";
			const items = props.items.map((item) => `<li>${multiline(item)}</li>`).join("");
			return `<${tag}>${items}</${tag}>`;
		}
		case "Table": {
			const props = BODY_COMPONENTS.Table.props.parse(element.props);
			const head = props.columns.map((name) => `<th>${escapeHtml(name)}</th>`).join("");
			const rows = props.rows
				.map((row) => `<tr>${row.map((cell) => `<td>${multiline(cell)}</td>`).join("")}</tr>`)
				.join("\n");
			return `<table><thead><tr>${head}</tr></thead><tbody>\n${rows}\n</tbody></table>`;
		}
		case "KeyValue": {
			const props = BODY_COMPONENTS.KeyValue.props.parse(element.props);
			const pairs = props.items
				.map((item) => `<dt>${escapeHtml(item.key)}</dt><dd>${multiline(item.value)}</dd>`)
				.join("\n");
			return `<dl>\n${pairs}\n</dl>`;
		}
		case "Callout": {
			const props = BODY_COMPONENTS.Callout.props.parse(element.props);
			const title =
				props.title === undefined ? "" : `<strong>${escapeHtml(props.title)}</strong><br>`;
			return `<aside class="callout callout-${props.tone}">${title}${multiline(props.text)}</aside>`;
		}
		case "Link": {
			const props = BODY_COMPONENTS.Link.props.parse(element.props);
			return `<p>${link(props.href, escapeHtml(props.text))}</p>`;
		}
		case "Code":
			return `<pre><code>${escapeHtml(BODY_COMPONENTS.Code.props.parse(element.props).code)}</code></pre>`;
		case "Divider":
			return "<hr>";
		default: {
			const unknown: never = element.type;
			return String(unknown);
		}
	}
}

export function bodyToHtml(body: Body, base: number): string {
	return elementHtml(body, body.root, base);
}

function cellHtml(row: Row, column: Column): string {
	const text = formatCell(row.cells[column.id], column);
	switch (column.type) {
		case "checkbox":
			return text === "true" ? "✓" : "";
		case "url":
			return text === "" ? "" : link(text, escapeHtml(text));
		case "text":
			return multiline(text);
		case "number":
		case "date":
		case "select":
		case "multi_select":
			return escapeHtml(text);
		default: {
			const unknown: never = column.type;
			return String(unknown);
		}
	}
}

/** One table row. The row id is a link when the row has a body. */
function rowHtml(sheet: Sheet, row: Row, bodyHref: string | undefined): string {
	const id = bodyHref === undefined ? row.id : `<a href="${escapeHtml(bodyHref)}">${row.id}</a>`;
	const cells = sheet.columns
		.map((column) => {
			const attribute = column.type === "number" ? ' class="number"' : "";
			return `<td${attribute}>${cellHtml(row, column)}</td>`;
		})
		.join("");
	return `<tr id="${sheet.id}-${row.id}"><td>${id}</td>${cells}</tr>`;
}

function tableHtml(sheet: Sheet, rows: readonly string[], labels: Labels): string {
	if (rows.length === 0) return `<p class="meta">${labels.empty}</p>`;
	const head = sheet.columns.map((column) => `<th>${escapeHtml(column.name)}</th>`).join("");
	return `<table>\n<thead><tr><th>id</th>${head}</tr></thead>\n<tbody>\n${rows.join("\n")}\n</tbody>\n</table>`;
}

function page(title: string, style: string, content: string): string {
	return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${style}
</head>
<body>
${content}
</body>
</html>
`;
}

function metaLine(workbook: Workbook, labels: Labels): string {
	return `<p class="meta">${labels.rev} ${workbook.rev} · ${labels.updated} ${escapeHtml(workbook.updatedAt)}</p>`;
}

/** The whole workbook as one HTML file: the info text, every sheet, and every row body. */
export function workbookToHtml(workbook: Workbook, lang: HtmlLang): string {
	const labels = LABELS[lang];
	const sections = workbook.sheets.map((sheet) => {
		const anchor = (row: Row) => `body-${sheet.id}-${row.id}`;
		const rows = sheet.rows.map((row) =>
			rowHtml(sheet, row, row.id in sheet.bodies ? `#${anchor(row)}` : undefined),
		);
		const articles = sheet.rows.flatMap((row) => {
			const body = sheet.bodies[row.id];
			if (body === undefined) return [];
			const back = `<p class="nav"><a href="#${sheet.id}-${row.id}">${row.id}</a></p>`;
			return [
				`<article id="${anchor(row)}">\n${heading(3, rowLabel(sheet, row))}\n${back}\n${bodyToHtml(body, 3)}\n</article>`,
			];
		});
		const details = articles.length === 0 ? "" : `\n${articles.join("\n")}`;
		return `<section id="${sheet.id}">\n${heading(2, sheet.name)}\n${tableHtml(sheet, rows, labels)}${details}\n</section>`;
	});
	const toc = workbook.sheets
		.map(
			(sheet) =>
				`<li><a href="#${sheet.id}">${escapeHtml(sheet.name)}</a> (${sheet.rows.length} ${labels.rows})</li>`,
		)
		.join("\n");
	const content = [
		heading(1, workbook.title),
		metaLine(workbook, labels),
		workbook.info === "" ? "" : `<section>\n${markdownToHtml(workbook.info)}</section>`,
		`<nav>\n${heading(2, labels.sheets)}\n<ul>\n${toc}\n</ul>\n</nav>`,
		...sections,
	];
	return page(
		workbook.title,
		`<style>\n${STYLE}</style>`,
		content.filter((part) => part !== "").join("\n"),
	);
}

/** Consecutive rows whose HTML fits one page. A single row larger than the limit is its own page. */
function paginate(rows: readonly string[]): string[][] {
	const pages: string[][] = [];
	let current: string[] = [];
	let tokens = 0;
	for (const row of rows) {
		const size = estimateTokens(row);
		if (current.length > 0 && tokens + size > MAX_PAGE_TOKENS) {
			pages.push(current);
			current = [];
			tokens = 0;
		}
		current.push(row);
		tokens += size;
	}
	if (current.length > 0 || pages.length === 0) pages.push(current);
	return pages;
}

type ManifestFile = {
	path: string;
	firstRow: string | null;
	lastRow: string | null;
	rows: number;
	estimatedTokens: number;
};

/**
 * The workbook as small linked pages for a zip archive: `index.html`, one or more pages per
 * sheet under `sheets/`, one page per row that has a body under `rows/<sheet-id>/`,
 * `manifest.json`, and `style.css`.
 */
export function workbookToHtmlFiles(workbook: Workbook, lang: HtmlLang): Map<string, string> {
	const labels = LABELS[lang];
	const files = new Map<string, string>();
	const stylesheet = (depth: number) =>
		`<link rel="stylesheet" href="${"../".repeat(depth)}style.css">`;
	files.set("style.css", STYLE);

	const manifestSheets = workbook.sheets.map((sheet) => {
		const rowPages = paginate(
			sheet.rows.map((row) =>
				rowHtml(
					sheet,
					row,
					row.id in sheet.bodies ? `../rows/${sheet.id}/${row.id}.html` : undefined,
				),
			),
		);
		const name = (index: number) =>
			rowPages.length === 1 ? `${sheet.id}.html` : `${sheet.id}-${index + 1}.html`;
		// Which sheet page holds each row, so a row page can link back to it.
		const pageOfRow = new Map<string, string>();
		let position = 0;

		const sheetFiles: ManifestFile[] = rowPages.map((rows, index) => {
			const slice = sheet.rows.slice(position, position + rows.length);
			position += rows.length;
			for (const row of slice) pageOfRow.set(row.id, name(index));
			const nav = [
				`<a href="../index.html">${labels.backToIndex}</a>`,
				index > 0 ? `<a href="${name(index - 1)}">${labels.previous}</a>` : "",
				index < rowPages.length - 1 ? `<a href="${name(index + 1)}">${labels.next}</a>` : "",
				rowPages.length > 1 ? labels.part(index + 1, rowPages.length) : "",
			].filter((part) => part !== "");
			const html = page(
				`${sheet.name} - ${workbook.title}`,
				stylesheet(1),
				[
					`<p class="nav">${nav.join(" · ")}</p>`,
					heading(1, sheet.name),
					tableHtml(sheet, rows, labels),
				].join("\n"),
			);
			const path = `sheets/${name(index)}`;
			files.set(path, html);
			return {
				path,
				firstRow: slice.at(0)?.id ?? null,
				lastRow: slice.at(-1)?.id ?? null,
				rows: slice.length,
				estimatedTokens: estimateTokens(html),
			};
		});

		let bodies = 0;
		for (const row of sheet.rows) {
			const body = sheet.bodies[row.id];
			if (body === undefined) continue;
			bodies += 1;
			const label = rowLabel(sheet, row);
			const fields = sheet.columns
				.map((column) => `<dt>${escapeHtml(column.name)}</dt><dd>${cellHtml(row, column)}</dd>`)
				.join("\n");
			const back = `../../sheets/${pageOfRow.get(row.id) ?? name(0)}#${sheet.id}-${row.id}`;
			files.set(
				`rows/${sheet.id}/${row.id}.html`,
				page(
					`${label} - ${sheet.name}`,
					stylesheet(2),
					[
						`<p class="nav"><a href="${back}">${labels.backToSheet}: ${escapeHtml(sheet.name)}</a></p>`,
						heading(1, label),
						`<dl>\n${fields}\n</dl>`,
						"<hr>",
						bodyToHtml(body, 1),
					].join("\n"),
				),
			);
		}
		return {
			id: sheet.id,
			name: sheet.name,
			rows: sheet.rows.length,
			columns: sheet.columns.map((column) => ({ name: column.name, type: column.type })),
			files: sheetFiles,
			bodies,
			bodyDir: bodies === 0 ? null : `rows/${sheet.id}/`,
		};
	});

	const sheetSections = manifestSheets.map((sheet) => {
		const columns = sheet.columns
			.map((column) => `${escapeHtml(column.name)} (${column.type})`)
			.join(", ");
		const pages = sheet.files
			.map((file) => {
				const range =
					file.firstRow === null || file.lastRow === null
						? labels.empty
						: labels.rowsRange(file.firstRow, file.lastRow, file.rows, file.estimatedTokens);
				return `<li><a href="${file.path}">${file.path}</a>: ${range}</li>`;
			})
			.join("\n");
		const details =
			sheet.bodyDir === null ? "" : `\n<p>${labels.detailPages(sheet.bodies, sheet.bodyDir)}</p>`;
		return `<section>\n${heading(2, sheet.name)}\n<p>${sheet.rows} ${labels.rows}. ${labels.columns}: ${columns}</p>\n<ul>\n${pages}\n</ul>${details}\n</section>`;
	});
	const index = [
		heading(1, workbook.title),
		metaLine(workbook, labels),
		`<p class="meta">${labels.guide}</p>`,
		workbook.info === "" ? "" : `<section>\n${markdownToHtml(workbook.info)}</section>`,
		...sheetSections,
	];
	files.set(
		"index.html",
		page(workbook.title, stylesheet(0), index.filter((part) => part !== "").join("\n")),
	);

	const manifest = {
		format: 1,
		id: workbook.id,
		title: workbook.title,
		rev: workbook.rev,
		updatedAt: workbook.updatedAt,
		index: "index.html",
		sheets: manifestSheets,
	};
	files.set("manifest.json", `${JSON.stringify(manifest, null, "\t")}\n`);
	return files;
}
