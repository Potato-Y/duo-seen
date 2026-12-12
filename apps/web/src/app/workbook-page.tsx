import type { WorkbookId } from "@duo-seen/core";
import { useStoreState, useWorkbookStore, WorkbookProvider } from "../features/workbook/index.ts";
import { m } from "../shared/messages.ts";
import { Link } from "../shared/navigation.tsx";
import { WorkbookView } from "./workbook-view.tsx";

export function WorkbookPage({ id }: { id: WorkbookId }) {
	const store = useWorkbookStore(id);
	const state = useStoreState(store);
	switch (state.status) {
		case "loading":
			return <p className="p-6 text-neutral-400">{m.loading}</p>;
		case "failed":
			return (
				<main className="mx-auto max-w-xl px-6 py-10">
					<p className="font-medium text-neutral-900">{m.workbookMissing}</p>
					<p className="mt-1 text-neutral-500">{state.message}</p>
					<Link href="/" className="mt-4 inline-block text-blue-700 underline">
						{m.backToList}
					</Link>
				</main>
			);
		case "ready":
			return (
				<WorkbookProvider store={store}>
					<WorkbookView />
				</WorkbookProvider>
			);
		default: {
			const unknown: never = state;
			return unknown;
		}
	}
}
