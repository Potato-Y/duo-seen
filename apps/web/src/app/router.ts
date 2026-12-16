import {
	type RowId,
	RowIdSchema,
	type SheetId,
	SheetIdSchema,
	type WorkbookId,
	WorkbookIdSchema,
} from "@duo-seen/core";

/** A row shown as a page of its own, at `/w/:workbookId/r/:sheetId/:rowId`. */
export type RowRoute = { readonly sheetId: SheetId; readonly rowId: RowId };

export type Route =
	| { readonly page: "list" }
	| { readonly page: "workbook"; readonly id: WorkbookId; readonly row: RowRoute | null }
	| { readonly page: "settings" }
	| { readonly page: "trash" }
	| { readonly page: "missing" };

const WORKBOOK_PATH = /^\/w\/([^/]+)(?:\/r\/([^/]+)\/([^/]+))?\/?$/;

export function matchRoute(pathname: string): Route {
	if (pathname === "/") return { page: "list" };
	if (pathname === "/settings" || pathname === "/settings/") return { page: "settings" };
	if (pathname === "/trash" || pathname === "/trash/") return { page: "trash" };
	const match = WORKBOOK_PATH.exec(pathname);
	if (match?.[1] === undefined) return { page: "missing" };
	let decoded: string;
	try {
		decoded = decodeURIComponent(match[1]).normalize("NFC");
	} catch {
		return { page: "missing" };
	}
	const id = WorkbookIdSchema.safeParse(decoded);
	if (!id.success) return { page: "missing" };
	if (match[2] === undefined) return { page: "workbook", id: id.data, row: null };
	const sheetId = SheetIdSchema.safeParse(match[2]);
	const rowId = RowIdSchema.safeParse(match[3]);
	return sheetId.success && rowId.success
		? { page: "workbook", id: id.data, row: { sheetId: sheetId.data, rowId: rowId.data } }
		: { page: "missing" };
}
