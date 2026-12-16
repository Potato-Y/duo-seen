import { folderName, ROOT_FOLDER } from "@duo-seen/core";
import { Folder, House } from "lucide-react";
import { m } from "../../shared/messages.ts";
import { FOCUS } from "../../shared/ui/classes.ts";
import type { MoveTarget } from "./build-tree.ts";

type FolderPickerProps = {
	targets: readonly MoveTarget[];
	/** The folder that holds the item now. It is shown but cannot be chosen. */
	current?: string;
	onChoose(folder: string): void;
};

/** A folder path as a person reads it: the root has a name of its own. */
export function folderLabel(path: string): string {
	return path === ROOT_FOLDER ? m.rootFolder : path;
}

/** The folders of the library as a list of buttons, for the move dialog and the restore dialog. */
export function FolderPicker({ targets, current, onChoose }: FolderPickerProps) {
	return (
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
							onClick={() => onChoose(target.path)}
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
	);
}
