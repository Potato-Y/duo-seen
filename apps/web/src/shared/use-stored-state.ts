import { useCallback, useState } from "react";

// A layout choice that belongs to this browser, kept in `localStorage` as JSON.

function read<T>(key: string, parse: (stored: unknown) => T): T {
	try {
		return parse(JSON.parse(localStorage.getItem(key) ?? "null"));
	} catch {
		return parse(null);
	}
}

/** `parse` turns what was stored, `null` when nothing was, into a value. */
export function useStoredState<T>(
	key: string,
	parse: (stored: unknown) => T,
): [T, (next: T) => void] {
	const [value, setValue] = useState(() => read(key, parse));
	const store = useCallback(
		(next: T) => {
			setValue(next);
			try {
				localStorage.setItem(key, JSON.stringify(next));
			} catch {
				// Storage is full or disabled. The choice still applies until the page closes.
			}
		},
		[key],
	);
	return [value, store];
}
