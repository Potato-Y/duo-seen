import { useState } from "react";
import { isComposing } from "../../shared/keys.ts";
import { m } from "../../shared/messages.ts";
import { FOCUS } from "../../shared/ui/classes.ts";
import { useWorkbookState, useWrite } from "./workbook-context.tsx";

/** The workbook title. A click turns it into an input. Enter or leaving the input saves. */
export function WorkbookTitle() {
	const { workbook } = useWorkbookState();
	const write = useWrite();
	const [draft, setDraft] = useState<string | null>(null);

	if (draft === null) {
		return (
			<button
				type="button"
				className={`min-w-0 truncate rounded px-1.5 py-0.5 text-left text-base font-semibold text-neutral-900 hover:bg-neutral-100 ${FOCUS}`}
				title={m.titleLabel}
				onClick={() => setDraft(workbook.title)}
			>
				{workbook.title}
			</button>
		);
	}

	const save = () => {
		const title = draft.trim();
		setDraft(null);
		if (title !== "" && title !== workbook.title) void write([{ op: "workbook.update", title }]);
	};
	return (
		<input
			aria-label={m.titleLabel}
			// biome-ignore lint/a11y/noAutofocus: the input replaces the title that the person just clicked.
			autoFocus
			className={`min-w-0 flex-1 rounded border border-blue-500 px-1.5 py-0.5 text-base font-semibold ${FOCUS}`}
			value={draft}
			onChange={(event) => setDraft(event.target.value)}
			onBlur={save}
			onKeyDown={(event) => {
				if (event.key === "Enter" && !isComposing(event)) save();
				if (event.key === "Escape") setDraft(null);
			}}
		/>
	);
}
