# Project structure

## Top level

```
AGENTS.md                 instructions for AI agents, in Korean
README.md                 what the app is, how to install and run it
README.ko.md              the same text in Korean
package.json              npm workspace root, shared dev dependencies, scripts
biome.json                lint, format, and import boundary rules
tsconfig.base.json        compiler options shared by every package
Dockerfile
.agents/docs/develop/     this guide
.agents/docs/adr/         ADRs, a git submodule
.github/workflows/        CI and release
packages/core/            @duo-seen/core
apps/server/              duo-seen, the server that a user runs
apps/web/                 @duo-seen/web
e2e/run.mjs               the browser check of the built app, in Firefox
e2e/drag.mjs              the real mouse and keyboard check, in Chrome
```

## `packages/core/src`

One file per concept. No subfolders until a concept needs more than three files.

| File | Contents |
| --- | --- |
| `model.ts` | `Workbook`, `Sheet`, `Column`, `Row`, `CellValue`, `Actor`, id types. |
| `ops.ts` | `Op`, `OpInput`, `Change`, and their zod schemas. |
| `apply.ts` | `applyChange`, `replay`. |
| `prepare.ts` | `prepare`, `prepareCreate`, `prepareRestore`: what a client sent, as explicit `Op[]`. |
| `diff.ts` | `diff`: the operations that turn one workbook into another. Used by restore. |
| `column-types.ts` | `parseCell` and `formatCell`: one `switch` case per column type in each. |
| `csv.ts` | `toCsv`, `sheetToCsv`. |
| `body.ts` | The body catalog, `validateBody`, `describeBodyCatalog`. |
| `summary.ts` | `summarizeChange`: a change as short text, given message templates. |
| `names.ts` | `collectNames`: the display names that a change records. `rowLabel`. |
| `ids.ts` | `slugify`: a name as a safe file name. |
| `folders.ts` | `FolderPathSchema` and the helpers for folder paths. |
| `tokens.ts` | `estimateTokens`: the size of a text for an agent. |
| `access.ts` | `Role`, `Action`, `can`. |
| `errors.ts` | `DomainError` and its codes. |
| `index.ts` | The public API of the package. |

## `apps/server/src`

Folders follow the layers of a request.

| Folder | Contents | May import |
| --- | --- | --- |
| `cli.ts`, `config.ts` | Parse flags and environment into `Config`, start the server. | everything below |
| `http/` | The Hono app, routes, the guard (`Host`, `Origin`, token, content type), SSE. | `service/`, core |
| `mcp/` | The MCP handler, one file per group of tools, text formatting for results. | `service/`, core |
| `service/` | `WorkbookService`: the functions that routes and tools call. Role checks. | `store/`, `export/`, core |
| `store/` | `WorkbookStore`: state in memory, the write queue, subscribers. | `storage/`, core |
| `storage/` | File system code: the log, the snapshot, the lock, the workbook list, the trash. | core |
| `export/` | XLSX export, HTML export (`html.ts`), and the zip writer (`zip.ts`). CSV export is `sheetToCsv` from core. | core |

A folder imports only from the folders named in its row. `mcp/` is the only folder that imports the MCP SDK. `storage/` is the only folder that imports `node:fs`.

## `apps/web/src`

Folders follow features.

| Folder | Contents |
| --- | --- |
| `app/` | The entry point, the router, the page shells. `workbook-shell.tsx` holds the left sidebar and stays mounted while the workbook changes. |
| `features/library/` | The tree of folders and workbooks: the home page with its search, and the left sidebar of the workbook page. Create, move, rename, and delete. The trash page at `/trash` with its restore dialog. `folder-picker.tsx` is the list of folders of the move dialog and the restore dialog. `build-tree.ts` holds the pure parts: the tree, the search, the free name of a new folder, and the targets of a move. The home page tree and the trash page share the checkboxes of several items, which the home page shows only after a click on its edit button: `selection.ts` holds the checked items, the targets of a delete of them, and `useRunEach`, which sends one request per item; `selection-bar.tsx` is the bar with the count and the actions. |
| `features/workbook/` | The workbook page: header, info area, sheet tabs, the store that applies changes. `sheet-name.ts` holds the name of a new sheet, the first free `Sheet N` or `시트 N` of the page language. |
| `features/grid/` | The table, one renderer and one editor per column type, the column menu. `selection.ts` holds the selection and the inputs of a paste, a row move, and a row delete. `clipboard.ts` reads and writes the tab separated text of the clipboard. |
| `features/row-detail/` | The row panel, the row page at `/w/:workbookId/r/:sheetId/:rowId`, the body renderer, and the body editor. `body-draft.ts` holds the editor's pure edits. |
| `features/timeline/` | The timeline panel, description editing, restore. |
| `features/settings/` | The settings page at `/settings`, with the choice of language and of theme, and `AppMenu`, the menu that opens it and the trash page from the home page and from below the sidebar. |
| `shared/` | The API client, the SSE hook, UI primitives, `messages.ts`. `ui/name-box.tsx` is the text box in which a person names a new item or renames one, in the library tree and in a sheet tab. `move.ts` holds the one rule of a drop: the dragged item takes the place of its target. `language.ts` decides the page language. `theme.ts` stores the theme and applies it to `<html>`. |

`apps/web/public/theme.js` is copied to the build as it is. `index.html` loads it in `<head>`, before the app, to apply the stored theme before the first paint.

- A feature imports from `shared/` and from `@duo-seen/core`. A feature imports another feature only through that feature's `index.ts`.
- `shared/` imports no feature.
- Every user-visible string lives in `shared/messages.ts`. Add each new string to both `en` and `ko`.
- A default name that is stored as data, such as the title of a new workbook, is a message in the page language, like every other string (ADR 0018). A name already stored is not renamed.
- `messages.ts` reads the language once, at load, from `currentLanguage()` in `shared/language.ts`: the choice stored on the settings page, else the first browser language that the app has, else English. A new choice reloads the page, so `m`, `LOCALE`, and every `Intl` formatter built from it stay constants.

## Where new code goes

| You are adding | Put it in |
| --- | --- |
| A column type | `COLUMN_TYPES` in `model.ts`, one case in `parseCell` and one in `formatCell`, one renderer and one editor in `apps/web/src/features/grid/`. |
| An operation kind | `ops.ts`, `apply.ts`, `prepare.ts`, `diff.ts`, `summary.ts`, the fixture log, and `data-format.md`. |
| A body component | The catalog in `packages/core/src/body.ts`, the component in `apps/web/src/features/row-detail/`, and the HTML form in `apps/server/src/export/html.ts`. |
| An HTTP route | `apps/server/src/http/`, a function in `service/`, and `http-api.md`. |
| An MCP tool | `apps/server/src/mcp/`, the same service function as the HTTP route, and `mcp-tools.md`. |

## Tests and fixtures

A test file sits next to the file that it tests and ends in `.test.ts` or `.test.tsx`. Fixture files live in a `fixtures/` folder beside the tests that use them.
