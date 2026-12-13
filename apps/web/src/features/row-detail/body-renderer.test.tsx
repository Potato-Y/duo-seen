import { BODY_COMPONENTS, validateBody } from "@duo-seen/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { BodyRenderer } from "./body-renderer.tsx";

// One element of every component in the catalog. An upgrade of json-render must keep this
// rendering (ADR 0010).
const BODY = validateBody({
	root: "page",
	elements: {
		page: {
			type: "Stack",
			props: { gap: "lg" },
			children: [
				"section",
				"heading",
				"text",
				"markdown",
				"list",
				"table",
				"pairs",
				"callout",
				"link",
				"code",
				"divider",
			],
		},
		section: { type: "Section", props: { title: "section-title" }, children: ["nested"] },
		nested: { type: "Text", props: { text: "nested-text" } },
		heading: { type: "Heading", props: { text: "heading-text", level: 1 } },
		text: { type: "Text", props: { text: "plain-text" } },
		markdown: {
			type: "Markdown",
			props: { text: "**bold-text** <script>x</script> ![alt](https://example.com/a.png)" },
		},
		list: { type: "List", props: { items: ["item-one", "item-two"], ordered: true } },
		table: { type: "Table", props: { columns: ["col-a"], rows: [["cell-a"]] } },
		pairs: { type: "KeyValue", props: { items: [{ key: "key-a", value: "value-a" }] } },
		callout: {
			type: "Callout",
			props: { tone: "danger", title: "callout-title", text: "callout-text" },
		},
		link: { type: "Link", props: { text: "link-text", href: "https://example.com/page" } },
		code: { type: "Code", props: { code: "code-text", language: "ts" } },
		divider: { type: "Divider", props: {} },
	},
});

test("the test body uses every component of the catalog", () => {
	const used = new Set(Object.values(BODY.elements).map((element) => element.type));
	expect([...used].sort()).toEqual(Object.keys(BODY_COMPONENTS).sort());
});

test("every component renders its content", () => {
	const html = renderToStaticMarkup(<BodyRenderer body={BODY} />);
	for (const text of [
		"section-title",
		"nested-text",
		"heading-text",
		"plain-text",
		"<strong>bold-text</strong>",
		"item-one",
		"cell-a",
		"key-a",
		"value-a",
		"callout-title",
		"callout-text",
		"link-text",
		"code-text",
		"<hr",
		"<ol",
	]) {
		expect(html, text).toContain(text);
	}
});

test("a body renders no script, no image, and a link that does not leak the referrer", () => {
	const html = renderToStaticMarkup(<BodyRenderer body={BODY} />);
	expect(html).not.toContain("<script");
	expect(html).not.toContain("<img");
	expect(html).toMatch(/<a [^>]*href="https:\/\/example\.com\/page"[^>]*rel="noreferrer noopener"/);
});
