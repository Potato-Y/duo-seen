import type { RowId, SheetId, WorkbookId } from "@duo-seen/core";
import { type ComponentProps, useSyncExternalStore } from "react";

// A small history-API router. `app/router.ts` maps the path to a page.

const NAVIGATE_EVENT = "duo-seen:navigate";

export function navigate(path: string): void {
	window.history.pushState(null, "", path);
	window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

function subscribe(listener: () => void): () => void {
	window.addEventListener("popstate", listener);
	window.addEventListener(NAVIGATE_EVENT, listener);
	return () => {
		window.removeEventListener("popstate", listener);
		window.removeEventListener(NAVIGATE_EVENT, listener);
	};
}

export function usePathname(): string {
	return useSyncExternalStore(subscribe, () => window.location.pathname);
}

export function workbookPath(id: WorkbookId): string {
	return `/w/${encodeURIComponent(id)}`;
}

/** The page of one row. `app/router.ts` reads it back. */
export function rowPath(id: WorkbookId, sheetId: SheetId, rowId: RowId): string {
	return `${workbookPath(id)}/r/${sheetId}/${rowId}`;
}

/** An anchor that changes the page without a reload, unless the person asks for a new tab. */
export function Link({ href, onClick, ...rest }: ComponentProps<"a"> & { href: string }) {
	return (
		<a
			href={href}
			onClick={(event) => {
				onClick?.(event);
				if (event.defaultPrevented || event.button !== 0) return;
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
				event.preventDefault();
				navigate(href);
			}}
			{...rest}
		/>
	);
}
