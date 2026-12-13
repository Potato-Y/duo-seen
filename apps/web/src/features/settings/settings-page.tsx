import { ArrowLeft } from "lucide-react";
import { useId } from "react";
import { LANGUAGE_NAMES, LANGUAGES, storeLanguage } from "../../shared/language.ts";
import { LOCALE, m } from "../../shared/messages.ts";
import { Link } from "../../shared/navigation.tsx";
import { showToast } from "../../shared/toast.ts";
import { FOCUS, INPUT } from "../../shared/ui/classes.ts";

/** The settings of this browser. A new language applies after a reload, as the formatters need. */
export function SettingsPage() {
	const languageId = useId();
	return (
		<main className="mx-auto w-full max-w-3xl px-6 py-10">
			<Link
				href="/"
				className={`inline-flex items-center gap-1.5 rounded-md text-sm text-neutral-600 hover:text-neutral-900 ${FOCUS}`}
			>
				<ArrowLeft size={14} />
				{m.backToList}
			</Link>
			<h1 className="mt-4 text-xl font-semibold text-neutral-900">{m.settings}</h1>
			<div className="mt-6 flex max-w-xs flex-col gap-1.5">
				<label htmlFor={languageId} className="text-xs font-medium text-neutral-500">
					{m.language}
				</label>
				<select
					id={languageId}
					className={INPUT}
					value={LOCALE}
					onChange={(event) => {
						const language = LANGUAGES.find((known) => known === event.target.value);
						if (language === undefined) return;
						if (storeLanguage(language)) window.location.reload();
						else showToast(m.settingsNotStored);
					}}
				>
					{LANGUAGES.map((language) => (
						<option key={language} value={language}>
							{LANGUAGE_NAMES[language]}
						</option>
					))}
				</select>
			</div>
		</main>
	);
}
