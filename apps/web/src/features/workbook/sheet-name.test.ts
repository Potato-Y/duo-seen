import { expect, test } from "vitest";
import { MESSAGES } from "../../shared/messages.ts";
import { unusedSheetName } from "./sheet-name.ts";

const named = (...names: string[]) => names.map((name) => ({ name }));
const { en, ko } = MESSAGES;

test("a new sheet is named in the page language, with N one past the number of sheets", () => {
	expect(unusedSheetName([], en.defaultSheetName)).toBe("Sheet 1");
	expect(unusedSheetName([], ko.defaultSheetName)).toBe("시트 1");
	expect(unusedSheetName(named("제조사", "Sheet 2"), ko.defaultSheetName)).toBe("시트 3");
});

test("a new sheet skips a number that a sheet uses in that language, in any case", () => {
	expect(unusedSheetName(named("sheet 2"), en.defaultSheetName)).toBe("Sheet 3");
	expect(unusedSheetName(named("A", "SHEET 3", "sheet 4"), en.defaultSheetName)).toBe("Sheet 5");
	expect(unusedSheetName(named("시트 2", "Sheet 3"), ko.defaultSheetName)).toBe("시트 3");
});
