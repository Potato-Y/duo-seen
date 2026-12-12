import type { ComponentProps, ReactNode } from "react";
import { FOCUS } from "./classes.ts";

type IconButtonProps = Omit<ComponentProps<"button">, "children" | "aria-label"> & {
	/** The accessible name, also shown as a tooltip. */
	label: string;
	children: ReactNode;
};

export function IconButton({ label, className = "", children, ...rest }: IconButtonProps) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			className={`inline-flex size-7 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-40 ${FOCUS} ${className}`}
			{...rest}
		>
			{children}
		</button>
	);
}
