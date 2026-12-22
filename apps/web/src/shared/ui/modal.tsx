import { Dialog } from "radix-ui";
import type { ReactNode } from "react";
import { DIM_DIALOG } from "./classes.ts";

type ModalProps = {
	open: boolean;
	onOpenChange(open: boolean): void;
	title: string;
	description?: string;
	children: ReactNode;
};

export function Modal({ open, onOpenChange, title, description, children }: ModalProps) {
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<Dialog.Portal>
				<Dialog.Overlay className={`fixed inset-0 z-50 ${DIM_DIALOG}`} />
				<Dialog.Content className="fixed top-[20vh] left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-neutral-200 bg-white p-5 shadow-xl outline-none">
					<Dialog.Title className="text-base font-semibold text-neutral-900">{title}</Dialog.Title>
					{description === undefined ? (
						<Dialog.Description className="sr-only">{title}</Dialog.Description>
					) : (
						<Dialog.Description className="mt-1.5 text-sm text-neutral-600">
							{description}
						</Dialog.Description>
					)}
					<div className="mt-4">{children}</div>
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
