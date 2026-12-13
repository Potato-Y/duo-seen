import { expect, test } from "vitest";
import { startLog, write } from "./fixtures/scenario.ts";
import { type CellInput, type ColumnType, DomainError, type Sheet } from "./index.ts";

function sheetWith(type: ColumnType, options?: string[]) {
	return startLog("Types", [
		{
			op: "sheet.add",
			name: "S",
			columns: [
				{ name: "Name", type: "text" },
				options === undefined ? { name: "Value", type } : { name: "Value", type, options },
			],
		},
	]);
}

function stored(type: ColumnType, input: CellInput) {
	const log = write(sheetWith(type), [{ op: "row.add", sheetId: "s1", cells: { c2: input } }]);
	return log.state.sheets[0]?.rows[0]?.cells.c2;
}

function codeOf(run: () => unknown): string {
	try {
		run();
	} catch (error) {
		if (error instanceof DomainError) return error.code;
		throw error;
	}
	return "no error";
}

function first(sheets: readonly Sheet[]): Sheet {
	const sheet = sheets[0];
	if (sheet === undefined) throw new Error("no sheet");
	return sheet;
}

test("each column type stores its valid inputs", () => {
	expect(stored("text", "  keep spaces ")).toBe("  keep spaces ");
	expect(stored("number", "250.5")).toBe(250.5);
	expect(stored("number", 3)).toBe(3);
	expect(stored("checkbox", "yes")).toBe(true);
	expect(stored("checkbox", false)).toBe(false);
	expect(stored("date", "2024-02-29")).toBe("2024-02-29");
	expect(stored("url", "https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
	expect(stored("select", "New")).toBe("o1");
	expect(stored("multi_select", "a, b")).toEqual(["o1", "o2"]);
	expect(stored("multi_select", ["a", "a"])).toEqual(["o1"]);
});

test("an empty input leaves the cell empty", () => {
	for (const type of ["text", "number", "date", "url", "select", "multi_select"] as const) {
		expect(stored(type, ""), type).toBeUndefined();
		expect(stored(type, null), type).toBeUndefined();
	}
});

test("each column type rejects input that it cannot hold", () => {
	const add = (type: ColumnType, input: CellInput) =>
		codeOf(() => write(sheetWith(type), [{ op: "row.add", sheetId: "s1", cells: { c2: input } }]));
	expect(add("number", "12abc")).toBe("invalid_input");
	expect(add("number", true)).toBe("invalid_input");
	expect(add("checkbox", "maybe")).toBe("invalid_input");
	expect(add("date", "2023-02-29")).toBe("invalid_input");
	expect(add("date", "13/12/2026")).toBe("invalid_input");
	expect(add("url", "javascript:alert(1)")).toBe("invalid_input");
	expect(add("url", "example.com")).toBe("invalid_input");
	expect(add("select", ["a", "b"])).toBe("invalid_input");
	expect(add("text", ["a"])).toBe("invalid_input");
});

test("a select input reuses an existing option without regard to case", () => {
	const log = write(sheetWith("select", ["Todo", "Done"]), [
		{ op: "row.add", sheetId: "s1", cells: { c2: "todo" } },
		{ op: "row.add", sheetId: "s1", cells: { c2: "Doing" } },
	]);
	const sheet = first(log.state.sheets);
	expect(sheet.columns[1]?.options?.map((option) => option.name)).toEqual([
		"Todo",
		"Done",
		"Doing",
	]);
	expect(sheet.rows.map((row) => row.cells.c2)).toEqual(["o1", "o3"]);
});

test("a write that changes nothing produces no change", () => {
	let log = write(sheetWith("number"), [{ op: "row.add", sheetId: "s1", cells: { c2: 1 } }]);
	const before = log;
	log = write(log, [{ op: "row.update", sheetId: "s1", rowId: "r1", cells: { c2: "1" } }]);
	expect(log).toBe(before);
});

test("an update records the previous value of each changed cell", () => {
	let log = write(sheetWith("number"), [
		{ op: "row.add", sheetId: "s1", cells: { c1: "a", c2: 1 } },
	]);
	log = write(log, [
		{ op: "row.update", sheetId: "s1", rowId: "r1", cells: { c1: "a", c2: null } },
	]);
	expect(log.changes.at(-1)?.ops).toEqual([
		{ op: "row.update", sheetId: "s1", rowId: "r1", set: { c2: null }, prev: { c2: 1 } },
	]);
});

test("a type change converts each cell through its text form and clears what does not fit", () => {
	let log = write(sheetWith("text"), [
		{ op: "row.add", sheetId: "s1", cells: { c2: "42" } },
		{ op: "row.add", sheetId: "s1", cells: { c2: "not a number" } },
	]);
	log = write(log, [{ op: "column.update", sheetId: "s1", columnId: "c2", type: "number" }]);
	expect(first(log.state.sheets).rows.map((row) => row.cells.c2)).toEqual([42, undefined]);
	// Every converted cell is its own explicit operation, so replay does not depend on this code.
	expect(log.changes.at(-1)?.ops.map((op) => op.op)).toEqual([
		"column.update",
		"row.update",
		"row.update",
	]);
});

test("a column that stops being a select type loses its options", () => {
	let log = write(sheetWith("select", ["A"]), [
		{ op: "row.add", sheetId: "s1", cells: { c2: "A" } },
	]);
	log = write(log, [{ op: "column.update", sheetId: "s1", columnId: "c2", type: "text" }]);
	const sheet = first(log.state.sheets);
	expect(sheet.columns[1]).toEqual({ id: "c2", name: "Value", type: "text" });
	expect(sheet.rows[0]?.cells.c2).toBe("A");
});

test("removing an option clears it from the cells, and its id is not reused", () => {
	let log = write(sheetWith("multi_select", ["A", "B"]), [
		{ op: "row.add", sheetId: "s1", cells: { c2: ["A", "B"] } },
		{ op: "row.add", sheetId: "s1", cells: { c2: ["B"] } },
	]);
	log = write(log, [
		{
			op: "column.update",
			sheetId: "s1",
			columnId: "c2",
			options: [{ id: "o1", name: "A" }, { name: "C" }],
		},
	]);
	const sheet = first(log.state.sheets);
	expect(sheet.columns[1]?.options).toEqual([
		{ id: "o1", name: "A" },
		{ id: "o3", name: "C" },
	]);
	expect(sheet.rows.map((row) => row.cells.c2)).toEqual([["o1"], undefined]);
});

test("names must be unique without regard to case, and a column name cannot start with an underscore", () => {
	const log = sheetWith("text");
	expect(codeOf(() => write(log, [{ op: "sheet.add", name: "s" }]))).toBe("conflict");
	expect(
		codeOf(() => write(log, [{ op: "column.add", sheetId: "s1", name: "VALUE", type: "text" }])),
	).toBe("conflict");
	expect(
		codeOf(() => write(log, [{ op: "column.add", sheetId: "s1", name: "_id", type: "text" }])),
	).toBe("invalid_input");
});

test("an unknown sheet, column, or row is reported as not found", () => {
	const log = sheetWith("text");
	expect(codeOf(() => write(log, [{ op: "row.add", sheetId: "s9" }]))).toBe("not_found");
	expect(codeOf(() => write(log, [{ op: "row.add", sheetId: "s1", cells: { c9: "x" } }]))).toBe(
		"not_found",
	);
	expect(codeOf(() => write(log, [{ op: "row.delete", sheetId: "s1", rowId: "r9" }]))).toBe(
		"not_found",
	);
	expect(codeOf(() => write(log, [{ op: "change.annotate", rev: 99, reason: "x" }]))).toBe(
		"not_found",
	);
});

test("a failed input leaves no partial change", () => {
	const log = sheetWith("number");
	expect(
		codeOf(() =>
			write(log, [
				{ op: "row.add", sheetId: "s1", cells: { c2: 1 } },
				{ op: "row.add", sheetId: "s1", cells: { c2: "bad" } },
			]),
		),
	).toBe("invalid_input");
	expect(first(log.state.sheets).rows).toEqual([]);
});

test("a change records the names of what it touches, as they were at the time", () => {
	let log = write(sheetWith("select", ["Todo"]), [
		{ op: "row.add", sheetId: "s1", cells: { c1: "Acme", c2: "Todo" } },
	]);
	log = write(log, [{ op: "row.update", sheetId: "s1", rowId: "r1", cells: { c2: "Done" } }]);
	expect(log.changes.at(-1)?.names).toEqual({
		s1: "S",
		r1: "Acme",
		c2: "Value",
		"c2/o1": "Todo",
		"c2/o2": "Done",
	});
	log = write(log, [{ op: "column.delete", sheetId: "s1", columnId: "c2" }]);
	expect(log.changes.at(-1)?.names.c2).toBe("Value");
});

test("a conversion to a select type allocates option ids that were never used", () => {
	let log = startLog("Ids", [
		{
			op: "sheet.add",
			name: "S",
			columns: [
				{ name: "Status", type: "select", options: ["A", "B"] },
				{ name: "Kind", type: "text" },
			],
		},
	]);
	log = write(log, [{ op: "row.add", sheetId: "s1", cells: { c2: "X" } }]);
	log = write(log, [{ op: "column.update", sheetId: "s1", columnId: "c2", type: "select" }]);
	expect(first(log.state.sheets).columns[1]?.options).toEqual([{ id: "o3", name: "X" }]);
	expect(log.state.next.option).toBe(4);
});

test("an option id cannot appear twice in the option list of a column", () => {
	const log = sheetWith("select", ["A", "B"]);
	const options = [
		{ id: "o1", name: "A" },
		{ id: "o1", name: "Copy" },
	];
	expect(
		codeOf(() => write(log, [{ op: "column.update", sheetId: "s1", columnId: "c2", options }])),
	).toBe("invalid_input");
});

test("a column moves to follow another column, or to the front", () => {
	let log = startLog("Order", [
		{
			op: "sheet.add",
			name: "S",
			columns: [
				{ name: "A", type: "text" },
				{ name: "B", type: "text" },
				{ name: "C", type: "text" },
			],
		},
	]);
	const order = () => first(log.state.sheets).columns.map((column) => column.name);
	log = write(log, [{ op: "column.move", sheetId: "s1", columnId: "c1", after: "c3" }]);
	expect(order()).toEqual(["B", "C", "A"]);
	log = write(log, [{ op: "column.move", sheetId: "s1", columnId: "c3", after: null }]);
	expect(order()).toEqual(["C", "B", "A"]);
	// The cells stay with their column.
	log = write(log, [{ op: "row.add", sheetId: "s1", cells: { c1: "a", c2: "b", c3: "c" } }]);
	log = write(log, [{ op: "column.move", sheetId: "s1", columnId: "c2", after: "c1" }]);
	expect(order()).toEqual(["C", "A", "B"]);
	expect(first(log.state.sheets).rows[0]?.cells).toEqual({ c1: "a", c2: "b", c3: "c" });
});

test("a sheet moves to follow another sheet, or to the front", () => {
	let log = startLog("Sheets", [
		{ op: "sheet.add", name: "One" },
		{ op: "sheet.add", name: "Two" },
		{ op: "sheet.add", name: "Three" },
	]);
	const order = () => log.state.sheets.map((sheet) => sheet.name);
	log = write(log, [{ op: "sheet.move", sheetId: "s3", after: null }]);
	expect(order()).toEqual(["Three", "One", "Two"]);
	log = write(log, [{ op: "sheet.move", sheetId: "s3", after: "s2" }]);
	expect(order()).toEqual(["One", "Two", "Three"]);
});

test("a move to the place where the item already is produces no change", () => {
	const log = startLog("Same", [
		{
			op: "sheet.add",
			name: "S",
			columns: [
				{ name: "A", type: "text" },
				{ name: "B", type: "text" },
			],
		},
		{ op: "sheet.add", name: "T" },
	]);
	expect(write(log, [{ op: "column.move", sheetId: "s1", columnId: "c2", after: "c1" }])).toBe(log);
	expect(write(log, [{ op: "column.move", sheetId: "s1", columnId: "c1", after: null }])).toBe(log);
	expect(write(log, [{ op: "sheet.move", sheetId: "s2", after: "s1" }])).toBe(log);
});

test("a move after itself or after an unknown item is refused", () => {
	const log = startLog("Bad", [
		{ op: "sheet.add", name: "S", columns: [{ name: "A", type: "text" }] },
	]);
	const move = (after: "c1" | "c9") =>
		codeOf(() => write(log, [{ op: "column.move", sheetId: "s1", columnId: "c1", after }]));
	expect(move("c1")).toBe("invalid_input");
	expect(move("c9")).toBe("not_found");
	expect(codeOf(() => write(log, [{ op: "sheet.move", sheetId: "s1", after: "s1" }]))).toBe(
		"invalid_input",
	);
	expect(codeOf(() => write(log, [{ op: "sheet.move", sheetId: "s9", after: null }]))).toBe(
		"not_found",
	);
});

test("a row moves to follow another row, or to the front, and keeps its cells and body", () => {
	let log = startLog("Rows", [
		{ op: "sheet.add", name: "S", columns: [{ name: "A", type: "text" }] },
	]);
	const body = { root: "t", elements: { t: { type: "Text", props: { text: "kept" } } } };
	log = write(log, [
		{ op: "row.add", sheetId: "s1", cells: { c1: "one" }, body },
		{ op: "row.add", sheetId: "s1", cells: { c1: "two" } },
		{ op: "row.add", sheetId: "s1", cells: { c1: "three" } },
	]);
	const order = () => first(log.state.sheets).rows.map((row) => row.cells.c1);
	log = write(log, [{ op: "row.move", sheetId: "s1", rowId: "r1", after: "r3" }]);
	expect(order()).toEqual(["two", "three", "one"]);
	log = write(log, [{ op: "row.move", sheetId: "s1", rowId: "r3", after: null }]);
	expect(order()).toEqual(["three", "two", "one"]);
	expect(first(log.state.sheets).bodies).toEqual({ r1: body });
	expect(log.changes.at(-1)?.names).toEqual({ s1: "S", r3: "three" });
});

test("a row move to the same place changes nothing, and a bad target is refused", () => {
	let log = startLog("Rows", [
		{ op: "sheet.add", name: "S", columns: [{ name: "A", type: "text" }] },
	]);
	log = write(log, [
		{ op: "row.add", sheetId: "s1", cells: { c1: "one" } },
		{ op: "row.add", sheetId: "s1", cells: { c1: "two" } },
	]);
	expect(write(log, [{ op: "row.move", sheetId: "s1", rowId: "r2", after: "r1" }])).toBe(log);
	expect(write(log, [{ op: "row.move", sheetId: "s1", rowId: "r1", after: null }])).toBe(log);
	const move = (rowId: "r1" | "r9", after: "r1" | "r9" | null) =>
		codeOf(() => write(log, [{ op: "row.move", sheetId: "s1", rowId, after }]));
	expect(move("r1", "r1")).toBe("invalid_input");
	expect(move("r1", "r9")).toBe("not_found");
	expect(move("r9", null)).toBe("not_found");
});
