import type { Sheet } from "@duo-seen/core";

/** The name of a new sheet, `nameOf(N)`, with the first N whose name no sheet uses in any case. */
export function unusedSheetName(
	sheets: readonly Pick<Sheet, "name">[],
	nameOf: (n: number) => string,
): string {
	const taken = new Set(sheets.map((sheet) => sheet.name.toLowerCase()));
	for (let n = sheets.length + 1; ; n++) {
		const name = nameOf(n);
		if (!taken.has(name.toLowerCase())) return name;
	}
}
