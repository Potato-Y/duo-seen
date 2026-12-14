import { expect, test } from "vitest";
import { unusedSheetName } from "./sheet-name.ts";

const named = (...names: string[]) => names.map((name) => ({ name }));

test("a new sheet is named Sheet N, with N one past the number of sheets", () => {
	expect(unusedSheetName([])).toBe("Sheet 1");
	expect(unusedSheetName(named("제조사", "시트 2"))).toBe("Sheet 3");
});

test("a new sheet skips a number that a sheet uses in any case", () => {
	expect(unusedSheetName(named("sheet 2"))).toBe("Sheet 3");
	expect(unusedSheetName(named("A", "SHEET 3", "sheet 4"))).toBe("Sheet 5");
});
