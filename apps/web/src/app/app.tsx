import { LibraryPage } from "../features/library/index.ts";
import { m } from "../shared/messages.ts";
import { Link, usePathname } from "../shared/navigation.tsx";
import { Toaster } from "../shared/ui/toaster.tsx";
import { matchRoute } from "./router.ts";
import { WorkbookShell } from "./workbook-shell.tsx";

export function App() {
	const route = matchRoute(usePathname());
	return (
		<>
			{route.page === "list" && <LibraryPage />}
			{route.page === "workbook" && <WorkbookShell id={route.id} row={route.row} />}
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
