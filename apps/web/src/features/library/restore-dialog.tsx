import { RotateCcw } from "lucide-react";
import type { TrashEntry } from "../../shared/api.ts";
import { m } from "../../shared/messages.ts";
import { BUTTON, BUTTON_PRIMARY } from "../../shared/ui/classes.ts";
import { Modal } from "../../shared/ui/modal.tsx";
import type { MoveTarget } from "./build-tree.ts";
import { FolderPicker, folderLabel } from "./folder-picker.tsx";

type RestoreDialogProps = {
	/** The workbooks to restore. The dialog is open while there is one. */
	entries: readonly TrashEntry[];
	targets: readonly MoveTarget[];
	onOpenChange(open: boolean): void;
	/** `undefined` puts each back into the folder it was in. */
	onRestore(folder: string | undefined): void;
};

/**
 * Asks where workbooks from the trash go: each to the folder it was in, which is the first button
 * and so takes the focus, or all into another folder from the list of the move dialog.
 */
export function RestoreDialog({ entries, targets, onOpenChange, onRestore }: RestoreDialogProps) {
	const many = entries.length > 1;
	const choose = (folder: string | undefined) => {
		onRestore(folder);
		onOpenChange(false);
	};
	return (
		<Modal
			open={entries.length > 0}
			onOpenChange={onOpenChange}
			title={
				many ? m.restoreManyTitle(entries.length) : m.restoreFromTrashTitle(entries[0]?.title ?? "")
			}
			description={many ? m.restoreManyBody : m.restoreFromTrashBody}
		>
			<button
				type="button"
				className={`${BUTTON_PRIMARY} w-full`}
				onClick={() => choose(undefined)}
			>
				<RotateCcw size={14} className="shrink-0" aria-hidden />
				<span className="truncate">
					{many
						? m.restoreEachToOriginal
						: m.restoreToOriginal(folderLabel(entries[0]?.folder ?? ""))}
				</span>
			</button>
			<p className="mt-4 mb-1.5 text-xs font-medium text-neutral-500">{m.restoreElsewhere}</p>
			<FolderPicker targets={targets} onChoose={choose} />
			<div className="mt-4 flex justify-end">
				<button type="button" className={BUTTON} onClick={() => onOpenChange(false)}>
					{m.cancel}
				</button>
			</div>
		</Modal>
	);
}
