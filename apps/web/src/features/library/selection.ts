import { isInFolder, type WorkbookId } from "@duo-seen/core";
import { useState } from "react";
import { errorMessage, type Library, type WorkbookSummary } from "../../shared/api.ts";
import { m } from "../../shared/messages.ts";
import { showToast } from "../../shared/toast.ts";

/**
 * The checked items that are still listed. An item that left the list is dropped, so it is not
 * checked again if it comes back. Returns `selected` itself when nothing left, so React keeps the
 * state.
 */
export function pruneSelection<T>(selected: ReadonlySet<T>, listed: readonly T[]): ReadonlySet<T> {
	const kept = new Set(listed.filter((item) => selected.has(item)));
	return kept.size === selected.size ? selected : kept;
}

/** `selected` with `item` checked or not. */
export function toggled<T>(selected: ReadonlySet<T>, item: T, on: boolean): ReadonlySet<T> {
	const next = new Set(selected);
	if (on) next.add(item);
	else next.delete(item);
	return next;
}

/**
 * What a delete of the checked folders and workbooks sends, and how many workbooks go to the trash.
 * A folder takes everything in it, so an item inside a checked folder is not sent on its own.
 */
export function deleteTargets(
	library: Library,
	folders: ReadonlySet<string>,
	workbooks: ReadonlySet<WorkbookId>,
): { folders: string[]; workbooks: WorkbookSummary[]; trashed: number } {
	const inChecked = (path: string, self?: string) =>
		[...folders].some((folder) => folder !== self && isInFolder(path, folder));
	return {
		folders: [...folders].filter((path) => !inChecked(path, path)),
		workbooks: library.workbooks.filter(
			(workbook) => workbooks.has(workbook.id) && !inChecked(workbook.folder),
		),
		trashed: library.workbooks.filter(
			(workbook) => workbooks.has(workbook.id) || inChecked(workbook.folder),
		).length,
	};
}

/**
 * Runs an action on each item, one after another, then `reload`. A failure stops none of the rest,
 * and one toast tells of the failures. `running` holds meanwhile, so a page disables its actions
 * and does not send the same items twice.
 */
export function useRunEach(reload: () => Promise<void>) {
	const [running, setRunning] = useState(false);
	const runEach = async <T>(items: readonly T[], action: (item: T) => Promise<void>) => {
		setRunning(true);
		let failed = 0;
		let firstError = "";
		for (const item of items) {
			try {
				await action(item);
			} catch (error) {
				if (failed++ === 0) firstError = errorMessage(error);
			}
		}
		if (failed > 0) {
			showToast(items.length === 1 ? firstError : m.someFailed(failed, items.length, firstError));
		}
		try {
			await reload();
		} finally {
			setRunning(false);
		}
	};
	return { running, runEach };
}
