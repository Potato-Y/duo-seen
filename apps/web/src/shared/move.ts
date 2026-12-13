/**
 * The `after` of a `sheet.move`, `column.move`, or `row.move` that puts `source` in the place of
 * `target`. A source from before the target (left, or above) lands after it, a source from after
 * it lands before it.
 * `undefined` when the source is the target or either is missing: there is nothing to send.
 */
export function moveAfter<Id extends string>(
	ids: readonly Id[],
	source: Id,
	target: Id,
): Id | null | undefined {
	const from = ids.indexOf(source);
	const to = ids.indexOf(target);
	if (from === -1 || to === -1 || from === to) return undefined;
	return from < to ? target : (ids[to - 1] ?? null);
}
