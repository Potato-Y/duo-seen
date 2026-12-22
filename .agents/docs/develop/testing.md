# Testing

Tests run with Vitest. `npm test` runs every package.

## What a test asserts

- Assert what a caller can observe: a return value, a thrown `DomainError` code, a file on disk, an HTTP response, the text of an MCP result.
- Drive the code through its public entry point. In `packages/core` that is `index.ts`. In `apps/server` that is HTTP and MCP on a real server.
- Take the expected value from the requirement or from a fixture. Do not compute it with the code under test.
- Do not assert on private helpers, call order, or log output.
- Assert an error by its `code`, not by its message.

## Required tests

| Area | Test |
| --- | --- |
| Replay | The fixture log in `packages/core/src/fixtures/` replays to the committed expected state. This test protects every existing workbook. |
| Purity | `applyChange` returns the same result for the same input and leaves its input unchanged. An untouched sheet is the same object before and after. |
| Restore | For a log that uses every operation kind, the state after restoring revision N has the same title, info, and sheets as a replay to N. This holds for every N. |
| `prepare` | Each column type parses its valid inputs and rejects its invalid ones. A new option name creates the option. A type change converts or clears each cell. |
| CSV | A field with a comma, a quote, a line break, or Korean text survives a round trip through an independent CSV parser. |
| Body | `validateBody` rejects a self-referencing element, a missing child, an unknown component, an undeclared prop, and a `javascript:` URL. |
| Storage | A workbook written by one server instance loads in a new instance with the same state. A torn last line is dropped. A second server on the same data directory fails to start. |
| HTTP and MCP | A write through MCP appears on the event stream and in `GET /api/workbooks/:id`. A write without a reason through MCP fails. Every MCP tool is called at least once. |
| Guard | A foreign `Origin` and a foreign `Host` get 403. A body that is not JSON gets 415. With `--require-token`, a request without the token gets 401, and the bearer header, the query parameter, and the cookie each pass. |
| Export | The CSV and the XLSX hold the cells and no body text. The XLSX has no `docProps`. The HTML export escapes every text, renders every body component, and splits a large sheet into pages under the token limit. |
| Folders | A workbook that moves keeps its id and content, and the next write lands in the moved directory. A folder rename moves the workbooks inside. A path that leaves `workbooks/` is refused. A write that races a folder move is not lost. |
| Body renderer | One body with every catalog component renders its content, without a script or an image. |

## Server tests

- Start a real server on port 0 with a temporary data directory. Remove the directory after the test.
- Call MCP with the SDK client, not by calling tool handlers directly.
- Do not mock the file system. The files are the product.

## Web tests

- Test the pure parts with Vitest: the store that applies changes, the cell formatters, the timeline summaries in both languages, the library tree and its search, the name of a new sheet in `sheet-name.ts`, the edits of the body editor in `body-draft.ts`, the grid selection in `selection.ts`, the checked items of the library and the trash in `features/library/selection.ts`, the clipboard text in `clipboard.ts`, the choice of language in `language.ts`, the choice of theme in `theme.ts`, and the routes in `router.ts`.
- Check a UI change in a real browser before you call it done: `npm run build`, then `npm run e2e`. `workflow.md` describes the check.
- A class on an element does not prove that a person sees it. The grid's styles are in a cascade layer that comes after Tailwind's, so a utility class loses to a property that the grid sets. Check the computed style, or look at a screenshot.

## When you add an operation kind

1. Append lines that use the new kind to the fixture log. Do not edit existing lines.
2. Regenerate the expected state with `npx vitest run -u packages/core/src/replay.test.ts` and review the diff of `log-v1.expected.json`. Only new content may appear.
3. Add a step that uses the kind to `buildScenario` in `packages/core/src/fixtures/scenario.ts`. The restore test runs on that history.
