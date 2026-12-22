import { AlertDialog } from "radix-ui";
import { m } from "../messages.ts";
import { BUTTON, BUTTON_DANGER, BUTTON_PRIMARY, DIM_DIALOG } from "./classes.ts";

type ConfirmDialogProps = {
	open: boolean;
	onOpenChange(open: boolean): void;
	title: string;
	description: string;
	confirmLabel: string;
	/** Styles the confirm button for an action that removes something. */
	danger?: boolean;
	onConfirm(): void;
};

export function ConfirmDialog({
	open,
	onOpenChange,
	title,
	description,
	confirmLabel,
	danger = false,
	onConfirm,
}: ConfirmDialogProps) {
	return (
		<AlertDialog.Root open={open} onOpenChange={onOpenChange}>
			<AlertDialog.Portal>
				<AlertDialog.Overlay className={`fixed inset-0 z-50 ${DIM_DIALOG}`} />
				<AlertDialog.Content className="fixed top-[20vh] left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-neutral-200 bg-white p-5 shadow-xl outline-none">
					<AlertDialog.Title className="text-base font-semibold text-neutral-900">
						{title}
					</AlertDialog.Title>
					<AlertDialog.Description className="mt-1.5 text-sm text-neutral-600">
						{description}
					</AlertDialog.Description>
					<div className="mt-5 flex justify-end gap-2">
						<AlertDialog.Cancel className={BUTTON}>{m.cancel}</AlertDialog.Cancel>
						<AlertDialog.Action
							className={danger ? BUTTON_DANGER : BUTTON_PRIMARY}
							onClick={onConfirm}
						>
							{confirmLabel}
						</AlertDialog.Action>
					</div>
				</AlertDialog.Content>
			</AlertDialog.Portal>
		</AlertDialog.Root>
	);
}
