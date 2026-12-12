import { type Change, summarizeChange } from "@duo-seen/core";
import { Bot, MoreHorizontal, Pencil, RotateCcw, UserRound } from "lucide-react";
import { useState } from "react";
import { absoluteTime, relativeTime } from "../../shared/format.ts";
import { m } from "../../shared/messages.ts";
import { BUTTON, BUTTON_PRIMARY, INPUT } from "../../shared/ui/classes.ts";
import { IconButton } from "../../shared/ui/icon-button.tsx";
import { Menu, type MenuEntry } from "../../shared/ui/menu.tsx";

const ACTOR_STYLE = {
	user: { icon: UserRound, badge: "bg-neutral-100 text-neutral-600", rail: "border-transparent" },
	guest: { icon: UserRound, badge: "bg-neutral-100 text-neutral-500", rail: "border-transparent" },
	agent: { icon: Bot, badge: "bg-violet-100 text-violet-700", rail: "border-violet-300" },
} as const;

type TimelineEntryProps = {
	change: Change;
	/** `notes[rev]` when the description was edited. */
	note: string | undefined;
	/** Absent on the newest entry, which is the current state. */
	onRestore: (() => void) | undefined;
	/** Resolves to `true` when the description was saved. */
	onAnnotate(text: string): Promise<boolean>;
};

export function TimelineEntry({ change, note, onRestore, onAnnotate }: TimelineEntryProps) {
	const [draft, setDraft] = useState<string | null>(null);
	const style = ACTOR_STYLE[change.actor.kind];
	const Icon = style.icon;
	const description = note ?? change.reason;
	const lines = summarizeChange(change, m.summary);

	const actions: MenuEntry[] = [
		...(change.actor.kind === "user"
			? [
					{
						kind: "item" as const,
						label: m.editDescription,
						icon: <Pencil size={14} />,
						onSelect: () => setDraft(description ?? ""),
					},
				]
			: []),
		...(onRestore === undefined
			? []
			: [
					{
						kind: "item" as const,
						label: m.restoreVersion,
						icon: <RotateCcw size={14} />,
						onSelect: onRestore,
					},
				]),
	];

	return (
		<li className={`border-l-2 py-2 pr-2 pl-3 ${style.rail}`}>
			<div className="flex items-center gap-2">
				<span
					className={`inline-flex min-w-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${style.badge}`}
					title={m.actorKinds[change.actor.kind]}
				>
					<Icon size={12} aria-hidden />
					<span className="sr-only">{m.actorKinds[change.actor.kind]}:</span>
					<span className="truncate">{change.actor.name}</span>
				</span>
				{change.restore !== undefined && (
					<span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800">
						<RotateCcw size={12} aria-hidden />
						{m.restoreEntry}
					</span>
				)}
				<time
					dateTime={change.ts}
					title={absoluteTime(change.ts)}
					className="shrink-0 text-xs text-neutral-400"
				>
					{relativeTime(change.ts)}
				</time>
				<span className="ml-auto shrink-0 text-xs text-neutral-300 tabular-nums">
					{m.revision(change.rev)}
				</span>
				{actions.length > 0 && (
					<Menu
						align="end"
						entries={actions}
						trigger={
							<IconButton label={`${m.revision(change.rev)} …`} className="size-6">
								<MoreHorizontal size={14} />
							</IconButton>
						}
					/>
				)}
			</div>

			{draft !== null ? (
				<form
					className="mt-2 flex flex-col gap-2"
					onSubmit={async (event) => {
						event.preventDefault();
						const text = draft.trim();
						if (text === "" || text === description) return setDraft(null);
						if (await onAnnotate(text)) setDraft(null);
					}}
				>
					<textarea
						aria-label={m.descriptionLabel}
						// biome-ignore lint/a11y/noAutofocus: the person just chose to edit this description.
						autoFocus
						className={`${INPUT} min-h-16`}
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Escape") setDraft(null);
						}}
					/>
					<div className="flex justify-end gap-2">
						<button type="button" className={BUTTON} onClick={() => setDraft(null)}>
							{m.cancel}
						</button>
						<button type="submit" className={BUTTON_PRIMARY}>
							{m.save}
						</button>
					</div>
				</form>
			) : (
				description !== null && (
					<p className="mt-1 whitespace-pre-wrap break-words text-neutral-800">{description}</p>
				)
			)}

			<ul className="mt-1 flex flex-col gap-0.5 text-[13px] text-neutral-500">
				{lines.map((line, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: summary lines can repeat and have no id.
					<li key={index} className="break-words">
						{line}
					</li>
				))}
			</ul>
		</li>
	);
}
