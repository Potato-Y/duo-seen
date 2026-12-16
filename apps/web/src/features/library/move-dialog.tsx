import { m } from "../../shared/messages.ts";
import { BUTTON } from "../../shared/ui/classes.ts";
import { Modal } from "../../shared/ui/modal.tsx";
import type { MoveTarget } from "./build-tree.ts";
import { FolderPicker } from "./folder-picker.tsx";

type MoveDialogProps = {
	open: boolean;
	onOpenChange(open: boolean): void;
	/** The name of the folder or the title of the workbook that moves. */
	name: string;
	targets: readonly MoveTarget[];
	/** The folder that holds the item now. It is shown but cannot be chosen. */
	current: string;
	onChoose(folder: string): void;
};

export function MoveDialog({
	open,
	onOpenChange,
	name,
	targets,
	current,
	onChoose,
}: MoveDialogProps) {
	return (
		<Modal
			open={open}
			onOpenChange={onOpenChange}
			title={m.moveTitle(name)}
			description={m.moveBody}
		>
			<FolderPicker
				targets={targets}
				current={current}
				onChoose={(folder) => {
					onChoose(folder);
					onOpenChange(false);
				}}
			/>
			<div className="mt-4 flex justify-end">
				<button type="button" className={BUTTON} onClick={() => onOpenChange(false)}>
					{m.cancel}
				</button>
			</div>
		</Modal>
	);
}
