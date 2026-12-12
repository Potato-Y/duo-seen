import { type WorkbookId, WorkbookIdSchema } from "@duo-seen/core";

export type Route =
	| { readonly page: "list" }
	| { readonly page: "workbook"; readonly id: WorkbookId }
	| { readonly page: "missing" };

const WORKBOOK_PATH = /^\/w\/([^/]+)\/?$/;

export function matchRoute(pathname: string): Route {
	if (pathname === "/") return { page: "list" };
	const match = WORKBOOK_PATH.exec(pathname);
	if (match?.[1] === undefined) return { page: "missing" };
	let decoded: string;
	try {
		decoded = decodeURIComponent(match[1]).normalize("NFC");
	} catch {
		return { page: "missing" };
	}
	const id = WorkbookIdSchema.safeParse(decoded);
	return id.success ? { page: "workbook", id: id.data } : { page: "missing" };
}
