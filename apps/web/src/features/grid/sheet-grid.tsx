import {
	type CellInput,
	type ColumnId,
	ColumnIdSchema,
	type Row,
	type RowId,
	rowLabel,
	type Sheet,
} from "@duo-seen/core";
import { GripVertical, Maximize2, Plus, Trash2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { DataGrid, type Column as GridColumn, Row as GridRowView } from "react-data-grid";
import { m } from "../../shared/messages.ts";
import { moveAfter } from "../../shared/move.ts";
import { BUTTON_GHOST } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { PromptDialog } from "../../shared/ui/prompt-dialog.tsx";
import { flashKey, useWorkbookState, useWrite } from "../workbook/index.ts";
import { AddColumnButton } from "./add-column-button.tsx";
import { CellView } from "./cell-view.tsx";
import type { ColumnDialog } from "./column-dialog.ts";
import { ColumnHeader } from "./column-header.tsx";
import { useColumnWidths } from "./column-widths.ts";
import { GridEditor } from "./grid-editor.tsx";
import { OptionsDialog } from "./options-dialog.tsx";

/** A row as the grid holds it. `draft` is what an open editor has entered so far. */
type GridRow = {
	readonly row: Row;
	readonly draft?: { readonly columnId: ColumnId; readonly input: CellInput };
};

const ROW_HEIGHT = 34;
const DEFAULT_WIDTH = 180;
const OPEN_COLUMN = "_open";

type SheetGridProps = {
	sheet: Sheet;
	onOpenRow(rowId: RowId): void;
};

export function SheetGrid({ sheet, onOpenRow }: SheetGridProps) {
	const { workbook, flashes } = useWorkbookState();
	const write = useWrite();
	const [widths, setWidth] = useColumnWidths(workbook.id, sheet.id);
	const [columnDialog, setColumnDialog] = useState<ColumnDialog>(null);
	const [deleting, setDeleting] = useState<Row | null>(null);
	const [dragged, setDragged] = useState<RowId | null>(null);
	const [over, setOver] = useState<RowId | null>(null);
	const rows = useMemo(() => sheet.rows.map((row): GridRow => ({ row })), [sheet.rows]);
	const rowIds = useMemo(() => sheet.rows.map((row) => row.id), [sheet.rows]);
	const moveColumn = useCallback(
		(columnId: ColumnId, target: ColumnId) => {
			const ids = sheet.columns.map((column) => column.id);
			const after = moveAfter(ids, columnId, target);
			if (after !== undefined)
				void write([{ op: "column.move", sheetId: sheet.id, columnId, after }]);
		},
		[sheet, write],
	);
	const moveRow = (rowId: RowId, target: RowId) => {
		const after = moveAfter(rowIds, rowId, target);
		if (after !== undefined) void write([{ op: "row.move", sheetId: sheet.id, rowId, after }]);
	};
	const endDrag = useCallback(() => {
		setDragged(null);
		setOver(null);
	}, []);

	const columns = useMemo((): GridColumn<GridRow>[] => {
		const writeCell = (rowId: RowId, columnId: ColumnId, input: CellInput) =>
			void write([{ op: "row.update", sheetId: sheet.id, rowId, cells: { [columnId]: input } }]);
		return [
			{
				key: OPEN_COLUMN,
				name: "",
				width: 80,
				minWidth: 80,
				frozen: true,
				resizable: false,
				renderCell: ({ row, tabIndex }) => {
					const label = rowLabel(sheet, row.row);
					return (
						<span className="flex h-full items-center gap-0.5">
							{/* The mouse path. The row panel moves a row by keyboard. */}
							<span
								draggable
								title={m.dragRow}
								aria-hidden
								className="flex h-7 w-4 shrink-0 cursor-grab items-center justify-center text-neutral-400 opacity-0 group-hover/row:opacity-100"
								onDragStart={(event) => {
									event.dataTransfer.effectAllowed = "move";
									// Firefox starts a drag only when it carries data.
									event.dataTransfer.setData("text/plain", label);
									setDragged(row.row.id);
								}}
								onDragEnd={endDrag}
							>
								<GripVertical size={14} />
							</span>
							<IconButton
								label={m.openRow(label)}
								tabIndex={tabIndex}
								onClick={() => onOpenRow(row.row.id)}
							>
								<Maximize2 size={14} />
							</IconButton>
							<IconButton
								label={m.deleteRow}
								tabIndex={tabIndex}
								className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
								onClick={() => setDeleting(row.row)}
							>
								<Trash2 size={14} />
							</IconButton>
						</span>
					);
				},
			},
			...sheet.columns.map(
				(column, index): GridColumn<GridRow> => ({
					key: column.id,
					name: column.name,
					width: widths[column.id] ?? DEFAULT_WIDTH,
					minWidth: 60,
					resizable: true,
					draggable: true,
					renderHeaderCell: () => (
						<ColumnHeader
							column={column}
							left={sheet.columns[index - 1]?.id}
							right={sheet.columns[index + 1]?.id}
							onOpen={setColumnDialog}
							onMove={(target) => moveColumn(column.id, target)}
						/>
					),
					renderCell: ({ row, tabIndex }) => (
						<CellView
							column={column}
							value={row.row.cells[column.id]}
							tabIndex={tabIndex}
							onToggle={(checked) => writeCell(row.row.id, column.id, checked)}
						/>
					),
					// A checkbox toggles in place and has no editor.
					renderEditCell:
						column.type === "checkbox"
							? null
							: ({ row, onRowChange }) => (
									<GridEditor
										column={column}
										value={row.row.cells[column.id]}
										rowHeight={ROW_HEIGHT}
										onChange={(input, commit) =>
											onRowChange({ ...row, draft: { columnId: column.id, input } }, commit)
										}
									/>
								),
					editorOptions: { displayCellContent: true },
					cellClass: (row) =>
						flashes.has(flashKey(sheet.id, row.row.id, column.id)) ? "cell-flash" : undefined,
				}),
			),
		];
	}, [sheet, widths, flashes, write, onOpenRow, moveColumn, endDrag]);

	const dialogColumn = columnDialog?.column;
	return (
		<div
			className="flex min-h-0 flex-1 flex-col"
			onDragStartCapture={(event) => {
				// react-data-grid starts a column drag without data, and Firefox starts no drag without it.
				const { target } = event;
				if (target instanceof Element && target.matches("[role=columnheader][draggable=true]"))
					event.dataTransfer.setData("text/plain", target.textContent ?? "");
			}}
		>
			<div className="flex shrink-0 items-center gap-1 border-b border-neutral-200 px-3 py-1.5">
				<button
					type="button"
					className={BUTTON_GHOST}
					onClick={() => void write([{ op: "row.add", sheetId: sheet.id }])}
					disabled={sheet.columns.length === 0}
				>
					<Plus size={14} />
					{m.newRow}
				</button>
				<AddColumnButton sheetId={sheet.id} />
			</div>
			{sheet.columns.length === 0 ? (
				<p className="px-4 py-8 text-center text-neutral-500">{m.noColumns}</p>
			) : (
				<DataGrid
					className="rdg-light min-h-0 flex-1"
					aria-label={sheet.name}
					columns={columns}
					rows={rows}
					rowHeight={ROW_HEIGHT}
					headerRowHeight={ROW_HEIGHT}
					rowClass={({ row }) => {
						if (dragged === null || row.id !== over)
							return row.id === dragged ? "group/row opacity-50" : "group/row";
						// The dragged row takes this place: after this row from above, before it from below.
						return rowIds.indexOf(dragged) < rowIds.indexOf(row.id)
							? "group/row *:shadow-[inset_0_-2px_0_var(--color-blue-500)]"
							: "group/row *:shadow-[inset_0_2px_0_var(--color-blue-500)]";
					}}
					getRowKey={(row) => row.row.id}
					onRowsChange={(changed, { indexes }) => {
						for (const index of indexes) {
							const draft = changed[index]?.draft;
							const rowId = changed[index]?.row.id;
							if (draft === undefined || rowId === undefined) continue;
							void write([
								{
									op: "row.update",
									sheetId: sheet.id,
									rowId,
									cells: { [draft.columnId]: draft.input },
								},
							]);
						}
					}}
					onColumnResize={(column, width) => {
						const columnId = ColumnIdSchema.safeParse(column.key);
						if (columnId.success) setWidth(columnId.data, width);
					}}
					onColumnsReorder={(sourceKey, targetKey) => {
						const source = ColumnIdSchema.safeParse(sourceKey);
						const target = ColumnIdSchema.safeParse(targetKey);
						if (source.success && target.success) moveColumn(source.data, target.data);
					}}
					renderers={{
						noRowsFallback: (
							<p className="col-span-full px-4 py-6 text-center text-neutral-400">{m.noRows}</p>
						),
						// Drop handlers only during a row drag, so the memoized rows stay unchanged otherwise.
						renderRow: (key, props) => {
							const target = props.row.row.id;
							if (dragged === null || dragged === target)
								return <GridRowView key={key} {...props} />;
							return (
								<GridRowView
									key={key}
									{...props}
									onDragOver={(event) => {
										event.preventDefault();
										setOver(target);
									}}
									onDragLeave={(event) => {
										const to = event.relatedTarget;
										if (!(to instanceof Node && event.currentTarget.contains(to)))
											setOver((current) => (current === target ? null : current));
									}}
									onDrop={(event) => {
										event.preventDefault();
										moveRow(dragged, target);
										endDrag();
									}}
								/>
							);
						},
					}}
				/>
			)}

			<PromptDialog
				open={columnDialog?.kind === "rename"}
				onOpenChange={(open) => !open && setColumnDialog(null)}
				title={m.renameColumn}
				label={m.columnName}
				initial={dialogColumn?.name ?? ""}
				onSubmit={(name) => {
					if (dialogColumn !== undefined && name !== dialogColumn.name) {
						void write([
							{ op: "column.update", sheetId: sheet.id, columnId: dialogColumn.id, name },
						]);
					}
				}}
			/>
			<ConfirmDialog
				open={columnDialog?.kind === "type"}
				onOpenChange={(open) => !open && setColumnDialog(null)}
				title={
					columnDialog?.kind === "type"
						? m.changeTypeTitle(columnDialog.column.name, m.columnTypes[columnDialog.type])
						: ""
				}
				description={m.changeTypeBody}
				confirmLabel={m.changeType}
				onConfirm={() => {
					if (columnDialog?.kind !== "type") return;
					void write([
						{
							op: "column.update",
							sheetId: sheet.id,
							columnId: columnDialog.column.id,
							type: columnDialog.type,
						},
					]);
				}}
			/>
			{columnDialog?.kind === "options" && (
				<OptionsDialog
					column={columnDialog.column}
					onClose={() => setColumnDialog(null)}
					onSave={(options) =>
						void write([
							{ op: "column.update", sheetId: sheet.id, columnId: columnDialog.column.id, options },
						])
					}
				/>
			)}
			<ConfirmDialog
				open={columnDialog?.kind === "delete"}
				onOpenChange={(open) => !open && setColumnDialog(null)}
				title={m.deleteColumnTitle(dialogColumn?.name ?? "")}
				description={m.deleteColumnBody}
				confirmLabel={m.deleteColumn}
				danger
				onConfirm={() => {
					if (dialogColumn === undefined) return;
					void write([{ op: "column.delete", sheetId: sheet.id, columnId: dialogColumn.id }]);
				}}
			/>
			<ConfirmDialog
				open={deleting !== null}
				onOpenChange={(open) => !open && setDeleting(null)}
				title={m.deleteRowTitle(deleting === null ? "" : rowLabel(sheet, deleting))}
				description={m.deleteRowBody}
				confirmLabel={m.deleteRow}
				danger
				onConfirm={() => {
					if (deleting !== null)
						void write([{ op: "row.delete", sheetId: sheet.id, rowId: deleting.id }]);
				}}
			/>
		</div>
	);
}
