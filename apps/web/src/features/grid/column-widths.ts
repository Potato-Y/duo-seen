import type { ColumnId, SheetId, WorkbookId } from "@duo-seen/core";
import { useCallback, useState } from "react";

// Column widths belong to this browser, not to the workbook.

type Widths = Readonly<Record<string, number>>;

function storageKey(workbookId: WorkbookId, sheetId: SheetId): string {
	return `duo-seen:widths:${workbookId}:${sheetId}`;
}

function read(key: string): Widths {
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
		if (typeof parsed !== "object" || parsed === null) return {};
		return Object.fromEntries(
			Object.entries(parsed).filter(
				(entry): entry is [string, number] => typeof entry[1] === "number",
			),
		);
	} catch {
		return {};
	}
}

export function useColumnWidths(
	workbookId: WorkbookId,
	sheetId: SheetId,
): [Widths, (columnId: ColumnId, width: number) => void] {
	const key = storageKey(workbookId, sheetId);
	const [widths, setWidths] = useState(() => read(key));
	const setWidth = useCallback(
		(columnId: ColumnId, width: number) => {
			setWidths((current) => {
				const next = { ...current, [columnId]: Math.round(width) };
				try {
					localStorage.setItem(key, JSON.stringify(next));
				} catch {
					// Storage is full or disabled. The width still applies until the page closes.
				}
				return next;
			});
		},
		[key],
	);
	return [widths, setWidth];
}
