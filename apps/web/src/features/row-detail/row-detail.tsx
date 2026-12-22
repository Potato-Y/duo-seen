import { findRow, findSheet, type RowId, rowLabel, type SheetId } from "@duo-seen/core";
import { ArrowDown, ArrowLeft, ArrowUp, Expand, Trash2 } from "lucide-react";
import { useState } from "react";
import { m } from "../../shared/messages.ts";
import { moveAfter } from "../../shared/move.ts";
import { Link, rowPath } from "../../shared/navigation.tsx";
import { FOCUS } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { useWorkbookState, useWrite } from "../workbook/index.ts";
import { BodySection } from "./body-section.tsx";
import { RowFields } from "./row-fields.tsx";

type RowDetailProps = { sheetId: SheetId; rowId: RowId; onBack(): void };

/** The right panel for one row: its cells as a form, and its body. */
export function RowDetail({ sheetId, rowId, onBack }: RowDetailProps) {
	const { workbook } = useWorkbookState();
	const write = useWrite();
	const [deleting, setDeleting] = useState(false);
	const sheet = findSheet(workbook, sheetId);
	const row = sheet === undefined ? undefined : findRow(sheet, rowId);
	const ids = sheet?.rows.map((each) => each.id) ?? [];
	const above = ids[ids.indexOf(rowId) - 1];
	const below = ids[ids.indexOf(rowId) + 1];
	const moveRow = (target: RowId) => {
		const after = moveAfter(ids, rowId, target);
		if (after !== undefined) void write([{ op: "row.move", sheetId, rowId, after }]);
	};

	const header = (title: string, exists: boolean) => (
		<div className="flex h-11 shrink-0 items-center gap-1 border-b border-neutral-200 px-2">
			<IconButton label={m.backToTimeline} onClick={onBack}>
				<ArrowLeft size={16} />
			</IconButton>
			<h2 className="min-w-0 flex-1 truncate font-semibold text-neutral-900">{title}</h2>
			{exists && (
				<Link
					href={rowPath(workbook.id, sheetId, rowId)}
					aria-label={m.openRowPage}
					title={m.openRowPage}
					className={`inline-flex size-7 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 ${FOCUS}`}
				>
					<Expand size={14} />
				</Link>
			)}
			{exists && (
				<IconButton
					label={m.moveUp}
					disabled={above === undefined}
					onClick={() => above !== undefined && moveRow(above)}
				>
					<ArrowUp size={14} />
				</IconButton>
			)}
			{exists && (
				<IconButton
					label={m.moveDown}
					disabled={below === undefined}
					onClick={() => below !== undefined && moveRow(below)}
				>
					<ArrowDown size={14} />
				</IconButton>
			)}
			{exists && (
				<IconButton label={m.deleteRow} onClick={() => setDeleting(true)}>
					<Trash2 size={14} />
				</IconButton>
			)}
		</div>
	);

	if (sheet === undefined || row === undefined) {
		return (
			<div className="flex h-full flex-col">
				{header(m.row, false)}
				<p className="p-4 text-neutral-500">{m.rowGone}</p>
			</div>
		);
	}

	const label = rowLabel(sheet, row);
	return (
		<div className="flex h-full flex-col">
			{header(label, true)}
			<div className="relative flex-1 overflow-y-auto p-4">
				<RowFields sheet={sheet} row={row} />
				<hr className="my-4 border-neutral-200" />
				<BodySection sheetId={sheetId} rowId={rowId} body={sheet.bodies[rowId]} />
			</div>
			<ConfirmDialog
				open={deleting}
				onOpenChange={setDeleting}
				title={m.deleteRowTitle(label)}
				description={m.deleteRowBody}
				confirmLabel={m.deleteRow}
				danger
				onConfirm={async () => {
					const change = await write([{ op: "row.delete", sheetId, rowId }]);
					if (change !== undefined) onBack();
				}}
			/>
		</div>
	);
}
