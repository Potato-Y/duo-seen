import { X } from "lucide-react";
import { m } from "../messages.ts";
import { dismissToast, useToasts } from "../toast.ts";
import { IconButton } from "./icon-button.tsx";

export function Toaster() {
	const toasts = useToasts();
	return (
		<div
			role="status"
			aria-live="polite"
			className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2"
		>
			{toasts.map((toast) => (
				<div
					key={toast.id}
					className={`pointer-events-auto flex items-start gap-2 rounded-lg border ${toast.tone === "error" ? "border-red-200" : "border-neutral-200"} bg-white px-3 py-2 text-sm text-neutral-800 shadow-lg`}
				>
					<p className="flex-1 py-1 break-words">{toast.message}</p>
					<IconButton label={m.close} onClick={() => dismissToast(toast.id)}>
						<X size={14} />
					</IconButton>
				</div>
			))}
		</div>
	);
}
