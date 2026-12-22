import { ChevronRight } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "../navigation.tsx";
import { MENU_ITEM, POPOVER } from "./classes.ts";

export type MenuEntry =
	| {
			readonly kind: "item";
			readonly label: string;
			readonly icon?: ReactNode;
			readonly danger?: boolean;
			readonly disabled?: boolean;
			readonly onSelect: () => void;
	  }
	/** A page of the app. */
	| {
			readonly kind: "page";
			readonly label: string;
			readonly icon?: ReactNode;
			readonly href: string;
	  }
	/** A download. */
	| {
			readonly kind: "link";
			readonly label: string;
			readonly icon?: ReactNode;
			readonly href: string;
	  }
	| {
			readonly kind: "sub";
			readonly label: string;
			readonly icon?: ReactNode;
			readonly entries: readonly MenuEntry[];
	  }
	| { readonly kind: "separator" };

function renderEntries(entries: readonly MenuEntry[]): ReactNode[] {
	return entries.map((entry, index) => {
		const key = entry.kind === "separator" ? `separator-${index}` : entry.label;
		switch (entry.kind) {
			case "item":
				return (
					<DropdownMenu.Item
						key={key}
						className={`${MENU_ITEM} ${entry.danger === true ? "text-red-600" : ""}`}
						disabled={entry.disabled === true}
						onSelect={entry.onSelect}
					>
						{entry.icon}
						{entry.label}
					</DropdownMenu.Item>
				);
			case "page":
				return (
					<DropdownMenu.Item key={key} className={MENU_ITEM} asChild>
						<Link href={entry.href}>
							{entry.icon}
							{entry.label}
						</Link>
					</DropdownMenu.Item>
				);
			case "link":
				return (
					<DropdownMenu.Item key={key} className={MENU_ITEM} asChild>
						<a href={entry.href} download>
							{entry.icon}
							{entry.label}
						</a>
					</DropdownMenu.Item>
				);
			case "sub":
				return (
					<DropdownMenu.Sub key={key}>
						<DropdownMenu.SubTrigger className={MENU_ITEM}>
							{entry.icon}
							<span className="flex-1">{entry.label}</span>
							<ChevronRight size={14} />
						</DropdownMenu.SubTrigger>
						<DropdownMenu.Portal>
							<DropdownMenu.SubContent className={`${POPOVER} min-w-40`} sideOffset={4}>
								{renderEntries(entry.entries)}
							</DropdownMenu.SubContent>
						</DropdownMenu.Portal>
					</DropdownMenu.Sub>
				);
			case "separator":
				return <DropdownMenu.Separator key={key} className="my-1 h-px bg-neutral-100" />;
			default: {
				const unknown: never = entry;
				return unknown;
			}
		}
	});
}

type MenuProps = {
	/** A button element. It receives the props that open the menu. */
	trigger: ReactElement;
	entries: readonly MenuEntry[];
	align?: "start" | "end";
};

export function Menu({ trigger, entries, align = "start" }: MenuProps) {
	const content = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	// The trigger opens on pointerdown, so a drag that starts on it would leave the menu open.
	useEffect(() => {
		if (!open) return;
		const close = () => setOpen(false);
		document.addEventListener("dragstart", close);
		return () => document.removeEventListener("dragstart", close);
	}, [open]);
	return (
		// Not modal: a modal menu traps focus, so an editor that an item opens could not take it.
		<DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
			<DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
			<DropdownMenu.Portal>
				<DropdownMenu.Content
					ref={content}
					className={`${POPOVER} min-w-44`}
					align={align}
					sideOffset={4}
					onCloseAutoFocus={(event) => {
						// An item that opened an editor has focused it. Do not pull focus back to the trigger.
						const active = document.activeElement;
						if (active !== null && active !== document.body && !content.current?.contains(active)) {
							event.preventDefault();
						}
					}}
				>
					{renderEntries(entries)}
				</DropdownMenu.Content>
			</DropdownMenu.Portal>
		</DropdownMenu.Root>
	);
}
