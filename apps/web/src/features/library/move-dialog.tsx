import { folderName, ROOT_FOLDER } from "@duo-seen/core";
import { Folder, House } from "lucide-react";
import { m } from "../../shared/messages.ts";
import { BUTTON, FOCUS } from "../../shared/ui/classes.ts";
import { Modal } from "../../shared/ui/modal.tsx";
import type { MoveTarget } from "./build-tree.ts";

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
			<ul className="max-h-72 overflow-y-auto rounded-md border border-neutral-200 p-1">
				{targets.map((target) => {
					const here = target.path === current;
					return (
						<li key={target.path}>
							<button
								type="button"
								disabled={here}
								className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-neutral-800 hover:bg-neutral-100 disabled:text-neutral-400 disabled:hover:bg-transparent ${FOCUS}`}
								style={{ paddingLeft: `${8 + target.depth * 16}px` }}
								onClick={() => {
									onChoose(target.path);
									onOpenChange(false);
								}}
							>
								{target.path === ROOT_FOLDER ? (
									<House size={14} className="shrink-0" aria-hidden />
								) : (
									<Folder size={14} className="shrink-0" aria-hidden />
								)}
								<span className="truncate">
									{target.path === ROOT_FOLDER ? m.rootFolder : folderName(target.path)}
								</span>
								{here && <span className="shrink-0 text-xs">({m.currentFolder})</span>}
							</button>
						</li>
					);
				})}
			</ul>
			<div className="mt-4 flex justify-end">
				<button type="button" className={BUTTON} onClick={() => onOpenChange(false)}>
					{m.cancel}
				</button>
			</div>
		</Modal>
	);
}
