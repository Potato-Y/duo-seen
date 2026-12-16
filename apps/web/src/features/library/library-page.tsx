import { useEffect, useState } from "react";
import { openLibraryStream } from "../../shared/api.ts";
import { APP_NAME, m } from "../../shared/messages.ts";
import { INPUT } from "../../shared/ui/classes.ts";
import { SettingsLink } from "../settings/index.ts";
import { reloadLibrary } from "./library-store.ts";
import { LibraryTree } from "./library-tree.tsx";

/** The home page: the library and a search of it. */
export function LibraryPage() {
	const [query, setQuery] = useState("");

	// A workbook page gets `library` events on its own stream. This page has no workbook.
	useEffect(
		() =>
			openLibraryStream({
				onOpen: () => void reloadLibrary(),
				onLibrary: () => void reloadLibrary(),
			}),
		[],
	);

	return (
		<main className="mx-auto w-full max-w-3xl px-6 py-10">
			<div className="flex items-center justify-between gap-2">
				<h1 className="text-xl font-semibold text-neutral-900">{APP_NAME}</h1>
				<SettingsLink />
			</div>
			<input
				type="search"
				aria-label={m.searchLibrary}
				className={`${INPUT} mt-5`}
				placeholder={m.searchLibrary}
				value={query}
				onChange={(event) => setQuery(event.target.value)}
			/>
			<section aria-label={m.workbooks} className="mt-6">
				<LibraryTree query={query} onClearQuery={() => setQuery("")} selectable />
			</section>
		</main>
	);
}
