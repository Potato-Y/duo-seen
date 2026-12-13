import { findSheet, type RowId, type SheetId } from "@duo-seen/core";
import { useCallback, useState } from "react";
import { SheetGrid } from "../features/grid/index.ts";
import { RowDetail, RowPage } from "../features/row-detail/index.ts";
import { Timeline } from "../features/timeline/index.ts";
import {
	InfoArea,
	SheetTabs,
	useWorkbookState,
	WorkbookHeader,
} from "../features/workbook/index.ts";
import { m } from "../shared/messages.ts";
import { Drawer } from "../shared/ui/drawer.tsx";
import { useMediaQuery } from "../shared/use-media-query.ts";
import type { RowRoute } from "./router.ts";

type Panel =
	| { readonly kind: "timeline" }
	| { readonly kind: "row"; readonly sheetId: SheetId; readonly rowId: RowId };

type WorkbookViewProps = { row: RowRoute | null; libraryOpen: boolean; onToggleLibrary(): void };

/**
 * The workbook page: header, info, sheet tabs, the grid, and the right panel. With `row`, the
 * middle shows that row as a page instead of the table.
 */
export function WorkbookView({ row, libraryOpen, onToggleLibrary }: WorkbookViewProps) {
	const { workbook } = useWorkbookState();
	// At 1280px and wider the panel is a column beside the grid. Narrower, it is a drawer.
	const wide = useMediaQuery("(min-width: 1280px)");
	const [activeSheetId, setActiveSheetId] = useState<SheetId | undefined>(
		row?.sheetId ?? workbook.sheets[0]?.id,
	);
	const [panel, setPanel] = useState<Panel>({ kind: "timeline" });
	const [columnOpen, setColumnOpen] = useState(true);
	const [drawerOpen, setDrawerOpen] = useState(false);
	const rowKey = row === null ? null : `${row.sheetId}/${row.rowId}`;
	const [shownRowKey, setShownRowKey] = useState(rowKey);
	// Opening a row page from the panel shows the timeline there instead of the same row, closes
	// the drawer, and makes the row's sheet the one that the table shows on the way back.
	if (rowKey !== shownRowKey) {
		setShownRowKey(rowKey);
		setPanel({ kind: "timeline" });
		setDrawerOpen(false);
		if (row !== null) setActiveSheetId(row.sheetId);
	}

	const sheet =
		(activeSheetId === undefined ? undefined : findSheet(workbook, activeSheetId)) ??
		workbook.sheets[0];
	const panelOpen = wide ? columnOpen : drawerOpen;
	const setPanelOpen = wide ? setColumnOpen : setDrawerOpen;

	const openRow = useCallback(
		(rowId: RowId) => {
			if (sheet === undefined) return;
			setPanel({ kind: "row", sheetId: sheet.id, rowId });
			setPanelOpen(true);
		},
		[sheet, setPanelOpen],
	);

	const toggleTimeline = () => {
		if (panelOpen && panel.kind === "row") setPanel({ kind: "timeline" });
		else setPanelOpen(!panelOpen);
	};

	const content =
		panel.kind === "row" ? (
			<RowDetail
				key={`${panel.sheetId}/${panel.rowId}`}
				sheetId={panel.sheetId}
				rowId={panel.rowId}
				onBack={() => setPanel({ kind: "timeline" })}
			/>
		) : (
			<Timeline />
		);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<WorkbookHeader
				activeSheet={sheet}
				timelineOpen={panelOpen && panel.kind === "timeline"}
				onToggleTimeline={toggleTimeline}
				libraryOpen={libraryOpen}
				onToggleLibrary={onToggleLibrary}
			/>
			<div className="flex min-h-0 flex-1">
				<main className="flex min-w-0 flex-1 flex-col">
					{row !== null ? (
						<RowPage key={rowKey} sheetId={row.sheetId} rowId={row.rowId} />
					) : (
						<>
							<InfoArea />
							<SheetTabs activeSheetId={sheet?.id} onSelect={setActiveSheetId} />
							{sheet !== undefined && (
								<SheetGrid key={sheet.id} sheet={sheet} onOpenRow={openRow} />
							)}
						</>
					)}
				</main>
				{wide && columnOpen && (
					<aside
						aria-label={panel.kind === "row" ? m.row : m.timeline}
						className="w-[380px] shrink-0 border-l border-neutral-200"
					>
						{content}
					</aside>
				)}
			</div>
			{!wide && (
				<Drawer
					open={drawerOpen}
					onOpenChange={setDrawerOpen}
					title={panel.kind === "row" ? m.row : m.timeline}
				>
					{content}
				</Drawer>
			)}
		</div>
	);
}
