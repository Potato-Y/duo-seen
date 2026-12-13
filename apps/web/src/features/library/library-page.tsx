import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { createWorkbook, errorMessage, openLibraryStream } from "../../shared/api.ts";
import { m } from "../../shared/messages.ts";
import { navigate, workbookPath } from "../../shared/navigation.tsx";
import { showToast } from "../../shared/toast.ts";
import { BUTTON_PRIMARY, INPUT } from "../../shared/ui/classes.ts";
import { reloadLibrary } from "./library-store.ts";
import { LibraryTree } from "./library-tree.tsx";

/** The home page: create a workbook, and the library. */
export function LibraryPage() {
	const [title, setTitle] = useState("");
	const [creating, setCreating] = useState(false);

	// A workbook page gets `library` events on its own stream. This page has no workbook.
	useEffect(
		() =>
			openLibraryStream({
				onOpen: () => void reloadLibrary(),
				onLibrary: () => void reloadLibrary(),
			}),
		[],
	);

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
			<section aria-label={m.workbooks} className="mt-6">
				<LibraryTree />
			</section>
		</main>
	);
}
