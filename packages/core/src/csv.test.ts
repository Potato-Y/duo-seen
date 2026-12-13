import Papa from "papaparse";
import { expect, test } from "vitest";
import { buildScenario, startLog, write } from "./fixtures/scenario.ts";
import { type Sheet, sheetToCsv, toCsv, unguardFormula } from "./index.ts";

const BOM = String.fromCharCode(0xfeff);

function parse(csv: string): string[][] {
	return Papa.parse<string[]>(csv.replace(BOM, ""), { skipEmptyLines: true }).data;
}

function sheetOf(sheets: readonly Sheet[], index = 0): Sheet {
	const sheet = sheets[index];
	if (sheet === undefined) throw new Error("no sheet");
	return sheet;
}

test("fields with a comma, a quote, a line break, or Korean text survive an independent parser", () => {
	const records = [
		["name", "note"],
		['LG "Energy", Solution', "line one\r\nline two"],
		["삼성SDI", ""],
		[" padded ", "a,b"],
	];
	expect(parse(toCsv(records, { bom: false }))).toEqual(records);
});

test("the output uses CRLF line ends and starts with a byte order mark when asked", () => {
	expect(
		toCsv(
			[
				["a", "b"],
				["1", "2"],
			],
			{ bom: true },
		),
	).toBe(`${BOM}a,b\r\n1,2\r\n`);
});

test("a sheet becomes one header record and one record per row, in the text form of each type", () => {
	const { state } = buildScenario();
	const companies = state.sheets.find((sheet) => sheet.name === "Companies");
	if (companies === undefined) throw new Error("The scenario has no Companies sheet.");
	// The columns and the rows are in the order that the moves of the scenario left.
	expect(parse(sheetToCsv(companies, { rowIds: true, guardFormulas: false }))).toEqual([
		["_id", "Price", "Name", "Listed", "Founded", "Status", "Ranking", "Tags"],
		["r6", "", "BYD", "false", "", "", "", ""],
		["r3", "", "line one\nline two", "false", "", "", "", "ev"],
		["r5", "", "CATL", "false", "", "", "", ""],
		["r1", "120", "삼성SDI", "true", "1970-01-20", "Done", "", "battery"],
	]);
});

test("the export guard marks free text that a spreadsheet would run as a formula", () => {
	let log = startLog("Guard", [
		{
			op: "sheet.add",
			name: "S",
			columns: [
				{ name: "Text", type: "text" },
				{ name: "Number", type: "number" },
			],
		},
	]);
	log = write(log, [
		{ op: "row.add", sheetId: "s1", cells: { c1: "=HYPERLINK(1)", c2: -5 } },
		{ op: "row.add", sheetId: "s1", cells: { c1: "@handle", c2: 3 } },
		{ op: "row.add", sheetId: "s1", cells: { c1: "plain", c2: 0 } },
	]);
	const sheet = sheetOf(log.state.sheets);
	expect(parse(sheetToCsv(sheet, { rowIds: false, guardFormulas: true }))).toEqual([
		["Text", "Number"],
		["'=HYPERLINK(1)", "-5"],
		["'@handle", "3"],
		["plain", "0"],
	]);
	// The snapshot keeps the exact text.
	expect(parse(sheetToCsv(sheet, { rowIds: false, guardFormulas: false }))[1]).toEqual([
		"=HYPERLINK(1)",
		"-5",
	]);
});

test("the export guard also marks a column name that looks like a formula", () => {
	const log = startLog("Header", [
		{ op: "sheet.add", name: "S", columns: [{ name: "=HYPERLINK(1)", type: "text" }] },
	]);
	const sheet = sheetOf(log.state.sheets);
	expect(parse(sheetToCsv(sheet, { rowIds: false, guardFormulas: true }))).toEqual([
		["'=HYPERLINK(1)"],
	]);
	expect(parse(sheetToCsv(sheet, { rowIds: true, guardFormulas: false }))).toEqual([
		["_id", "=HYPERLINK(1)"],
	]);
});

test("unguardFormula takes away the guard and nothing else", () => {
	expect(unguardFormula("'=1+1")).toBe("=1+1");
	expect(unguardFormula("'@name")).toBe("@name");
	expect(unguardFormula("'quoted'")).toBe("'quoted'");
	expect(unguardFormula("=1+1")).toBe("=1+1");
});
