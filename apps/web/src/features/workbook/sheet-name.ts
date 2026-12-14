import type { Sheet } from "@duo-seen/core";

/** The name of a new sheet: `Sheet N` in every language, with the first N that no sheet uses in any case. */
export function unusedSheetName(sheets: readonly Pick<Sheet, "name">[]): string {
	const taken = new Set(sheets.map((sheet) => sheet.name.toLowerCase()));
	for (let n = sheets.length + 1; ; n++) {
		const name = `Sheet ${n}`;
		if (!taken.has(name.toLowerCase())) return name;
	}
}
