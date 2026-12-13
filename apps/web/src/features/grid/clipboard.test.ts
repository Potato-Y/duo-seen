import { expect, test } from "vitest";
import { parseTsv, toTsv } from "./clipboard.ts";

test("cells with a tab, a line break, or a leading quote come back as they were", () => {
	const records = [
		["plain", "tab\there", 'say "hi"'],
		["two\nlines", '"quoted"', ""],
	];
	expect(parseTsv(toTsv(records))).toEqual(records);
});

test("the line break that a spreadsheet puts at the end adds no row", () => {
	expect(parseTsv("a\tb\r\nc\td\r\n")).toEqual([
		["a", "b"],
		["c", "d"],
	]);
});

test("empty cells and empty rows keep their place", () => {
	expect(parseTsv("a\t\n\n\tb")).toEqual([["a", ""], [""], ["", "b"]]);
	expect(parseTsv("")).toEqual([]);
});

test("a quote that does not close a cell is plain text", () => {
	expect(parseTsv('"open\t"a"b')).toEqual([['"open', '"a"b']]);
});

test("a cell with quotes of its own, which needed none, keeps them", () => {
	expect(parseTsv('"title"\tnext\r\n""\t"a b"')).toEqual([
		['"title"', "next"],
		['""', '"a b"'],
	]);
});

test("a spreadsheet's quoted cell with a line break is one cell", () => {
	expect(parseTsv('"line 1\nline ""2"""\tnext\r\n')).toEqual([['line 1\nline "2"', "next"]]);
});
