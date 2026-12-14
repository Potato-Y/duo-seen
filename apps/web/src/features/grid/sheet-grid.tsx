import {
	type CellInput,
	type ColumnId,
	ColumnIdSchema,
	type OpInput,
	type Row,
	type RowId,
	rowLabel,
	type Sheet,
} from "@duo-seen/core";
import { Maximize2, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DataGrid, type DataGridHandle, type Column as GridColumn } from "react-data-grid";
import { m } from "../../shared/messages.ts";
import { moveAfter } from "../../shared/move.ts";
import { showToast } from "../../shared/toast.ts";
import { BUTTON_GHOST, FOCUS } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { PromptDialog } from "../../shared/ui/prompt-dialog.tsx";
import { flashKey, useWorkbookState, useWrite } from "../workbook/index.ts";
import { AddColumnButton } from "./add-column-button.tsx";
import { CellView } from "./cell-view.tsx";
import { parseTsv, toTsv } from "./clipboard.ts";
import type { ColumnDialog } from "./column-dialog.ts";
import { ColumnHeader } from "./column-header.tsx";
import { useColumnWidths } from "./column-widths.ts";
import { GridEditor } from "./grid-editor.tsx";
import { OptionsDialog } from "./options-dialog.tsx";
import {
	type Block,
	blockOf,
	blockRecords,
	deleteRowsInputs,
	extended,
	moveRowsInputs,
	pasteInputs,
	type Selection,
} from "./selection.ts";

/** A row as the grid holds it. `draft` is what an open editor has entered so far. */
type GridRow = {
	readonly row: Row;
	readonly draft?: { readonly columnId: ColumnId; readonly input: CellInput };
};

/**
 * What the pressed mouse button does. A press on a row header whose row is selected moves the
 * selected rows once the pointer travels, and is a click on that one row when it does not.
 */
type Press =
	| { readonly kind: "select" }
	| {
			readonly kind: "move";
			readonly rowId: RowId;
			readonly x: number;
			readonly y: number;
			readonly moving: boolean;
	  };

const ROW_HEIGHT = 34;
const DEFAULT_WIDTH = 180;
/** The key of the first grid column: the row header, with the row number and the open button. */
const OPEN_COLUMN = "_open";
/** A press on one of these does its own work and starts no selection. */
const CONTROLS = "button, a, input, textarea, select, [contenteditable=true]";
/** Copy and paste inside one of these is about its own text. */
const TEXT_FIELDS = "input:not([type=checkbox]), textarea, select, [contenteditable=true]";
const ARROWS: Readonly<Record<string, readonly [rows: number, columns: number]>> = {
	ArrowUp: [-1, 0],
	ArrowDown: [1, 0],
	ArrowLeft: [0, -1],
	ArrowRight: [0, 1],
};

/** Where the cell that holds `element` is: its row index, and its column index with the row header as 0. */
function cellAt(element: Element | null): { row: number; column: number } | null {
	const cell = element?.closest("[role=gridcell]");
	const rowIndex = cell?.closest("[role=row]")?.getAttribute("aria-rowindex");
	const columnIndex = cell?.getAttribute("aria-colindex");
	if (rowIndex == null || columnIndex == null) return null;
	// The grid counts from 1, and its header is row 1.
	return { row: Number(rowIndex) - 2, column: Number(columnIndex) - 1 };
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
const FIRST_CELL: Block = { top: 0, bottom: 0, left: 0, right: 0 };

type SheetGridProps = {
	sheet: Sheet;
	onOpenRow(rowId: RowId): void;
};

export function SheetGrid({ sheet, onOpenRow }: SheetGridProps) {
	const { workbook, flashes } = useWorkbookState();
	const write = useWrite();
	const [widths, setWidth] = useColumnWidths(workbook.id, sheet.id);
	const [columnDialog, setColumnDialog] = useState<ColumnDialog>(null);
	/** The rows that the confirm dialog is about to delete. */
	const [deleting, setDeleting] = useState<{
		inputs: OpInput[];
		rowIds: ReadonlySet<RowId>;
		title: string;
	} | null>(null);
	/** The rows of a sent delete, until they are gone. */
	const deleted = useRef<ReadonlySet<RowId> | null>(null);
	const gridRef = useRef<DataGridHandle>(null);
	const [selection, setSelection] = useState<Selection | null>(null);
	const [press, setPress] = useState<Press | null>(null);
	/** The row under the pointer while selected rows move. */
	const [over, setOver] = useState<RowId | null>(null);
	const pointer = useRef({ x: 0, y: 0 });
	/** How many times in a row a drag at the edge has scrolled the grid. */
	const scrolled = useRef(0);
	const rows = useMemo(() => sheet.rows.map((row): GridRow => ({ row })), [sheet.rows]);
	const rowIds = useMemo(() => sheet.rows.map((row) => row.id), [sheet.rows]);
	const block = useMemo(() => blockOf(selection, sheet), [selection, sheet]);
	const selectedRows = useMemo(
		() => new Set(block === null ? [] : rowIds.slice(block.top, block.bottom + 1)),
		[block, rowIds],
	);
	/** Whole rows are selected: their headers show it, and a drag of one of them moves the rows. */
	const wholeRows = selection !== null && selection.kind !== "cells";
	const moving = press?.kind === "move" && press.moving;
	const moveColumn = useCallback(
		(columnId: ColumnId, target: ColumnId) => {
			const ids = sheet.columns.map((column) => column.id);
			const after = moveAfter(ids, columnId, target);
			if (after !== undefined)
				void write([{ op: "column.move", sheetId: sheet.id, columnId, after }]);
		},
		[sheet, write],
	);

	const startPress = (event: React.PointerEvent) => {
		if (event.button !== 0 || !(event.target instanceof Element)) return;
		if (event.target.closest(CONTROLS) !== null) return;
		const at = cellAt(event.target);
		const row = at === null ? undefined : sheet.rows[at.row];
		if (at === null || row === undefined) return;
		pointer.current = { x: event.clientX, y: event.clientY };
		const column = sheet.columns[at.column - 1];
		if (column === undefined) {
			// The row header.
			if (wholeRows && selectedRows.has(row.id) && !event.shiftKey) {
				setPress({
					kind: "move",
					rowId: row.id,
					x: event.clientX,
					y: event.clientY,
					moving: false,
				});
				return;
			}
			const anchor = event.shiftKey && selection?.kind === "rows" ? selection.anchor : row.id;
			setSelection({ kind: "rows", anchor, focus: row.id });
		} else {
			const focus = { rowId: row.id, columnId: column.id };
			const anchor = event.shiftKey && selection?.kind === "cells" ? selection.anchor : focus;
			setSelection({ kind: "cells", anchor, focus });
		}
		setPress({ kind: "select" });
	};

	// The pointer can leave the grid during a press, so the window follows it.
	useEffect(() => {
		if (press === null) return;
		/** The row and the column under the pointer. A pointer outside the cells counts as on the nearest cell. */
		const under = () => {
			const grid = gridRef.current?.element;
			if (grid == null) return null;
			const area = grid.getBoundingClientRect();
			const at = cellAt(
				document.elementFromPoint(
					// The client size leaves out the scroll bars.
					clamp(pointer.current.x, area.left + 1, area.left + grid.clientWidth - 1),
					clamp(pointer.current.y, area.top + ROW_HEIGHT + 1, area.top + grid.clientHeight - 1),
				),
			);
			const row = at === null ? undefined : sheet.rows[at.row];
			if (at === null || row === undefined) return null;
			return { row, index: at.row, column: sheet.columns[Math.max(at.column - 1, 0)] };
		};
		/** Takes the far end of the selection, or the place of the moved rows, to the cell under the pointer. */
		const track = () => {
			const at = under();
			if (at === null) return;
			const { row, column } = at;
			if (press.kind === "move") {
				setOver(row.id);
				return;
			}
			setSelection((current) => {
				if (current?.kind === "rows")
					return current.focus === row.id ? current : { ...current, focus: row.id };
				if (current?.kind !== "cells" || column === undefined) return current;
				const { focus } = current;
				return focus.rowId === row.id && focus.columnId === column.id
					? current
					: { ...current, focus: { rowId: row.id, columnId: column.id } };
			});
		};
		const travelled = (event: PointerEvent) =>
			press.kind === "move" &&
			(press.moving || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4);
		const cancel = () => {
			scrolled.current = 0;
			setPress(null);
			setOver(null);
		};
		const move = (event: PointerEvent) => {
			// The button came up where this page did not see it, as after a switch to another window.
			if ((event.buttons & 1) === 0) {
				cancel();
				return;
			}
			pointer.current = { x: event.clientX, y: event.clientY };
			if (press.kind === "move" && !press.moving) {
				if (travelled(event)) setPress({ ...press, moving: true });
				return;
			}
			track();
		};
		// The release reads the pointer itself: a fast drag ends before the page has drawn its last move.
		const release = (event: PointerEvent) => {
			pointer.current = { x: event.clientX, y: event.clientY };
			if (press.kind === "select") track();
			else if (!travelled(event)) {
				setSelection({ kind: "rows", anchor: press.rowId, focus: press.rowId });
			} else {
				const at = under();
				const inputs = at === null || block === null ? [] : moveRowsInputs(sheet, block, at.index);
				if (inputs.length > 0) void write(inputs);
			}
			cancel();
		};
		// The grid scrolls while the pointer rests at its top or bottom edge, so a drag reaches rows
		// that are out of view. It scrolls faster the longer it goes, and a mouse wheel works as well.
		const timer = window.setInterval(() => {
			const grid = gridRef.current?.element;
			if (grid == null || (press.kind === "move" && !press.moving)) return;
			const area = grid.getBoundingClientRect();
			const { y } = pointer.current;
			const toward = y < area.top + ROW_HEIGHT ? -1 : y > area.bottom - ROW_HEIGHT / 2 ? 1 : 0;
			scrolled.current = toward === 0 ? 0 : scrolled.current + 1;
			const rowsAtOnce = Math.min(1 + Math.floor(scrolled.current / 8), 12);
			if (toward !== 0) grid.scrollBy(0, toward * rowsAtOnce * ROW_HEIGHT);
			track();
		}, 50);
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", release);
		// The browser took the pointer over, as a touch screen does to scroll: nothing moves.
		window.addEventListener("pointercancel", cancel);
		window.addEventListener("blur", cancel);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", release);
			window.removeEventListener("pointercancel", cancel);
			window.removeEventListener("blur", cancel);
		};
	}, [press, sheet, block, write]);

	// A delete takes the focused row header along with its row, and the focus would fall to the page.
	// It goes to the active cell instead, which is now in the row that took the place of the deleted ones.
	useLayoutEffect(() => {
		const gone = deleted.current;
		if (gone === null || sheet.rows.some((row) => gone.has(row.id))) return;
		deleted.current = null;
		const grid = gridRef.current?.element;
		if (grid == null || document.activeElement !== document.body) return;
		(grid.querySelector<HTMLElement>(':scope > [role="row"] > [tabindex="0"]') ?? grid).focus();
	});

	// Copy and paste act on the selection while the focus is in the grid. The browser does not
	// always send these events to the focused cell, so the document listens.
	useEffect(() => {
		// The corner selects every cell of a sheet without rows as well: a paste there adds the rows.
		const pasteAt =
			block ?? (selection?.kind === "all" && sheet.columns.length > 0 ? FIRST_CELL : null);
		const inGrid = () => {
			const focused = document.activeElement;
			return (
				focused !== null &&
				gridRef.current?.element?.contains(focused) === true &&
				!focused.matches(TEXT_FIELDS)
			);
		};
		const copy = (event: ClipboardEvent) => {
			if (block === null || event.clipboardData === null || !inGrid()) return;
			event.clipboardData.setData("text/plain", toTsv(blockRecords(sheet, block)));
			event.preventDefault();
		};
		const paste = (event: ClipboardEvent) => {
			if (pasteAt === null || event.clipboardData === null || !inGrid()) return;
			const records = parseTsv(event.clipboardData.getData("text/plain"));
			if (records.length === 0) return;
			event.preventDefault();
			const { inputs, cut } = pasteInputs(sheet, pasteAt, records);
			if (cut > 0) showToast(m.pasteCut(cut));
			void write(inputs);
		};
		document.addEventListener("copy", copy);
		document.addEventListener("paste", paste);
		return () => {
			document.removeEventListener("copy", copy);
			document.removeEventListener("paste", paste);
		};
	}, [block, selection, sheet, write]);

	const columns = useMemo((): GridColumn<GridRow>[] => {
		const writeCell = (rowId: RowId, columnId: ColumnId, input: CellInput) =>
			void write([{ op: "row.update", sheetId: sheet.id, rowId, cells: { [columnId]: input } }]);
		return [
			{
				key: OPEN_COLUMN,
				name: "",
				width: 62,
				minWidth: 62,
				frozen: true,
				resizable: false,
				// The corner of the grid selects every cell.
				renderHeaderCell: () => (
					<button
						type="button"
						aria-label={m.selectAll}
						title={m.selectAll}
						className={`block h-full w-full hover:bg-neutral-100 ${FOCUS}`}
						onClick={() => setSelection({ kind: "all" })}
					/>
				),
				headerCellClass: "corner",
				// A drag on a row header selects rows, and a drag on selected rows moves them.
				cellClass: (row) =>
					wholeRows && selectedRows.has(row.row.id)
						? "row-header row-header-selected"
						: "row-header",
				renderCell: ({ row, rowIdx, tabIndex }) => {
					const label = rowLabel(sheet, row.row);
					return (
						<span className="flex h-full items-center gap-0.5">
							<span className="min-w-5 shrink-0 text-right text-neutral-400 text-xs tabular-nums">
								{rowIdx + 1}
							</span>
							<IconButton
								label={m.openRow(label)}
								tabIndex={tabIndex}
								onClick={() => onOpenRow(row.row.id)}
							>
								<Maximize2 size={14} />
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
					cellClass: (row) => {
						const selected =
							block !== null &&
							index >= block.left &&
							index <= block.right &&
							selectedRows.has(row.row.id);
						const flash = flashes.has(flashKey(sheet.id, row.row.id, column.id));
						return `${selected ? "cell-selected" : ""} ${flash ? "cell-flash" : ""}`;
					},
				}),
			),
		];
	}, [sheet, widths, flashes, write, onOpenRow, moveColumn, block, selectedRows, wholeRows]);
	const overIndex = over === null ? -1 : rowIds.indexOf(over);

	const dialogColumn = columnDialog?.column;
	return (
		<div
			className={`flex min-h-0 flex-1 flex-col ${moving ? "**:cursor-grabbing" : ""}`}
			onPointerDown={startPress}
			// Capture runs before the grid, which would open the cell editor for these keys.
			onKeyDownCapture={(event) => {
				if (event.key !== "Delete" && event.key !== "Backspace") return;
				const { target } = event;
				// A key in a dialog or an editor comes here too: React sends it along its own tree.
				if (!(target instanceof Element) || target.matches(TEXT_FIELDS)) return;
				if (gridRef.current?.element?.contains(target) !== true || selection === null) return;
				const inputs = deleteRowsInputs(sheet, selection);
				if (inputs.length === 0) return;
				event.preventDefault();
				event.stopPropagation();
				const only = inputs.length === 1 && block !== null ? sheet.rows[block.top] : undefined;
				setDeleting({
					inputs,
					rowIds: selectedRows,
					title:
						only === undefined
							? m.deleteRowsTitle(inputs.length)
							: m.deleteRowTitle(rowLabel(sheet, only)),
				});
			}}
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
					ref={gridRef}
					// A drag across cells selects cells, not their text.
					className="rdg-light min-h-0 flex-1 select-none"
					aria-label={sheet.name}
					columns={columns}
					rows={rows}
					rowHeight={ROW_HEIGHT}
					headerRowHeight={ROW_HEIGHT}
					rowClass={(_row, rowIdx) => {
						if (!moving || block === null) return "group/row";
						if (rowIdx >= block.top && rowIdx <= block.bottom) return "group/row opacity-50";
						if (rowIdx !== overIndex) return "group/row";
						// The moved rows take this place: after this row from above, before it from below.
						return rowIdx > block.bottom ? "group/row row-drop-after" : "group/row row-drop-before";
					}}
					onActivePositionChange={({ row, column }) => {
						// A press sets the selection itself. The keyboard takes it along with the active cell.
						if (press !== null) return;
						const columnId = ColumnIdSchema.safeParse(column?.key);
						if (row === undefined) setSelection(null);
						else if (columnId.success)
							setSelection({
								kind: "cells",
								anchor: { rowId: row.row.id, columnId: columnId.data },
								focus: { rowId: row.row.id, columnId: columnId.data },
							});
						else setSelection({ kind: "rows", anchor: row.row.id, focus: row.row.id });
					}}
					onCellKeyDown={(args, event) => {
						if (args.mode !== "ACTIVE") return;
						// With a Korean keyboard `key` can be a Hangul letter while Control is down, so `code` counts as well.
						const command = (letter: string) =>
							(event.ctrlKey || event.metaKey) &&
							(event.key.toLowerCase() === letter || event.code === `Key${letter.toUpperCase()}`);
						if (command("a")) {
							event.preventGridDefault();
							event.preventDefault();
							setSelection({ kind: "all" });
							return;
						}
						// The grid would open the cell editor for the pasted text. The paste goes to the selection.
						if (command("v")) event.preventGridDefault();
						const step = ARROWS[event.key];
						// A selection whose row or column is gone covers nothing, and it does not grow.
						if (!event.shiftKey || event.ctrlKey || event.metaKey || step === undefined) return;
						if (selection === null || block === null) return;
						// Shift and an arrow key grow the selection, and the active cell stays where it is.
						event.preventGridDefault();
						event.preventDefault();
						const next = extended(selection, sheet, step[0], step[1]);
						setSelection(next);
						if (next.kind === "all") return;
						const rowId = next.kind === "rows" ? next.focus : next.focus.rowId;
						const columnId = next.kind === "rows" ? undefined : next.focus.columnId;
						gridRef.current?.scrollToCell({
							rowIdx: rowIds.indexOf(rowId),
							...(columnId === undefined
								? {}
								: { idx: sheet.columns.findIndex((column) => column.id === columnId) + 1 }),
						});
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
				title={deleting?.title ?? ""}
				description={deleting?.inputs.length === 1 ? m.deleteRowBody : m.deleteRowsBody}
				confirmLabel={m.delete}
				danger
				onConfirm={() => {
					if (deleting === null) return;
					void write(deleting.inputs);
					deleted.current = deleting.rowIds;
					setSelection(null);
				}}
			/>
		</div>
	);
}
