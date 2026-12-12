import * as z from "zod";
import { isSafeUrl } from "./column-types.ts";
import { invalid } from "./errors.ts";
import { type Body, type BodyElement, BodySchema } from "./model.ts";

// The component catalog for row bodies (ADR 0010). Adding a component is compatible.
// Removing one or changing its props breaks stored bodies.

export const MAX_BODY_ELEMENTS = 500;
/** The limit on a body as JSON text. It bounds what `read_body` returns and what each version adds to the log. */
export const MAX_BODY_CHARS = 60_000;

type ComponentDef = {
	readonly description: string;
	readonly props: z.ZodType<Record<string, unknown>>;
	readonly children: boolean;
};

const Text = z.string().max(20_000);

export const BODY_COMPONENTS = {
	Stack: {
		description: "Children stacked vertically.",
		props: z.strictObject({ gap: z.enum(["sm", "md", "lg"]).optional() }),
		children: true,
	},
	Section: {
		description: "A titled group of children.",
		props: z.strictObject({ title: Text }),
		children: true,
	},
	Heading: {
		description: "A heading.",
		props: z.strictObject({
			text: Text,
			level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
		}),
		children: false,
	},
	Text: {
		description: "A plain paragraph.",
		props: z.strictObject({ text: Text }),
		children: false,
	},
	Markdown: {
		description: "Markdown prose. Images and raw HTML are not rendered.",
		props: z.strictObject({ text: Text }),
		children: false,
	},
	List: {
		description: "A bullet list, or a numbered list when ordered is true.",
		props: z.strictObject({ items: z.array(Text).max(200), ordered: z.boolean().optional() }),
		children: false,
	},
	Table: {
		description: "A small table of text cells.",
		props: z.strictObject({
			columns: z.array(Text).min(1).max(20),
			rows: z.array(z.array(Text).max(20)).max(200),
		}),
		children: false,
	},
	KeyValue: {
		description: "Pairs of a label and a value.",
		props: z.strictObject({
			items: z.array(z.strictObject({ key: Text, value: Text })).max(100),
		}),
		children: false,
	},
	Callout: {
		description: "A highlighted note.",
		props: z.strictObject({
			tone: z.enum(["info", "success", "warning", "danger"]),
			title: Text.optional(),
			text: Text,
		}),
		children: false,
	},
	Link: {
		description: "A link. href must start with http://, https://, or mailto:.",
		props: z.strictObject({
			text: Text,
			href: z.string().max(2000).refine(isSafeUrl, "must start with http://, https://, or mailto:"),
		}),
		children: false,
	},
	Code: {
		description: "A block of code or preformatted text.",
		props: z.strictObject({ code: Text, language: z.string().max(40).optional() }),
		children: false,
	},
	Divider: {
		description: "A horizontal line.",
		props: z.strictObject({}),
		children: false,
	},
} as const satisfies Record<string, ComponentDef>;

export type BodyComponentName = keyof typeof BODY_COMPONENTS;

function isComponentName(type: string): type is BodyComponentName {
	return Object.hasOwn(BODY_COMPONENTS, type);
}

function issues(error: z.ZodError): string {
	return error.issues
		.map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ` : "") + issue.message)
		.join("; ");
}

function validateElement(
	key: string,
	element: BodyElement,
	keys: ReadonlySet<string>,
): BodyElement {
	if (!isComponentName(element.type)) {
		const known = Object.keys(BODY_COMPONENTS).join(", ");
		throw invalid(`Body element "${key}" has unknown type "${element.type}". Types: ${known}.`);
	}
	const def: ComponentDef = BODY_COMPONENTS[element.type];
	const props = def.props.safeParse(element.props);
	if (!props.success) {
		throw invalid(
			`Body element "${key}" (${element.type}) has invalid props. ${issues(props.error)}`,
		);
	}
	const children = element.children ?? [];
	if (children.length > 0 && !def.children) {
		throw invalid(`Body element "${key}" (${element.type}) cannot have children.`);
	}
	const missing = children.find((child) => !keys.has(child));
	if (missing !== undefined) {
		throw invalid(`Body element "${key}" lists the child "${missing}", which does not exist.`);
	}
	return children.length > 0
		? { type: element.type, props: props.data, children }
		: { type: element.type, props: props.data };
}

/**
 * Checks a body before it is stored. json-render's own validators accept an element that is
 * its own child, which crashes the renderer, so the tree check here is ours (ADR 0010).
 */
export function validateBody(input: unknown): Body {
	const parsed = BodySchema.safeParse(input);
	if (!parsed.success) {
		throw invalid(
			`Invalid body. ${issues(parsed.error)} A body is { "root": key, "elements": { key: { "type", "props", "children"? } } }.`,
		);
	}
	const { root, elements } = parsed.data;
	const keys = new Set(Object.keys(elements));
	if (keys.size > MAX_BODY_ELEMENTS) {
		throw invalid(
			`A body can have at most ${MAX_BODY_ELEMENTS} elements. This one has ${keys.size}.`,
		);
	}
	if (!keys.has(root)) throw invalid(`The body root "${root}" is not a key of elements.`);
	const size = JSON.stringify(parsed.data).length;
	if (size > MAX_BODY_CHARS) {
		throw invalid(
			`A body can be at most ${MAX_BODY_CHARS} characters of JSON. This one is ${size}. Move long text into several rows or shorten it.`,
		);
	}

	const checked: Record<string, BodyElement> = {};
	for (const [key, element] of Object.entries(elements)) {
		checked[key] = validateElement(key, element, keys);
	}

	// Every element must be reachable from the root exactly once: no cycle, no shared child.
	const seen = new Set<string>();
	const pending = [root];
	for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
		if (seen.has(key)) {
			throw invalid(`Body element "${key}" is used more than once. Each element has one parent.`);
		}
		seen.add(key);
		pending.push(...(checked[key]?.children ?? []));
	}
	const unreachable = [...keys].find((key) => !seen.has(key));
	if (unreachable !== undefined) {
		throw invalid(`Body element "${unreachable}" is not reachable from the root.`);
	}
	return { root, elements: checked };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Renders a JSON Schema node as a short type signature, such as `{text: string, level?: 1 | 2 | 3}`. */
function signature(schema: unknown): string {
	if (!isRecord(schema)) return "unknown";
	if (Array.isArray(schema.enum)) return schema.enum.map((v) => JSON.stringify(v)).join(" | ");
	if ("const" in schema) return JSON.stringify(schema.const);
	if (Array.isArray(schema.anyOf)) return schema.anyOf.map(signature).join(" | ");
	if (schema.type === "array") return `${signature(schema.items)}[]`;
	if (schema.type === "object") {
		const required = new Set(Array.isArray(schema.required) ? schema.required : []);
		const props = isRecord(schema.properties) ? Object.entries(schema.properties) : [];
		const fields = props.map(
			([name, prop]) => `${name}${required.has(name) ? "" : "?"}: ${signature(prop)}`,
		);
		return `{${fields.join(", ")}}`;
	}
	return typeof schema.type === "string" ? schema.type : "unknown";
}

const EXAMPLE: Body = {
	root: "page",
	elements: {
		page: { type: "Stack", props: {}, children: ["title", "facts", "note"] },
		title: { type: "Heading", props: { text: "Summary", level: 2 } },
		facts: {
			type: "KeyValue",
			props: { items: [{ key: "Founded", value: "2011" }] },
		},
		note: { type: "Markdown", props: { text: "Source: **annual report**, page 12." } },
	},
};

/** The text that tells an agent how to write a body. Generated from the catalog, so it cannot drift. */
export function describeBodyCatalog(): string {
	const components = Object.entries(BODY_COMPONENTS).map(([name, def]: [string, ComponentDef]) => {
		const props = signature(z.toJSONSchema(def.props));
		return `- ${name} ${props}${def.children ? " + children" : ""}: ${def.description}`;
	});
	return [
		'A body is JSON: {"root": "<key>", "elements": {"<key>": {"type": "<Component>", "props": {...}, "children": ["<key>"]}}}.',
		`Keys are any strings. Every element must be reachable from root exactly once. At most ${MAX_BODY_ELEMENTS} elements and ${MAX_BODY_CHARS} characters of JSON. Only components marked "+ children" take children. No other fields are allowed.`,
		"Components:",
		...components,
		`Example: ${JSON.stringify(EXAMPLE)}`,
	].join("\n");
}
