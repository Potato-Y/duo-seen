import type { Change } from "@duo-seen/core";
import { useEffect, useState } from "react";
import { errorMessage, listChanges, restoreRevision } from "../../shared/api.ts";
import { m } from "../../shared/messages.ts";
import { showToast } from "../../shared/toast.ts";
import { BUTTON_GHOST } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { useWorkbookState, useWrite } from "../workbook/index.ts";
import { TimelineEntry } from "./timeline-entry.tsx";

const PAGE_SIZE = 50;
const TICK_MS = 30_000;

/** A change that only edits the description of another change is not an entry (ADR 0006). */
function isListed(change: Change): boolean {
	return change.ops.some((op) => op.op !== "change.annotate");
}

/** Changes up to the loaded revision, fetched page by page. */
type Older = {
	readonly baseRev: number;
	readonly changes: readonly Change[];
	readonly more: boolean;
};

export function Timeline() {
	const { workbook, baseRev, live } = useWorkbookState();
	const write = useWrite();
	const [older, setOlder] = useState<Older | null>(null);
	const [loading, setLoading] = useState(false);
	const [restoring, setRestoring] = useState<number | null>(null);
	// Re-renders the relative times now and then.
	const [, setTick] = useState(0);

	useEffect(() => {
		const timer = setInterval(() => setTick((tick) => tick + 1), TICK_MS);
		return () => clearInterval(timer);
	}, []);

	// A new baseRev means the store loaded the workbook again, so the pages start over.
	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		void listChanges(workbook.id, baseRev + 1, PAGE_SIZE)
			.then((changes) => {
				if (!cancelled) setOlder({ baseRev, changes, more: changes.length === PAGE_SIZE });
			})
			.catch((error: unknown) => showToast(errorMessage(error)))
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [workbook.id, baseRev]);

	const pages = older?.baseRev === baseRev ? older : null;
	const loadMore = async () => {
		const last = pages?.changes.at(-1);
		if (pages === null || last === undefined) return;
		setLoading(true);
		try {
			const changes = await listChanges(workbook.id, last.rev, PAGE_SIZE);
			setOlder({
				baseRev,
				changes: [...pages.changes, ...changes],
				more: changes.length === PAGE_SIZE,
			});
		} catch (error) {
			showToast(errorMessage(error));
		} finally {
			setLoading(false);
		}
	};

	const entries = [...live]
		.reverse()
		.concat(pages?.changes ?? [])
		.filter(isListed);
	return (
		<div className="flex h-full flex-col">
			<h2 className="flex h-11 shrink-0 items-center border-b border-neutral-200 px-4 font-semibold text-neutral-900">
				{m.timeline}
			</h2>
			<div className="relative flex-1 overflow-y-auto px-2 py-2">
				{entries.length === 0 && !loading && <p className="px-2 text-neutral-400">{m.noChanges}</p>}
				<ol className="flex flex-col gap-1">
					{entries.map((change, index) => (
						<TimelineEntry
							key={change.rev}
							change={change}
							note={workbook.notes[change.rev]}
							onRestore={index === 0 ? undefined : () => setRestoring(change.rev)}
							onAnnotate={async (reason) => {
								const result = await write([{ op: "change.annotate", rev: change.rev, reason }]);
								return result !== undefined;
							}}
						/>
					))}
				</ol>
				{loading && <p className="px-2 py-2 text-neutral-400">{m.loading}</p>}
				{!loading && pages?.more === true && (
					<button
						type="button"
						className={`${BUTTON_GHOST} mx-2 my-2`}
						onClick={() => void loadMore()}
					>
						{m.loadOlder}
					</button>
				)}
			</div>
			<ConfirmDialog
				open={restoring !== null}
				onOpenChange={(open) => !open && setRestoring(null)}
				title={m.restoreTitle(restoring ?? 0)}
				description={m.restoreBody}
				confirmLabel={m.restore}
				onConfirm={() => {
					if (restoring === null) return;
					void restoreRevision(workbook.id, restoring).catch((error: unknown) =>
						showToast(errorMessage(error)),
					);
				}}
			/>
		</div>
	);
}
