import type { Sheet, SheetId } from "@duo-seen/core";
import { ArrowLeft, ArrowRight, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { m } from "../../shared/messages.ts";
import { moveAfter } from "../../shared/move.ts";
import { FOCUS } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Menu } from "../../shared/ui/menu.tsx";
import { PromptDialog } from "../../shared/ui/prompt-dialog.tsx";
import { useWorkbookState, useWrite } from "./workbook-context.tsx";

type SheetDialog = { readonly kind: "rename" | "delete"; readonly sheet: Sheet } | null;

function unusedSheetName(sheets: readonly Sheet[]): string {
	const taken = new Set(sheets.map((sheet) => sheet.name.toLowerCase()));
	for (let n = sheets.length + 1; ; n++) {
		const name = m.defaultSheetName(n);
		if (!taken.has(name.toLowerCase())) return name;
	}
}

type SheetTabsProps = {
	activeSheetId: SheetId | undefined;
	onSelect(sheetId: SheetId): void;
};

export function SheetTabs({ activeSheetId, onSelect }: SheetTabsProps) {
	const { workbook } = useWorkbookState();
	const write = useWrite();
	const [dialog, setDialog] = useState<SheetDialog>(null);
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
				columns: [{ name: m.defaultColumnName, type: "text" }],
			},
		]);
		const added = change?.ops.find((op) => op.op === "sheet.add");
		if (added?.op === "sheet.add") onSelect(added.sheet.id);
	};

	return (
		<nav
			aria-label={m.sheets}
			className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-neutral-200 px-3"
		>
			{workbook.sheets.map((sheet, index) => {
				const active = sheet.id === activeSheetId;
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
						draggable
						className={`flex shrink-0 items-center border-b-2 ${active ? "border-neutral-900" : "border-transparent"} ${dragged === sheet.id ? "opacity-50" : ""} ${mark}`}
						onDragStart={(event) => {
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
						<button
							type="button"
							aria-current={active ? "page" : undefined}
							className={`rounded px-2 py-2 text-sm ${active ? "font-medium text-neutral-900" : "text-neutral-500 hover:text-neutral-900"} ${FOCUS}`}
							onClick={() => onSelect(sheet.id)}
							onDoubleClick={() => setDialog({ kind: "rename", sheet })}
						>
							{sheet.name}
						</button>
						{active && (
							<Menu
								entries={[
									{
										kind: "item",
										label: m.renameSheet,
										icon: <Pencil size={14} />,
										onSelect: () => setDialog({ kind: "rename", sheet }),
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
										onSelect: () => setDialog({ kind: "delete", sheet }),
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
			<PromptDialog
				open={dialog?.kind === "rename"}
				onOpenChange={(open) => !open && setDialog(null)}
				title={m.renameSheet}
				label={m.sheetName}
				initial={dialog?.sheet.name ?? ""}
				onSubmit={(name) => {
					if (dialog !== null && name !== dialog.sheet.name) {
						void write([{ op: "sheet.update", sheetId: dialog.sheet.id, name }]);
					}
				}}
			/>
			<ConfirmDialog
				open={dialog?.kind === "delete"}
				onOpenChange={(open) => !open && setDialog(null)}
				title={m.deleteSheetTitle(dialog?.sheet.name ?? "")}
				description={m.deleteSheetBody}
				confirmLabel={m.delete}
				danger
				onConfirm={() => {
					if (dialog !== null) void write([{ op: "sheet.delete", sheetId: dialog.sheet.id }]);
				}}
			/>
		</nav>
	);
}
