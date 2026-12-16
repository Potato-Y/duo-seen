import type { WorkbookId } from "@duo-seen/core";
import type { TrashEntry } from "../../shared/api.ts";

/**
 * The checked workbooks that are still in the trash. An id that left the list is dropped, so it is
 * not checked again if it comes back. Returns `selected` itself when nothing left, so React keeps
 * the state.
 */
export function pruneSelection(
	selected: ReadonlySet<WorkbookId>,
	entries: readonly TrashEntry[],
): ReadonlySet<WorkbookId> {
	const kept = new Set(entries.map((entry) => entry.id).filter((id) => selected.has(id)));
	return kept.size === selected.size ? selected : kept;
}
