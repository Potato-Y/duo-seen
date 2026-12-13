import type { Change, OpInput, WorkbookId } from "@duo-seen/core";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useState,
	useSyncExternalStore,
} from "react";
import {
	errorMessage,
	getSession,
	getWorkbook,
	openChangeStream,
	postChanges,
} from "../../shared/api.ts";
import { showToast } from "../../shared/toast.ts";
import {
	type ReadyState,
	type StoreState,
	type StoreTransport,
	WorkbookStore,
} from "./workbook-store.ts";

const HTTP_TRANSPORT: StoreTransport = {
	loadWorkbook: getWorkbook,
	loadSession: getSession,
	openEvents: openChangeStream,
};

const StoreContext = createContext<WorkbookStore | null>(null);

/**
 * Creates the store of one workbook and runs it while the calling component is mounted.
 * `onLibrary` runs on each `library` event of the workbook's stream, and when the stream opens,
 * since an event may have been missed while it was closed.
 */
export function useWorkbookStore(id: WorkbookId, onLibrary: () => void): WorkbookStore {
	const [store] = useState(
		() =>
			new WorkbookStore(id, {
				...HTTP_TRANSPORT,
				// A page holds one stream, so the library events come on the workbook's own.
				openEvents: (workbookId, since, handlers) =>
					openChangeStream(workbookId, since, {
						...handlers,
						onOpen: () => {
							handlers.onOpen();
							onLibrary();
						},
						onLibrary,
					}),
			}),
	);
	useEffect(() => store.start(), [store]);
	return store;
}

export function WorkbookProvider({
	store,
	children,
}: {
	store: WorkbookStore;
	children: ReactNode;
}) {
	return <StoreContext value={store}>{children}</StoreContext>;
}

export function useStoreState(store: WorkbookStore): StoreState {
	return useSyncExternalStore(store.subscribe, store.getState);
}

function useStore(): WorkbookStore {
	const store = useContext(StoreContext);
	if (store === null) throw new Error("useStore runs only inside WorkbookProvider.");
	return store;
}

/** The open workbook. Valid only below a `WorkbookProvider` whose store is ready. */
export function useWorkbookState(): ReadyState {
	const state = useStoreState(useStore());
	if (state.status !== "ready") throw new Error("useWorkbookState runs only on a ready workbook.");
	return state;
}

/**
 * Sends a write. The page changes when the change arrives on the stream (ADR 0007).
 * A failed write shows the server's message and resolves to `undefined`.
 */
export function useWrite(): (inputs: readonly OpInput[]) => Promise<Change | null | undefined> {
	const store = useStore();
	return useCallback(
		async (inputs) => {
			try {
				return await postChanges(store.id, inputs);
			} catch (error) {
				showToast(errorMessage(error));
				return undefined;
			}
		},
		[store],
	);
}
