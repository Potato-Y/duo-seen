import { RotateCcw } from "lucide-react";
import type { TrashEntry } from "../../shared/api.ts";
import { m } from "../../shared/messages.ts";
import { BUTTON, BUTTON_PRIMARY } from "../../shared/ui/classes.ts";
import { Modal } from "../../shared/ui/modal.tsx";
import type { MoveTarget } from "./build-tree.ts";
import { FolderPicker, folderLabel } from "./folder-picker.tsx";

type RestoreDialogProps = {
	/** The workbook to restore. The dialog is open while it is set. */
	entry: TrashEntry | null;
	targets: readonly MoveTarget[];
	onOpenChange(open: boolean): void;
	/** `undefined` puts it back into the folder it was in. */
	onRestore(folder: string | undefined): void;
};

/**
 * Asks where a workbook from the trash goes: the folder it was in, which is the first button and
 * so takes the focus, or another folder from the list of the move dialog.
 */
export function RestoreDialog({ entry, targets, onOpenChange, onRestore }: RestoreDialogProps) {
	const choose = (folder: string | undefined) => {
		onRestore(folder);
		onOpenChange(false);
	};
	return (
		<Modal
			open={entry !== null}
			onOpenChange={onOpenChange}
			title={m.restoreFromTrashTitle(entry?.title ?? "")}
			description={m.restoreFromTrashBody}
		>
			<button
				type="button"
				className={`${BUTTON_PRIMARY} w-full`}
				onClick={() => choose(undefined)}
			>
				<RotateCcw size={14} className="shrink-0" aria-hidden />
				<span className="truncate">{m.restoreToOriginal(folderLabel(entry?.folder ?? ""))}</span>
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
