# HTTP API

This is the reference for the routes that the web client uses. The server serves them under `/api`. MCP is at `/mcp` and is described in `mcp-tools.md`. Every other path returns the web client.

## Rules for every request

- `Host` must name the address that the server listens on, or the host of an origin listed in `DUO_SEEN_ALLOWED_ORIGINS`. `Origin`, when present, must have the same host as `Host` or be in that list. Otherwise the server answers 403.
- A server that listens on every interface accepts any `Host`, because it cannot know its public name. It always requires the token.
- A request with a body must have `Content-Type: application/json`. Otherwise the server answers 415 with the code `invalid_input`.
- When the server requires the token, a request without it gets 401. The token comes from `Authorization: Bearer <token>`, the cookie `duo_seen_token`, or the query parameter `token`. A page request with a valid `token` parameter sets the cookie.
- An error has the body `{ "error": { "code", "message" } }`. An error that is not the caller's fault is a 500 with the code `internal`.
- Every response carries a `Content-Security-Policy` that lets the page load scripts, styles, and images from this server only.

| `code` | Status |
| --- | --- |
| `invalid_input` | 400 |
| `unauthorized` | 401 |
| `forbidden` | 403 |
| `not_found` | 404 |
| `conflict` | 409 |

## Routes

| Method and path | Body | Returns |
| --- | --- | --- |
| `GET /api/workbooks` | | `{ folders, workbooks }`. `folders` is every folder path, sorted, empty folders included. `workbooks` is `WorkbookSummary[]`: `id`, `title`, `folder`, `rev`, `updatedAt`, and per sheet `id`, `name`, `rows`. |
| `POST /api/workbooks` | `{ title, folder?, sheets? }` | 201 and the new `Workbook`. Each of `sheets`, `{ name, columns?: [{ name, type, options? }] }`, adds a sheet, as the `sheets` of `create_workbook` do. Without them it has the sheet `Sheet 1` with the text column `Name`. A missing folder on the path is created. |
| `POST /api/workbooks/:id/move` | `{ folder }` | `{ folder }`. Moves the workbook. A missing folder on the path is created. 409 when it is already there. |
| `POST /api/folders` | `{ path }` | 201 and `{ path }`. Creates the folder and its missing parents. 409 when it exists. |
| `POST /api/folders/move` | `{ from, to }` | `{ path }`. Renames or moves a folder. `to` is the whole new path, and its missing parents are created. 409 when `to` exists. 400 when `to` is `from` or inside it, or when the move would nest folders more than 8 levels deep. |
| `POST /api/folders/delete` | `{ path }` | 204. Every workbook in the folder, at any depth, goes to the trash, and the folder and the folders inside it are removed. 409 when it holds anything else, such as a file of a person, and then nothing moves. A file that the operating system adds on its own, such as `.DS_Store`, does not count. |
| `GET /api/trash` | | `TrashEntry[]`, newest first: `id`, `title`, `folder` (the folder it was in), `deletedAt`, `actor` (`null` for an entry from an older version), `reason`. |
| `POST /api/trash/:id/restore` | `{ folder? }` | `{ folder }`. Moves the workbook out of the trash into `folder`, or into the folder it was in. A missing folder on the path is created. 409 when that folder has an item by its id, or the workbook is in the tree already. |
| `DELETE /api/trash/:id` | | 204. Deletes the workbook in the trash for good. Only the role `owner` may (ADR 0017). |
| `GET /api/events` | | A Server-Sent Events stream of `library` events. |
| `GET /api/workbooks/:id` | | The full `Workbook`, bodies included. |
| `DELETE /api/workbooks/:id` | | 204. The workbook moves to the trash with a record. 409 when the trash holds its id already. |
| `POST /api/workbooks/:id/changes` | `{ inputs: OpInput[], reason?: string }` | `{ change }`: the `Change` that was written, or `null` when the inputs changed nothing. |
| `GET /api/workbooks/:id/changes?before=<rev>&limit=<n>` | | `Change[]`, newest first, with `rev` below `before`. `limit` defaults to 50 and is at most 200. |
| `POST /api/workbooks/:id/restore` | `{ rev, reason? }` | `{ change }`: the `Change` that restored revision `rev`, with `reason` in its `reason`. 409 when nothing differs. |
| `GET /api/workbooks/:id/events?since=<rev>` | | A Server-Sent Events stream. |
| `GET /api/workbooks/:id/export.xlsx` | | The workbook as XLSX, one worksheet per sheet. No bodies. |
| `GET /api/workbooks/:id/export.html?lang=<en\|ko>` | | The workbook as one HTML file, with the row bodies. |
| `GET /api/workbooks/:id/export-html.zip?lang=<en\|ko>` | | The workbook as a zip of small HTML pages, with the row bodies. ADR 0014 gives the layout. |
| `GET /api/workbooks/:id/sheets/:sheetId/export.csv` | | One sheet as CSV, without the `_id` column. No bodies. |
| `GET /api/session` | | `{ actor, role, version, web }` for the caller. `web` is the entry script of the web build that the server process started with, or `null` without one. A page compares it with its own script and warns when they differ. |

## `OpInput`

`OpInput` is what a client sends. `prepare` turns it into the operations in `data-format.md`. A client never sends ids for new items, `prev`, or `names`.

| `op` | Fields |
| --- | --- |
| `workbook.update` | `title?`, `info?` |
| `sheet.add` | `name`, `columns?: { name, type, options? }[]`, `after?` |
| `sheet.update` | `sheetId`, `name` |
| `sheet.delete` | `sheetId` |
| `sheet.move` | `sheetId`, `after` |
| `column.add` | `sheetId`, `name`, `type`, `options?: string[]`, `after?` |
| `column.update` | `sheetId`, `columnId`, `name?`, `type?`, `options?: { id?, name }[]` |
| `column.delete` | `sheetId`, `columnId` |
| `column.move` | `sheetId`, `columnId`, `after` |
| `row.add` | `sheetId`, `cells?`, `body?`, `after?` |
| `row.update` | `sheetId`, `rowId`, `cells` |
| `row.delete` | `sheetId`, `rowId` |
| `row.move` | `sheetId`, `rowId`, `after` |
| `body.set` | `sheetId`, `rowId`, `body` |
| `change.annotate` | `rev`, `reason` |

- `after` is an id, `null` for the first position, or absent for the last position. A move must give `after`: an id or `null`. A move to the place where the item already is changes nothing.
- `cells` maps a column id to a cell input. `null` clears the cell.
- A cell input is the value in state or text that the column type can parse. A `select` cell takes an option name. A `multi_select` cell takes an array of option names. A name that the column does not have yet becomes a new option.
- `column.update` with `options` gives the full list. An entry with an `id` keeps or renames that option. An entry without an `id` is new. An option that is missing from the list is removed, and `prepare` clears it from every cell.
- `column.update` with `type` converts each cell through its text form. A cell that the new type cannot parse becomes empty. Between `select` and `multi_select`, a cell keeps its options, and a `select` cell keeps the first one.
- A name is unique among its siblings without regard to case. A column name cannot start with `_`.
- A duplicate name gives `conflict`. An unknown id gives `not_found`. Any other bad input gives `invalid_input`.
- `change.annotate` is allowed only for a change whose actor is a `user`.

## Folders

A folder path is a string of names joined by `/`. The root is `""`. The service parses every path with `FolderPathSchema` from core. A name that is taken in the same folder, without regard to case, gives `conflict`. See ADR 0013.

## The event stream

Each event has the name `change`, the `rev` as its id, and the `Change` as JSON data.

- The stream first sends every change after `since`, then each new change. Without `since` it starts at the current revision.
- The server sends a comment line every 25 seconds to keep the connection open.
- Both streams, `/api/workbooks/:id/events` and `/api/events`, also send an event named `library` with the data `{}` when the tree or the trash changes: a workbook is created, deleted, moved, restored from the trash, deleted for good, or gets a new title, or a folder is created, moved, or deleted. A client then loads `GET /api/workbooks` again, and the trash page loads `GET /api/trash`. A page holds one stream, so a workbook page gets its `library` events on the workbook's stream.
- A client applies a change only when its `rev` is the client's `rev` plus one. It ignores a lower `rev`. On a higher `rev` it loads the workbook again.
- The web client closes its stream on `pagehide` and connects again when the page comes back from the back/forward cache (`pageshow` with `persisted`): Chrome keeps a cached page's connection open and opens at most six to one server. A workbook page connects again with `since` set to the last `rev` it received.
