import type { WorkbookId } from "@duo-seen/core";
import { ArrowLeft, FileSpreadsheet, RotateCcw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	deleteForever,
	errorMessage,
	listTrash,
	openLibraryStream,
	restoreFromTrash,
	type TrashEntry,
} from "../../shared/api.ts";
import { absoluteTime, relativeTime } from "../../shared/format.ts";
import { m } from "../../shared/messages.ts";
import { Link } from "../../shared/navigation.tsx";
import { showToast } from "../../shared/toast.ts";
import { BUTTON, FOCUS } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { buildTree, moveTargets } from "./build-tree.ts";
import { folderLabel } from "./folder-picker.tsx";
import { reloadLibrary, useLibrary } from "./library-store.ts";
import { RestoreDialog } from "./restore-dialog.tsx";
import { pruneSelection, toggled, useRunEach } from "./selection.ts";
import { SelectionBar } from "./selection-bar.tsx";

/**
 * The one dialog of the page that is open, with the entries it acts on: the one of a button in its
 * row, or the checked ones.
 */
type Dialog =
	| { readonly kind: "none" }
	| { readonly kind: "restore"; readonly entries: readonly TrashEntry[] }
	| { readonly kind: "delete-forever"; readonly entries: readonly TrashEntry[] };

const NO_DIALOG: Dialog = { kind: "none" };

/** The workbooks in the trash, to restore or to delete forever (ADR 0017). */
export function TrashPage() {
	const library = useLibrary();
	const targets = useMemo(
		() => (library === null ? [] : moveTargets(buildTree(library), null)),
		[library],
	);
	/** `null` until the first load. */
	const [entries, setEntries] = useState<readonly TrashEntry[] | null>(null);
	const [dialog, setDialog] = useState<Dialog>(NO_DIALOG);
	const [selected, setSelected] = useState<ReadonlySet<WorkbookId>>(new Set());
	/** Increases on every load, so an answer that an older load got late is dropped. */
	const loads = useRef(0);

	const reload = useCallback(async () => {
		const current = ++loads.current;
		try {
			const next = await listTrash();
			if (current !== loads.current) return;
			setEntries(next);
			setSelected((now) =>
				pruneSelection(
					now,
					next.map((entry) => entry.id),
				),
			);
		} catch (error) {
			if (current !== loads.current) return;
			showToast(errorMessage(error));
			setEntries((now) => now ?? []);
		}
	}, []);

	// The `library` event also tells of a change to the trash (http-api.md).
	useEffect(() => {
		const refresh = () => {
			void reload();
			void reloadLibrary();
		};
		return openLibraryStream({ onOpen: refresh, onLibrary: refresh });
	}, [reload]);

	const { running, runEach } = useRunEach(reload);
	const close = (open: boolean) => !open && setDialog(NO_DIALOG);
	const restoring = dialog.kind === "restore" ? dialog.entries : [];
	const purging = dialog.kind === "delete-forever" ? dialog.entries : [];
	const checked = entries?.filter((entry) => selected.has(entry.id)) ?? [];
	const allChecked = entries !== null && checked.length === entries.length;
	const toggle = (id: WorkbookId, on: boolean) => setSelected((now) => toggled(now, id, on));

	return (
		<main className="mx-auto w-full max-w-3xl px-6 py-10">
			<Link
				href="/"
				className={`inline-flex items-center gap-1.5 rounded-md text-sm text-neutral-600 hover:text-neutral-900 ${FOCUS}`}
			>
				<ArrowLeft size={14} />
				{m.backToList}
			</Link>
			<h1 className="mt-4 text-xl font-semibold text-neutral-900">{m.trash}</h1>
			<p className="mt-1 text-sm text-neutral-500">{m.trashBody}</p>
			{entries === null ? (
				<p className="mt-6 text-sm text-neutral-400">{m.loading}</p>
			) : entries.length === 0 ? (
				<p className="mt-6 text-sm text-neutral-500">{m.trashEmpty}</p>
			) : (
				<div className="mt-6 rounded-md border border-neutral-200">
					<SelectionBar
						count={checked.length}
						all={{
							checked: allChecked,
							onChange: () =>
								setSelected(new Set(allChecked ? [] : entries.map((entry) => entry.id))),
						}}
						className="border-b border-neutral-200"
					>
						<button
							type="button"
							className={BUTTON}
							disabled={running}
							onClick={() => setDialog({ kind: "restore", entries: checked })}
						>
							<RotateCcw size={14} aria-hidden />
							{m.restore}
						</button>
						<button
							type="button"
							className={BUTTON}
							disabled={running}
							onClick={() => setDialog({ kind: "delete-forever", entries: checked })}
						>
							<Trash2 size={14} aria-hidden />
							{m.deleteForever}
						</button>
					</SelectionBar>
					<ul className="divide-y divide-neutral-200">
						{entries.map((entry) => (
							<li key={entry.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 p-3">
								<input
									type="checkbox"
									aria-label={m.selectEntry(entry.title)}
									className="mt-0.5 size-4 shrink-0 accent-neutral-800"
									checked={selected.has(entry.id)}
									onChange={(event) => toggle(entry.id, event.target.checked)}
								/>
								<FileSpreadsheet
									size={16}
									className="mt-0.5 shrink-0 text-neutral-400"
									aria-hidden
								/>
								<div className="min-w-0 flex-1">
									<p className="truncate font-medium text-neutral-900">{entry.title}</p>
									<p className="mt-0.5 text-xs text-neutral-500">
										{m.wasIn(folderLabel(entry.folder))} ·{" "}
										<time dateTime={entry.deletedAt} title={absoluteTime(entry.deletedAt)}>
											{relativeTime(entry.deletedAt)}
										</time>{" "}
										·{" "}
										{m.deletedBy(
											entry.actor === null
												? m.unknownActor
												: `${m.actorKinds[entry.actor.kind]} ${entry.actor.name}`,
										)}
									</p>
									{entry.reason !== null && (
										<p className="mt-1 whitespace-pre-wrap break-words text-sm text-neutral-800">
											{entry.reason}
										</p>
									)}
								</div>
								<div className="flex shrink-0 gap-2">
									<button
										type="button"
										className={BUTTON}
										disabled={running}
										onClick={() => setDialog({ kind: "restore", entries: [entry] })}
									>
										<RotateCcw size={14} aria-hidden />
										{m.restore}
									</button>
									<button
										type="button"
										className={BUTTON}
										disabled={running}
										onClick={() => setDialog({ kind: "delete-forever", entries: [entry] })}
									>
										<Trash2 size={14} aria-hidden />
										{m.deleteForever}
									</button>
								</div>
							</li>
						))}
					</ul>
				</div>
			)}

			<RestoreDialog
				entries={restoring}
				targets={targets}
				onOpenChange={close}
				onRestore={(folder) => {
					void runEach(restoring, (entry) => restoreFromTrash(entry.id, folder));
				}}
			/>
			<ConfirmDialog
				open={purging.length > 0}
				onOpenChange={close}
				title={
					purging.length > 1
						? m.deleteForeverManyTitle(purging.length)
						: m.deleteForeverTitle(purging[0]?.title ?? "")
				}
				description={purging.length > 1 ? m.deleteForeverManyBody : m.deleteForeverBody}
				confirmLabel={m.deleteForever}
				danger
				onConfirm={() => {
					void runEach(purging, (entry) => deleteForever(entry.id));
				}}
			/>
		</main>
	);
}
