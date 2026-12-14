import type { KeyboardEvent } from "react";

/**
 * Whether an input method is still using this key. The Enter that ends a Korean syllable is such
 * a key, and the browser sends a second, plain Enter after it.
 */
export function isComposing(event: KeyboardEvent): boolean {
	return event.nativeEvent.isComposing || event.keyCode === 229;
}
