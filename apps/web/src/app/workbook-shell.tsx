import type { WorkbookId } from "@duo-seen/core";
import { Menu } from "lucide-react";
import { useState } from "react";
import { LibraryTree } from "../features/library/index.ts";
import { AppMenu } from "../features/settings/index.ts";
import { APP_NAME, m } from "../shared/messages.ts";
import { Link } from "../shared/navigation.tsx";
import { BUTTON_GHOST, FOCUS } from "../shared/ui/classes.ts";
import { Drawer } from "../shared/ui/drawer.tsx";
import { useMediaQuery } from "../shared/use-media-query.ts";
import { useStoredState } from "../shared/use-stored-state.ts";
import type { RowRoute } from "./router.ts";
import { WorkbookPage } from "./workbook-page.tsx";

const LIBRARY_OPEN_KEY = "duo-seen:library-open";

/**
 * The library on the left of a workbook page. It stays mounted when the person opens another
 * workbook, so the tree keeps its scroll position while the next workbook loads.
 */
export function WorkbookShell({ id, row }: { id: WorkbookId; row: RowRoute | null }) {
	// At 1024px and wider the library is a column beside the page. Narrower, it is a drawer.
	const wide = useMediaQuery("(min-width: 1024px)");
	const [columnOpen, setColumnOpen] = useStoredState(
		LIBRARY_OPEN_KEY,
		(stored) => stored !== false,
	);
	const [drawerOpen, setDrawerOpen] = useState(false);
	const [shownId, setShownId] = useState(id);
	// The drawer closes once the person picks a workbook in it.
	if (id !== shownId) {
		setShownId(id);
		setDrawerOpen(false);
	}
	const library = (
		<>
			<div className="min-h-0 flex-1 overflow-y-auto p-2">
				<LibraryTree
					currentId={id}
					heading={
						<Link
							href="/"
							className={`truncate rounded-md px-1.5 py-1 text-sm font-semibold text-neutral-900 hover:bg-neutral-100 ${FOCUS}`}
						>
							{APP_NAME}
						</Link>
					}
				/>
			</div>
			<div className="shrink-0 border-t border-neutral-200 p-2">
				<AppMenu
					align="start"
					trigger={
						<button type="button" className={`${BUTTON_GHOST} w-full`}>
							<Menu size={14} aria-hidden />
							{m.menu}
						</button>
					}
				/>
			</div>
		</>
	);

	return (
		<div className="flex h-dvh">
			{wide && columnOpen && (
				<nav
					aria-label={m.workbooks}
					className="flex w-60 shrink-0 flex-col border-r border-neutral-200 bg-neutral-50"
				>
					{library}
				</nav>
			)}
			<div className="flex min-w-0 flex-1 flex-col">
				<WorkbookPage
					key={id}
					id={id}
					row={row}
					libraryOpen={wide ? columnOpen : drawerOpen}
					onToggleLibrary={() => (wide ? setColumnOpen(!columnOpen) : setDrawerOpen(!drawerOpen))}
				/>
			</div>
			{!wide && (
				<Drawer side="left" open={drawerOpen} onOpenChange={setDrawerOpen} title={m.workbooks}>
					<nav aria-label={m.workbooks} className="flex h-full flex-col">
						{library}
					</nav>
				</Drawer>
			)}
		</div>
	);
}
