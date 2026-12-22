import { Settings, Trash2 } from "lucide-react";
import type { ReactElement } from "react";
import { m } from "../../shared/messages.ts";
import { Menu, type MenuEntry } from "../../shared/ui/menu.tsx";

const PAGES: readonly MenuEntry[] = [
	{ kind: "page", label: m.trash, icon: <Trash2 size={14} />, href: "/trash" },
	{ kind: "page", label: m.settings, icon: <Settings size={14} />, href: "/settings" },
];

/** The pages that a person needs now and then, on the home page and below the sidebar. */
export function AppMenu({ trigger, align }: { trigger: ReactElement; align: "start" | "end" }) {
	return <Menu trigger={trigger} align={align} entries={PAGES} />;
}
