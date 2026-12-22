// Tailwind class lists shared by many components.

export const FOCUS =
	"outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 focus-visible:ring-offset-white";

export const DIM_DIALOG = "bg-[color:light-dark(rgb(0_0_0/20%),rgb(0_0_0/50%))]";

export const DIM_DRAWER = "bg-[color:light-dark(rgb(0_0_0/15%),rgb(0_0_0/50%))]";

export const BUTTON = `inline-flex h-8 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-3 text-sm text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 ${FOCUS}`;

export const BUTTON_PRIMARY = `inline-flex h-8 items-center gap-1.5 rounded-md bg-neutral-900 px-3 text-sm text-white hover:bg-neutral-700 disabled:opacity-50 ${FOCUS}`;

export const BUTTON_DANGER = `inline-flex h-8 items-center gap-1.5 rounded-md bg-red-600 px-3 text-sm text-white hover:bg-red-500 disabled:opacity-50 ${FOCUS}`;

export const BUTTON_GHOST = `inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-sm text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-50 ${FOCUS}`;

export const INPUT = `w-full rounded-md border border-neutral-200 bg-white px-2 py-1.5 text-sm placeholder:text-neutral-400 focus:border-blue-500 ${FOCUS}`;

export const POPOVER =
	"z-50 rounded-lg border border-neutral-200 bg-white p-1 text-sm shadow-lg outline-none";

export const MENU_ITEM =
	"flex cursor-default select-none items-center gap-2 rounded px-2 py-1.5 outline-none data-[highlighted]:bg-neutral-100 data-[disabled]:opacity-40";
