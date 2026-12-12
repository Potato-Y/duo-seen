import { expect, test } from "vitest";
import { buildScenario, startLog, write } from "./fixtures/scenario.ts";
import { EN_SUMMARY, slugify, summarizeChange, workbookIdFrom } from "./index.ts";

test("a summary names rows, columns, and select options as they were at the time", () => {
	const { changes } = buildScenario();
	const lines = changes.map((change) => summarizeChange(change, EN_SUMMARY));
	expect(lines[0]).toEqual([
		'Created the workbook "Battery makers"',
		'Added the sheet "Companies"',
		'Companies: added the column "Name"',
		'Companies: added the column "Price"',
		'Companies: added the column "Listed"',
		"and 4 more",
	]);
	// New select options that the write created are not listed as separate lines.
	expect(lines[1]).toEqual(["Companies: added 3 rows"]);
	expect(lines[3]).toEqual(['Companies: wrote the body of "LG "Energy", Solution"']);
	expect(lines[2]).toEqual([
		'Companies: updated "삼성SDI" (Price: 100 → 120, Status: Todo → Done)',
	]);
	// Cells that a type change converted are not listed one by one.
	expect(lines[10]).toEqual(['Companies: changed the column "Price"']);
	expect(lines[11]).toEqual(['Companies: updated "LG "Energy", Solution" (Status: Doing → empty)']);
	expect(lines[13]).toEqual(['Companies: deleted the column "Site"']);
	expect(lines[14]).toEqual(['Companies: deleted row "LG "Energy", Solution"']);
});

test("a restore is summarized as one line", () => {
	const log = write(startLog("R"), [{ op: "sheet.add", name: "A" }]);
	const change = log.changes.at(-1);
	if (change === undefined) throw new Error("no change");
	expect(summarizeChange({ ...change, restore: 1 }, EN_SUMMARY)).toEqual(["Restored revision 1"]);
});

test("a workbook id keeps letters of any script and is safe as a folder name", () => {
	expect(slugify("EV Battery / Market: 2026!")).toBe("ev-battery-market-2026");
	expect(workbookIdFrom("전기차 배터리 조사", "3f9k")).toBe("전기차-배터리-조사-3f9k");
	expect(workbookIdFrom("../../etc", "ab12")).toBe("etc-ab12");
	expect(workbookIdFrom("???", "ab12")).toBe("workbook-ab12");
});
