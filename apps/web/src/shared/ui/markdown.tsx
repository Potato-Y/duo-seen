import ReactMarkdown, { type Components } from "react-markdown";

// Agent-written text may come from an untrusted page: no raw HTML, no images (ADR 0010).
const COMPONENTS: Components = {
	a: ({ node: _node, ...props }) => (
		<a {...props} target="_blank" rel="noreferrer noopener" className="text-blue-700 underline" />
	),
};

const PROSE =
	"space-y-2 break-words [&_blockquote]:border-l-2 [&_blockquote]:border-neutral-200 [&_blockquote]:pl-3 [&_blockquote]:text-neutral-600 [&_code]:rounded [&_code]:bg-neutral-100 [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold [&_hr]:border-neutral-200 [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-neutral-50 [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_td]:border [&_td]:border-neutral-200 [&_td]:px-2 [&_th]:border [&_th]:border-neutral-200 [&_th]:px-2 [&_ul]:list-disc [&_ul]:pl-5";

export function Markdown({ text }: { text: string }) {
	return (
		<div className={PROSE}>
			<ReactMarkdown skipHtml disallowedElements={["img"]} components={COMPONENTS}>
				{text}
			</ReactMarkdown>
		</div>
	);
}
