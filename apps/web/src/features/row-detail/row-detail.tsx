import {
	type CellInput,
	findRow,
	findSheet,
	type RowId,
	rowLabel,
	type SheetId,
} from "@duo-seen/core";
import { ArrowLeft, Trash2 } from "lucide-react";
import { useState } from "react";
import { m } from "../../shared/messages.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { ColumnTypeIcon } from "../grid/index.ts";
import { useWorkbookState, useWrite } from "../workbook/index.ts";
import { BodySection } from "./body-section.tsx";
import { FieldEditor } from "./field-editor.tsx";

type RowDetailProps = { sheetId: SheetId; rowId: RowId; onBack(): void };

/** The right panel for one row: its cells as a form, and its body. */
export function RowDetail({ sheetId, rowId, onBack }: RowDetailProps) {
	const { workbook } = useWorkbookState();
	const write = useWrite();
	const [deleting, setDeleting] = useState(false);
	const sheet = findSheet(workbook, sheetId);
	const row = sheet === undefined ? undefined : findRow(sheet, rowId);

	const header = (title: string, canDelete: boolean) => (
		<div className="flex h-11 shrink-0 items-center gap-1 border-b border-neutral-200 px-2">
			<IconButton label={m.backToTimeline} onClick={onBack}>
				<ArrowLeft size={16} />
			</IconButton>
			<h2 className="min-w-0 flex-1 truncate font-semibold text-neutral-900">{title}</h2>
			{canDelete && (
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
			<div className="flex-1 overflow-y-auto p-4">
				<dl className="grid grid-cols-[minmax(5rem,8rem)_1fr] items-start gap-x-3 gap-y-1">
					{sheet.columns.map((column) => (
						<div key={column.id} className="contents">
							<dt className="flex min-h-8 items-center gap-1.5 text-neutral-500">
								<ColumnTypeIcon type={column.type} />
								<span className="truncate">{column.name}</span>
							</dt>
							<dd className="min-w-0">
								<FieldEditor
									column={column}
									value={row.cells[column.id]}
									onCommit={(input: CellInput) =>
										void write([
											{ op: "row.update", sheetId, rowId, cells: { [column.id]: input } },
										])
									}
								/>
							</dd>
						</div>
					))}
				</dl>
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
