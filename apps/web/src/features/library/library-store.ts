import { useEffect, useSyncExternalStore } from "react";
import { errorMessage, type Library, listWorkbooks } from "../../shared/api.ts";
import { showToast } from "../../shared/toast.ts";

// One listing for the whole page. It outlives a page change, so the sidebar does not flash empty
// while the next workbook loads.

let library: Library | null = null;
/** Increases on every load, so an answer that an older load got late is dropped. */
let generation = 0;
const listeners = new Set<() => void>();

function emit(next: Library): void {
	library = next;
	for (const listener of listeners) listener();
}

/** Loads `GET /api/workbooks` again: after a `library` event and after an action of this page. */
export async function reloadLibrary(): Promise<void> {
	const current = ++generation;
	try {
		const next = await listWorkbooks();
		if (current === generation) emit(next);
	} catch (error) {
		if (current !== generation) return;
		showToast(errorMessage(error));
		if (library === null) emit({ folders: [], workbooks: [] });
	}
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** The listing, or `null` before the first load. Loads it when the calling component mounts. */
export function useLibrary(): Library | null {
	useEffect(() => {
		void reloadLibrary();
	}, []);
	return useSyncExternalStore(subscribe, () => library);
}
