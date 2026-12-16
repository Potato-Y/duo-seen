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

/** The one dialog of the page that is open, with the entry it acts on. */
type Dialog =
	| { readonly kind: "none" }
	| { readonly kind: "restore"; readonly entry: TrashEntry }
	| { readonly kind: "delete-forever"; readonly entry: TrashEntry };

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
	/** Increases on every load, so an answer that an older load got late is dropped. */
	const loads = useRef(0);

	const reload = useCallback(async () => {
		const current = ++loads.current;
		try {
			const next = await listTrash();
			if (current === loads.current) setEntries(next);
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

	/** Runs one action of this page, shows its error, and loads the trash again either way. */
	const run = async (action: () => Promise<void>) => {
		try {
			await action();
		} catch (error) {
			showToast(errorMessage(error));
		}
		await reload();
	};
	const close = (open: boolean) => !open && setDialog(NO_DIALOG);
	const restoring = dialog.kind === "restore" ? dialog.entry : null;
	const purging = dialog.kind === "delete-forever" ? dialog.entry : null;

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
				<ul className="mt-6 divide-y divide-neutral-200 rounded-md border border-neutral-200">
					{entries.map((entry) => (
						<li key={entry.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 p-3">
							<FileSpreadsheet size={16} className="mt-0.5 shrink-0 text-neutral-400" aria-hidden />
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
									onClick={() => setDialog({ kind: "restore", entry })}
								>
									<RotateCcw size={14} aria-hidden />
									{m.restore}
								</button>
								<button
									type="button"
									className={BUTTON}
									onClick={() => setDialog({ kind: "delete-forever", entry })}
								>
									<Trash2 size={14} aria-hidden />
									{m.deleteForever}
								</button>
							</div>
						</li>
					))}
				</ul>
			)}

			<RestoreDialog
				entry={restoring}
				targets={targets}
				onOpenChange={close}
				onRestore={(folder) => {
					if (restoring !== null) void run(() => restoreFromTrash(restoring.id, folder));
				}}
			/>
			<ConfirmDialog
				open={purging !== null}
				onOpenChange={close}
				title={m.deleteForeverTitle(purging?.title ?? "")}
				description={m.deleteForeverBody}
				confirmLabel={m.deleteForever}
				danger
				onConfirm={() => {
					if (purging !== null) void run(() => deleteForever(purging.id));
				}}
			/>
		</main>
	);
}
