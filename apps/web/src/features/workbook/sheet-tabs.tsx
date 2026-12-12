import type { Sheet, SheetId } from "@duo-seen/core";
import { ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { m } from "../../shared/messages.ts";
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
			{workbook.sheets.map((sheet) => {
				const active = sheet.id === activeSheetId;
				return (
					<div
						key={sheet.id}
						className={`flex shrink-0 items-center border-b-2 ${active ? "border-neutral-900" : "border-transparent"}`}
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
