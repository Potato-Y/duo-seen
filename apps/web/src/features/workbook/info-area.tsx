import { Pencil } from "lucide-react";
import { useState } from "react";
import { m } from "../../shared/messages.ts";
import { BUTTON, BUTTON_PRIMARY, FOCUS, INPUT } from "../../shared/ui/classes.ts";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Markdown } from "../../shared/ui/markdown.tsx";
import { useWorkbookState, useWrite } from "./workbook-context.tsx";

/** The Markdown at the top of the workbook, with an edit mode. */
export function InfoArea() {
	const { workbook } = useWorkbookState();
	const write = useWrite();
	const [draft, setDraft] = useState<string | null>(null);

	if (draft !== null) {
		return (
			<section className="border-b border-neutral-200 px-4 py-3">
				<textarea
					aria-label={m.info}
					// biome-ignore lint/a11y/noAutofocus: edit mode starts from the person's click.
					autoFocus
					className={`${INPUT} min-h-32 font-mono text-[13px]`}
					placeholder={m.infoPlaceholder}
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Escape") setDraft(null);
					}}
				/>
				<div className="mt-2 flex justify-end gap-2">
					<button type="button" className={BUTTON} onClick={() => setDraft(null)}>
						{m.cancel}
					</button>
					<button
						type="button"
						className={BUTTON_PRIMARY}
						onClick={async () => {
							if (draft === workbook.info) return setDraft(null);
							const change = await write([{ op: "workbook.update", info: draft }]);
							if (change !== undefined) setDraft(null);
						}}
					>
						{m.save}
					</button>
				</div>
			</section>
		);
	}

	if (workbook.info.trim() === "") {
		return (
			<button
				type="button"
				className={`mx-4 my-2 self-start rounded px-1.5 py-0.5 text-sm text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600 ${FOCUS}`}
				onClick={() => setDraft("")}
			>
				{m.infoEmpty}
			</button>
		);
	}

	return (
		<section className="group relative max-h-64 overflow-y-auto border-b border-neutral-200 px-4 py-3 text-neutral-700">
			<Markdown text={workbook.info} />
			<IconButton
				label={m.editInfo}
				className="absolute top-2 right-2 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
				onClick={() => setDraft(workbook.info)}
			>
				<Pencil size={14} />
			</IconButton>
		</section>
	);
}
