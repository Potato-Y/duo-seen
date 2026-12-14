import type { Sheet, SheetId } from "@duo-seen/core";
import { ArrowLeft, ArrowRight, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { DEFAULT_COLUMN_NAME } from "../../shared/default-names.ts";
import { m } from "../../shared/messages.ts";
import { moveAfter } from "../../shared/move.ts";
import { FOCUS } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Menu } from "../../shared/ui/menu.tsx";
import { NameBox } from "../../shared/ui/name-box.tsx";
import { unusedSheetName } from "./sheet-name.ts";
import { useWorkbookState, useWrite } from "./workbook-context.tsx";

type SheetTabsProps = {
	activeSheetId: SheetId | undefined;
	onSelect(sheetId: SheetId): void;
};

export function SheetTabs({ activeSheetId, onSelect }: SheetTabsProps) {
	const { workbook } = useWorkbookState();
	const write = useWrite();
	const [deleting, setDeleting] = useState<Sheet | null>(null);
	// The sheet whose name is in a text box in its tab.
	const [editing, setEditing] = useState<SheetId | null>(null);
	const [dragged, setDragged] = useState<SheetId | null>(null);
	const [over, setOver] = useState<SheetId | null>(null);
	const ids = workbook.sheets.map((sheet) => sheet.id);

	const moveSheet = (sheetId: SheetId, target: SheetId) => {
		const after = moveAfter(ids, sheetId, target);
		if (after !== undefined) void write([{ op: "sheet.move", sheetId, after }]);
	};
	const endDrag = () => {
		setDragged(null);
		setOver(null);
	};

	const addSheet = async () => {
		const change = await write([
			{
				op: "sheet.add",
				name: unusedSheetName(workbook.sheets),
				columns: [{ name: DEFAULT_COLUMN_NAME, type: "text" }],
			},
		]);
		const added = change?.ops.find((op) => op.op === "sheet.add");
		if (added?.op !== "sheet.add") return;
		onSelect(added.sheet.id);
		setEditing(added.sheet.id);
	};
	const stopEditing = (sheetId: SheetId) =>
		setEditing((current) => (current === sheetId ? null : current));
	const renameSheet = async (sheet: Sheet, name: string) => {
		const done =
			name === sheet.name ||
			(await write([{ op: "sheet.update", sheetId: sheet.id, name }])) !== undefined;
		if (done) stopEditing(sheet.id);
		return done;
	};
	// Sheet names are unique without case, as `prepare` checks.
	const nameProblem = (sheet: Sheet, name: string) =>
		workbook.sheets.some(
			(other) => other.id !== sheet.id && other.name.toLowerCase() === name.toLowerCase(),
		)
			? m.sheetNameTaken
			: null;

	return (
		<nav
			aria-label={m.sheets}
			className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-neutral-200 px-3"
		>
			{workbook.sheets.map((sheet, index) => {
				const active = sheet.id === activeSheetId;
				const named = sheet.id === editing;
				const left = ids[index - 1];
				const right = ids[index + 1];
				const droppable = dragged !== null && dragged !== sheet.id;
				// The dragged sheet takes this place: after this tab from the left, before it from the right.
				const mark =
					droppable && over === sheet.id
						? ids.indexOf(dragged) < index
							? "shadow-[inset_-2px_0_0_var(--color-blue-500)]"
							: "shadow-[inset_2px_0_0_var(--color-blue-500)]"
						: "";
				return (
					// biome-ignore lint/a11y/noStaticElementInteractions: drag is the mouse path, the sheet menu moves a sheet by keyboard.
					<div
						key={sheet.id}
						// A draggable tab would turn a mouse selection in its text box into a drag.
						draggable={!named}
						className={`flex shrink-0 items-center border-b-2 ${active ? "border-neutral-900" : "border-transparent"} ${dragged === sheet.id ? "opacity-50" : ""} ${mark}`}
						onDragStart={(event) => {
							// Text dragged out of the text box is not the tab.
							if (named) return;
							event.dataTransfer.effectAllowed = "move";
							// Firefox starts a drag only when it carries data.
							event.dataTransfer.setData("text/plain", sheet.name);
							setDragged(sheet.id);
						}}
						onDragEnd={endDrag}
						onDragOver={(event) => {
							if (!droppable) return;
							event.preventDefault();
							setOver(sheet.id);
						}}
						onDragLeave={(event) => {
							const to = event.relatedTarget;
							if (!(to instanceof Node && event.currentTarget.contains(to)))
								setOver((current) => (current === sheet.id ? null : current));
						}}
						onDrop={(event) => {
							if (!droppable) return;
							event.preventDefault();
							moveSheet(dragged, sheet.id);
							endDrag();
						}}
					>
						{named ? (
							<div className="w-40 py-1.5">
								<NameBox
									label={m.sheetName}
									initial={sheet.name}
									problem={(name) => nameProblem(sheet, name)}
									onCommit={(name) => renameSheet(sheet, name)}
									onCancel={() => stopEditing(sheet.id)}
								/>
							</div>
						) : (
							<button
								type="button"
								aria-current={active ? "page" : undefined}
								className={`rounded px-2 py-2 text-sm ${active ? "font-medium text-neutral-900" : "text-neutral-500 hover:text-neutral-900"} ${FOCUS}`}
								onClick={() => onSelect(sheet.id)}
								onDoubleClick={() => setEditing(sheet.id)}
							>
								{sheet.name}
							</button>
						)}
						{active && (
							<Menu
								entries={[
									{
										kind: "item",
										label: m.renameSheet,
										icon: <Pencil size={14} />,
										onSelect: () => setEditing(sheet.id),
									},
									{
										kind: "item",
										label: m.moveLeft,
										icon: <ArrowLeft size={14} />,
										disabled: left === undefined,
										onSelect: () => left !== undefined && moveSheet(sheet.id, left),
									},
									{
										kind: "item",
										label: m.moveRight,
										icon: <ArrowRight size={14} />,
										disabled: right === undefined,
										onSelect: () => right !== undefined && moveSheet(sheet.id, right),
									},
									{
										kind: "item",
										label: m.deleteSheet,
										icon: <Trash2 size={14} />,
										danger: true,
										onSelect: () => setDeleting(sheet),
									},
								]}
								trigger={
									<IconButton label={m.sheetOptions(sheet.name)} className="size-6">
										<ChevronDown size={14} />
									</IconButton>
								}
							/>
						)}
					</div>
				);
			})}
			<IconButton label={m.addSheet} onClick={() => void addSheet()}>
				<Plus size={16} />
			</IconButton>
			<ConfirmDialog
				open={deleting !== null}
				onOpenChange={(open) => !open && setDeleting(null)}
				title={m.deleteSheetTitle(deleting?.name ?? "")}
				description={m.deleteSheetBody}
				confirmLabel={m.delete}
				danger
				onConfirm={() => {
					if (deleting !== null) void write([{ op: "sheet.delete", sheetId: deleting.id }]);
				}}
			/>
		</nav>
	);
}
