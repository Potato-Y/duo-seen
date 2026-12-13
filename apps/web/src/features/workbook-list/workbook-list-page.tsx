import { FileSpreadsheet, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
	createWorkbook,
	deleteWorkbook,
	errorMessage,
	listWorkbooks,
	type WorkbookSummary,
} from "../../shared/api.ts";
import { absoluteTime, relativeTime } from "../../shared/format.ts";
import { m } from "../../shared/messages.ts";
import { Link, navigate, workbookPath } from "../../shared/navigation.tsx";
import { showToast } from "../../shared/toast.ts";
import { BUTTON_PRIMARY, FOCUS, INPUT } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { IconButton } from "../../shared/ui/icon-button.tsx";

export function WorkbookListPage() {
	const [workbooks, setWorkbooks] = useState<readonly WorkbookSummary[] | null>(null);
	const [title, setTitle] = useState("");
	const [creating, setCreating] = useState(false);
	const [deleting, setDeleting] = useState<WorkbookSummary | null>(null);

	const reload = useCallback(async () => {
		try {
			setWorkbooks(await listWorkbooks());
		} catch (error) {
			showToast(errorMessage(error));
			setWorkbooks([]);
		}
	}, []);

	useEffect(() => {
		void reload();
	}, [reload]);

	return (
		<main className="mx-auto w-full max-w-3xl px-6 py-10">
			<h1 className="text-xl font-semibold text-neutral-900">{m.workbooks}</h1>
			<form
				className="mt-5 flex gap-2"
				onSubmit={async (event) => {
					event.preventDefault();
					if (creating) return;
					setCreating(true);
					try {
						// Without a title the workbook still opens. Its title is editable on its page.
						const workbook = await createWorkbook(title.trim() || m.untitledWorkbook);
						navigate(workbookPath(workbook.id));
					} catch (error) {
						showToast(errorMessage(error));
						setCreating(false);
					}
				}}
			>
				<input
					aria-label={m.newWorkbookPlaceholder}
					className={INPUT}
					placeholder={m.newWorkbookPlaceholder}
					value={title}
					onChange={(event) => setTitle(event.target.value)}
				/>
				<button type="submit" className={`${BUTTON_PRIMARY} shrink-0`} disabled={creating}>
					<Plus size={14} />
					{m.create}
				</button>
			</form>

			{workbooks === null ? (
				<p className="mt-6 text-neutral-400">{m.loading}</p>
			) : workbooks.length === 0 ? (
				<p className="mt-6 text-neutral-500">{m.noWorkbooks}</p>
			) : (
				<ul className="mt-6 divide-y divide-neutral-100 border-y border-neutral-100">
					{workbooks.map((workbook) => {
						const rows = workbook.sheets.reduce((sum, sheet) => sum + sheet.rows, 0);
						return (
							<li key={workbook.id} className="group flex items-center gap-3 py-1">
								<Link
									href={workbookPath(workbook.id)}
									className={`flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 hover:bg-neutral-50 ${FOCUS}`}
								>
									<FileSpreadsheet size={16} className="shrink-0 text-neutral-400" aria-hidden />
									<span className="min-w-0 flex-1">
										<span className="block truncate font-medium text-neutral-900">
											{workbook.title}
										</span>
										<span className="block text-xs text-neutral-500">
											{m.sheetsAndRows(workbook.sheets.length, rows)}
										</span>
									</span>
									<time
										dateTime={workbook.updatedAt}
										title={absoluteTime(workbook.updatedAt)}
										className="shrink-0 text-xs text-neutral-400"
									>
										{relativeTime(workbook.updatedAt)}
									</time>
								</Link>
								<IconButton
									label={m.deleteWorkbook(workbook.title)}
									className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
									onClick={() => setDeleting(workbook)}
								>
									<Trash2 size={14} />
								</IconButton>
							</li>
						);
					})}
				</ul>
			)}

			<ConfirmDialog
				open={deleting !== null}
				onOpenChange={(open) => !open && setDeleting(null)}
				title={m.deleteWorkbookTitle(deleting?.title ?? "")}
				description={m.deleteWorkbookBody}
				confirmLabel={m.delete}
				danger
				onConfirm={async () => {
					if (deleting === null) return;
					try {
						await deleteWorkbook(deleting.id);
					} catch (error) {
						showToast(errorMessage(error));
					}
					await reload();
				}}
			/>
		</main>
	);
}
