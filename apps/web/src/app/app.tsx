import { useEffect, useState } from "react";
import { LibraryPage, TrashPage } from "../features/library/index.ts";
import { SettingsPage } from "../features/settings/index.ts";
import { getSession } from "../shared/api.ts";
import { m } from "../shared/messages.ts";
import { Link, usePathname } from "../shared/navigation.tsx";
import { Toaster } from "../shared/ui/toaster.tsx";
import { isSameBuild, ownBuild } from "./build-check.ts";
import { matchRoute } from "./router.ts";
import { WorkbookShell } from "./workbook-shell.tsx";

/** Asks the server once which build it runs, and reports whether it differs from this page. */
function useBuildMismatch(): boolean {
	const [mismatch, setMismatch] = useState(false);
	useEffect(() => {
		const src = document.querySelector("script[type=module][src]")?.getAttribute("src") ?? null;
		getSession().then(
			(session) => setMismatch(!isSameBuild(ownBuild(src), session.web)),
			// A session that does not parse is itself the sign of another build.
			() => setMismatch(ownBuild(src) !== null),
		);
	}, []);
	return mismatch;
}

export function App() {
	const route = matchRoute(usePathname());
	const mismatch = useBuildMismatch();
	return (
		<>
			{mismatch && (
				<div
					role="alert"
					className="flex items-center justify-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900"
				>
					<span>{m.buildMismatch}</span>
					<button
						type="button"
						className="rounded border border-amber-400 px-2 py-0.5 font-medium hover:bg-amber-100"
						onClick={() => window.location.reload()}
					>
						{m.reload}
					</button>
				</div>
			)}
			{route.page === "list" && <LibraryPage />}
			{route.page === "workbook" && <WorkbookShell id={route.id} row={route.row} />}
			{route.page === "settings" && <SettingsPage />}
			{route.page === "trash" && <TrashPage />}
			{route.page === "missing" && (
				<main className="mx-auto max-w-xl px-6 py-10">
					<p className="font-medium text-neutral-900">{m.workbookMissing}</p>
					<Link href="/" className="mt-4 inline-block text-blue-700 underline">
						{m.backToList}
					</Link>
				</main>
			)}
			<Toaster />
		</>
	);
}
