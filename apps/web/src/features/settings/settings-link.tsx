import { Settings } from "lucide-react";
import { m } from "../../shared/messages.ts";
import { Link } from "../../shared/navigation.tsx";
import { FOCUS } from "../../shared/ui/classes.ts";

/** A gear that opens the settings page, on the home page and beside the app name in the sidebar. */
export function SettingsLink() {
	return (
		<Link
			href="/settings"
			aria-label={m.settings}
			title={m.settings}
			className={`inline-flex size-7 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 ${FOCUS}`}
		>
			<Settings size={16} />
		</Link>
	);
}
