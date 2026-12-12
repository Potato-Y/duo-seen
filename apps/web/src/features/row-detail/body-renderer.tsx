import { BODY_COMPONENTS, type Body, type BodyComponentName, isSafeUrl } from "@duo-seen/core";
import { defineCatalog, type Spec } from "@json-render/core";
import { defineRegistry, JSONUIProvider, Renderer } from "@json-render/react";
import { schema } from "@json-render/react/schema";
import { Fragment } from "react";
import { Markdown } from "../../shared/ui/markdown.tsx";

// The json-render catalog is built from the one in core, which validated every stored body
// (ADR 0010). No component has actions or state.

type Components = typeof BODY_COMPONENTS;

function entry<K extends BodyComponentName>(name: K) {
	const def: Components[K] = BODY_COMPONENTS[name];
	const props: Components[K]["props"] = def.props;
	return { props, slots: def.children ? ["default"] : [], description: def.description };
}

const catalog = defineCatalog(schema, {
	components: {
		Stack: entry("Stack"),
		Section: entry("Section"),
		Heading: entry("Heading"),
		Text: entry("Text"),
		Markdown: entry("Markdown"),
		List: entry("List"),
		Table: entry("Table"),
		KeyValue: entry("KeyValue"),
		Callout: entry("Callout"),
		Link: entry("Link"),
		Code: entry("Code"),
		Divider: entry("Divider"),
	} satisfies Record<BodyComponentName, unknown>,
	actions: {},
});

const GAP = { sm: "gap-1", md: "gap-3", lg: "gap-5" } as const;
const HEADING = { 1: "h3", 2: "h4", 3: "h5" } as const;
const HEADING_SIZE = { 1: "text-lg", 2: "text-base", 3: "text-sm" } as const;
const TONE = {
	info: "border-blue-200 bg-blue-50 text-blue-900",
	success: "border-emerald-200 bg-emerald-50 text-emerald-900",
	warning: "border-amber-200 bg-amber-50 text-amber-900",
	danger: "border-red-200 bg-red-50 text-red-900",
} as const;

const { registry } = defineRegistry(catalog, {
	components: {
		Stack: ({ props, children }) => (
			<div className={`flex flex-col ${GAP[props.gap ?? "md"]}`}>{children}</div>
		),
		Section: ({ props, children }) => (
			<section className="flex flex-col gap-2">
				<h4 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">
					{props.title}
				</h4>
				{children}
			</section>
		),
		Heading: ({ props }) => {
			const level = props.level ?? 2;
			const Tag = HEADING[level];
			return (
				<Tag className={`font-semibold text-neutral-900 ${HEADING_SIZE[level]}`}>{props.text}</Tag>
			);
		},
		Text: ({ props }) => <p className="whitespace-pre-wrap">{props.text}</p>,
		Markdown: ({ props }) => <Markdown text={props.text} />,
		List: ({ props }) => {
			const items = props.items.map((item, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: list items have no identity of their own.
				<li key={index}>{item}</li>
			));
			return props.ordered === true ? (
				<ol className="list-decimal pl-5">{items}</ol>
			) : (
				<ul className="list-disc pl-5">{items}</ul>
			);
		},
		Table: ({ props }) => (
			<div className="overflow-x-auto">
				<table className="w-full border-collapse text-left text-[13px]">
					<thead>
						<tr>
							{props.columns.map((column, index) => (
								<th
									// biome-ignore lint/suspicious/noArrayIndexKey: columns have no identity of their own.
									key={index}
									className="border border-neutral-200 bg-neutral-50 px-2 py-1 font-medium"
								>
									{column}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{props.rows.map((row, rowIndex) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own.
							<tr key={rowIndex}>
								{row.map((cell, cellIndex) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: cells have no identity of their own.
									<td key={cellIndex} className="border border-neutral-200 px-2 py-1 align-top">
										{cell}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		),
		KeyValue: ({ props }) => (
			<dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-1">
				{props.items.map((item, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: pairs have no identity of their own.
					<Fragment key={index}>
						<dt className="text-neutral-500">{item.key}</dt>
						<dd className="break-words">{item.value}</dd>
					</Fragment>
				))}
			</dl>
		),
		Callout: ({ props }) => (
			<div className={`rounded-md border px-3 py-2 ${TONE[props.tone]}`}>
				{props.title !== undefined && <p className="font-medium">{props.title}</p>}
				<p className="whitespace-pre-wrap">{props.text}</p>
			</div>
		),
		Link: ({ props }) => (
			<a
				href={isSafeUrl(props.href) ? props.href : undefined}
				target="_blank"
				rel="noreferrer noopener"
				className="text-blue-700 underline"
			>
				{props.text}
			</a>
		),
		Code: ({ props }) => (
			<pre className="overflow-x-auto rounded-md bg-neutral-50 p-2 font-mono text-[12px]">
				<code>{props.code}</code>
			</pre>
		),
		Divider: () => <hr className="border-neutral-200" />,
	},
});

function toSpec(body: Body): Spec {
	const elements = Object.fromEntries(
		Object.entries(body.elements).map(([key, element]) => [
			key,
			element.children === undefined
				? { type: element.type, props: element.props }
				: { type: element.type, props: element.props, children: element.children },
		]),
	);
	return { root: body.root, elements };
}

/** Renders a stored row body. Wrap it in an error boundary: a body is written by an agent. */
export function BodyRenderer({ body }: { body: Body }) {
	return (
		<JSONUIProvider registry={registry}>
			<Renderer spec={toSpec(body)} registry={registry} />
		</JSONUIProvider>
	);
}
