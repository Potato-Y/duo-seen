import { Dialog } from "radix-ui";
import type { ReactNode } from "react";

type DrawerProps = {
	open: boolean;
	onOpenChange(open: boolean): void;
	/** The accessible name of the drawer. */
	title: string;
	children: ReactNode;
};

/** A panel that slides over the page from the right edge. */
export function Drawer({ open, onOpenChange, title, children }: DrawerProps) {
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-40 bg-neutral-900/15" />
				<Dialog.Content
					aria-describedby={undefined}
					className="fixed inset-y-0 right-0 z-40 w-[min(380px,100vw)] border-l border-neutral-200 bg-white shadow-xl outline-none"
				>
					<Dialog.Title className="sr-only">{title}</Dialog.Title>
					{children}
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
