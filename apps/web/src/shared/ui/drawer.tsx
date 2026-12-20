import { Dialog } from "radix-ui";
import type { ReactNode } from "react";
import { DIM_DRAWER } from "./classes.ts";

type DrawerProps = {
	open: boolean;
	onOpenChange(open: boolean): void;
	/** The accessible name of the drawer. */
	title: string;
	side?: "left" | "right";
	children: ReactNode;
};

const SIDE = {
	left: "left-0 w-[min(280px,100vw)] border-r",
	right: "right-0 w-[min(380px,100vw)] border-l",
} as const;

/** A panel that slides over the page from one edge, the right one by default. */
export function Drawer({ open, onOpenChange, title, side = "right", children }: DrawerProps) {
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<Dialog.Portal>
				<Dialog.Overlay className={`fixed inset-0 z-40 ${DIM_DRAWER}`} />
				<Dialog.Content
					aria-describedby={undefined}
					className={`fixed inset-y-0 z-40 ${SIDE[side]} border-neutral-200 bg-white shadow-xl outline-none`}
				>
					<Dialog.Title className="sr-only">{title}</Dialog.Title>
					{children}
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
