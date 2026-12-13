/**
 * A rough token count. Clients count a result in tokens, and Korean text takes about one token
 * per character where English takes about one per four.
 */
export function estimateTokens(text: string): number {
	let wide = 0;
	for (let index = 0; index < text.length; index += 1) {
		if (text.charCodeAt(index) > 0x7f) wide += 1;
	}
	return wide + Math.ceil((text.length - wide) / 4);
}
