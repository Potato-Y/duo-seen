const NEEDS_QUOTES = /[\t\r\n]|^"/;
/** What the inside of a quoted cell has when the quotes were needed. */
const NEEDED_QUOTES = /[\t\r\n]|""/;

/** Tab separated text as spreadsheets put it on the clipboard: a cell with a tab or a line break is in quotes. */
export function toTsv(records: readonly (readonly string[])[]): string {
	return records
		.map((record) =>
			record
				.map((text) => (NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text))
				.join("\t"),
		)
		.join("\r\n");
}

/** Reads tab separated text from the clipboard. The line break that a spreadsheet puts at the end adds no row. */
export function parseTsv(text: string): string[][] {
	const records: string[][] = [];
	let record: string[] = [];
	let at = 0;
	while (at < text.length) {
		let cell = "";
		const close = text[at] === '"' ? closingQuote(text, at) : -1;
		// A spreadsheet puts a cell in quotes only when it has to. A cell such as `"title"`, which
		// needs no quotes, is text that has quotes of its own.
		if (close !== -1 && NEEDED_QUOTES.test(text.slice(at + 1, close))) {
			cell = text.slice(at + 1, close).replaceAll('""', '"');
			at = close + 1;
		} else {
			// Not in quotes, or the quote never closes: the text is taken as it is.
			const end = text.slice(at).search(/[\t\r\n]/);
			cell = end === -1 ? text.slice(at) : text.slice(at, at + end);
			at += cell.length;
		}
		record.push(cell);
		if (text[at] === "\t") {
			at += 1;
			// A tab at the very end still starts a last, empty cell.
			if (at === text.length) record.push("");
			continue;
		}
		at += text.startsWith("\r\n", at) ? 2 : 1;
		records.push(record);
		record = [];
	}
	if (record.length > 0) records.push(record);
	return records;
}

/** The index of the quote that closes the cell starting at `open`: one followed by a tab, a line break, or the end. */
function closingQuote(text: string, open: number): number {
	for (let at = open + 1; at < text.length; at += 1) {
		if (text[at] !== '"') continue;
		if (text[at + 1] === '"') {
			at += 1;
			continue;
		}
		const next = text[at + 1];
		return next === undefined || next === "\t" || next === "\r" || next === "\n" ? at : -1;
	}
	return -1;
}
