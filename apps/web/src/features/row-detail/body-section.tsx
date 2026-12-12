import { type Body, DomainError, type RowId, type SheetId, validateBody } from "@duo-seen/core";
import { Braces, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { m } from "../../shared/messages.ts";
import { BUTTON, BUTTON_GHOST, BUTTON_PRIMARY, INPUT } from "../../shared/ui/classes.ts";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog.tsx";
import { useWrite } from "../workbook/index.ts";
import { BodyErrorBoundary } from "./body-error-boundary.tsx";
import { BodyRenderer } from "./body-renderer.tsx";

const NEW_BODY: Body = {
	root: "page",
	elements: {
		page: { type: "Stack", props: {}, children: ["text"] },
		text: { type: "Text", props: { text: "" } },
	},
};

type BodySectionProps = { sheetId: SheetId; rowId: RowId; body: Body | undefined };

/** The body of a row: rendered, edited as JSON, or removed. */
export function BodySection({ sheetId, rowId, body }: BodySectionProps) {
	const write = useWrite();
	const [draft, setDraft] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [removing, setRemoving] = useState(false);
	const errorId = useId();

	const edit = () => {
		setDraft(JSON.stringify(body ?? NEW_BODY, null, 2));
		setError(null);
	};

	const save = async (text: string) => {
		let checked: Body;
		try {
			checked = validateBody(JSON.parse(text));
		} catch (caught) {
			if (caught instanceof SyntaxError) return setError(m.invalidJson(caught.message));
			if (caught instanceof DomainError) return setError(caught.message);
			throw caught;
		}
		const change = await write([{ op: "body.set", sheetId, rowId, body: checked }]);
		if (change !== undefined) setDraft(null);
	};

	return (
		<section className="flex flex-col gap-2">
			<div className="flex items-center gap-1">
				<h3 className="mr-auto text-xs font-semibold tracking-wide text-neutral-500 uppercase">
					{m.body}
				</h3>
				{draft === null && (
					<button type="button" className={BUTTON_GHOST} onClick={edit}>
						<Braces size={14} />
						{body === undefined ? m.addBody : m.editJson}
					</button>
				)}
				{draft === null && body !== undefined && (
					<button type="button" className={BUTTON_GHOST} onClick={() => setRemoving(true)}>
						<Trash2 size={14} />
						{m.removeBody}
					</button>
				)}
			</div>

			{draft !== null ? (
				<div className="flex flex-col gap-2">
					<textarea
						aria-label={m.bodyJsonLabel}
						aria-invalid={error !== null}
						aria-describedby={error === null ? undefined : errorId}
						spellCheck={false}
						className={`${INPUT} min-h-72 font-mono text-[12px] leading-5`}
						value={draft}
						onChange={(event) => {
							setDraft(event.target.value);
							setError(null);
						}}
					/>
					{error !== null && (
						<p
							id={errorId}
							role="alert"
							className="rounded-md bg-red-50 px-2 py-1.5 text-[13px] text-red-700"
						>
							{error}
						</p>
					)}
					<div className="flex justify-end gap-2">
						<button type="button" className={BUTTON} onClick={() => setDraft(null)}>
							{m.cancel}
						</button>
						<button type="button" className={BUTTON_PRIMARY} onClick={() => void save(draft)}>
							{m.save}
						</button>
					</div>
				</div>
			) : body === undefined ? (
				<p className="text-neutral-400">{m.noBody}</p>
			) : (
				<BodyErrorBoundary
					key={JSON.stringify(body)}
					fallback={<p className="rounded-md bg-red-50 px-2 py-1.5 text-red-700">{m.bodyFailed}</p>}
				>
					<BodyRenderer body={body} />
				</BodyErrorBoundary>
			)}

			<ConfirmDialog
				open={removing}
				onOpenChange={setRemoving}
				title={m.removeBodyTitle}
				description={m.removeBodyBody}
				confirmLabel={m.removeBody}
				danger
				onConfirm={() => void write([{ op: "body.set", sheetId, rowId, body: null }])}
			/>
		</section>
	);
}
