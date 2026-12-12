import type { Column } from "@duo-seen/core";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { m } from "../../shared/messages.ts";
import { BUTTON, BUTTON_GHOST, BUTTON_PRIMARY, INPUT } from "../../shared/ui/classes.ts";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Modal } from "../../shared/ui/modal.tsx";

type DraftOption = { readonly key: string; readonly id?: string; readonly name: string };

type OptionsDialogProps = {
	column: Column;
	onClose(): void;
	/** The full list: an entry with an id keeps or renames that option, one without is new. */
	onSave(options: { id?: string; name: string }[]): void;
};

/** Renames, removes, and adds the options of a select or multi_select column. */
export function OptionsDialog({ column, onClose, onSave }: OptionsDialogProps) {
	const [drafts, setDrafts] = useState<readonly DraftOption[]>(() =>
		(column.options ?? []).map((option) => ({ key: option.id, id: option.id, name: option.name })),
	);
	const [nextKey, setNextKey] = useState(1);

	const rename = (key: string, name: string) =>
		setDrafts(drafts.map((draft) => (draft.key === key ? { ...draft, name } : draft)));

	return (
		<Modal
			open
			onOpenChange={(open) => !open && onClose()}
			title={m.optionsTitle(column.name)}
			description={m.optionsBody}
		>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					onSave(
						drafts
							.filter((draft) => draft.name.trim() !== "")
							.map((draft) =>
								draft.id === undefined
									? { name: draft.name.trim() }
									: { id: draft.id, name: draft.name.trim() },
							),
					);
					onClose();
				}}
			>
				<ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
					{drafts.map((draft) => (
						<li key={draft.key} className="flex items-center gap-1.5">
							<input
								aria-label={m.optionName}
								// biome-ignore lint/a11y/noAutofocus: a new option row is added to be named right away.
								autoFocus={draft.id === undefined}
								className={INPUT}
								value={draft.name}
								onChange={(event) => rename(draft.key, event.target.value)}
							/>
							<IconButton
								label={m.removeOption(draft.name)}
								onClick={() => setDrafts(drafts.filter((other) => other.key !== draft.key))}
							>
								<X size={14} />
							</IconButton>
						</li>
					))}
				</ul>
				<button
					type="button"
					className={`${BUTTON_GHOST} mt-2`}
					onClick={() => {
						setDrafts([...drafts, { key: `new-${nextKey}`, name: "" }]);
						setNextKey(nextKey + 1);
					}}
				>
					<Plus size={14} />
					{m.addOption}
				</button>
				<div className="mt-5 flex justify-end gap-2">
					<button type="button" className={BUTTON} onClick={onClose}>
						{m.cancel}
					</button>
					<button type="submit" className={BUTTON_PRIMARY}>
						{m.save}
					</button>
				</div>
			</form>
		</Modal>
	);
}
