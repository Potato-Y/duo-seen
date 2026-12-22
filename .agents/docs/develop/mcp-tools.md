# MCP tools

This is the reference for the MCP endpoint at `/mcp`. Tool names and parameters are a public contract. Read ADR 0008 and ADR 0009 before you change them.

## Rules

- A tool handler parses its arguments, calls one `WorkbookService` function, and formats the result as text.
- A result is one text block. Do not add `structuredContent`.
- Address a workbook by its id or by the reference `duo-seen:<id>`, which the web client copies for a person (ADR 0019). A result shows the bare id.
- Address a sheet by name or id, a column by name, and a select option by name. Address a row by id.
- Every write tool requires `reason` and rejects an empty one. One call of a tool that edits a workbook writes one change. `edit_library` moves directories, so each of its actions stands on its own (ADR 0017).
- With default arguments, a result stays under about 8,000 tokens. `read_body` is the exception: it returns one whole body, which `validateBody` limits to 60,000 characters of JSON. `read_rows` and `get_changes` stop at 6,000 estimated tokens and say how to continue. The estimate counts one token per non-ASCII character, because Korean text costs about that.
- Mark each read tool with `readOnlyHint: true`. Mark `delete_rows` and `edit_library` with `destructiveHint: true`.
- Keep each tool description under 60 words. Say what the tool returns and when to use it.
- The server has at most 14 tools (ADR 0017).

## Tools

| Tool | Arguments | Returns |
| --- | --- | --- |
| `list_workbooks` | `folder?`, `trash?` | One line per workbook, newest first: id, title, folder, `rev`, last update, sheets with row counts. `folder` limits the list to that folder and the folders inside it. A folder is shown as `/` for the root or `/a/b`. It stops at the same token limit as `read_rows` and counts the rest. With `trash: true`, one line per workbook in the trash instead: id, title, the folder it was in, when it was deleted, by whom, and the reason. |
| `get_workbook` | `workbook`, `max_info_chars?` | Title, folder, `rev`, the info text, and per sheet its id, name, row count, and columns with types and options. `max_info_chars` defaults to 4000. Pass 0 for no limit. A column lists at most 30 options and counts the rest. |
| `read_rows` | `workbook`, `sheet`, `columns?`, `filter?`, `search?`, `row_ids?`, `offset?`, `limit?`, `max_cell_chars?` | CSV with a header, then a status line. |
| `read_body` | `workbook`, `sheet`, `row_id` | The body of one row as JSON, or a line that says the row has none. |
| `get_changes` | `workbook`, `since_rev?`, `limit?` | One line per change, oldest first: `rev`, time, actor, description, summary. With `since_rev`, the changes after it. Without it, the latest `limit` changes. `limit` defaults to 50. |
| `describe_body_format` | | The body components with their props, and one example. |
| `export_workbook` | `workbook`, `format`, `sheet?`, `lang?` | The URL of the HTTP export route on this server, one line. `format` is `xlsx`, `csv`, `html`, or `html_zip`. `sheet` is required for `csv`. `lang` is `en` (default) or `ko`. When the server requires the token, a second line says to send it as `Authorization: Bearer`. It writes no file and returns no file content. |
| `create_workbook` | `title`, `info?`, `sheets?`, `folder?`, `reason` | The new workbook id and its sheets. `folder` is a path such as `research/batteries`. A missing folder is created. |
| `edit_workbook` | `workbook`, `actions`, `reason` | The new `rev` and the ids that were created. |
| `write_rows` | `workbook`, `sheet`, `rows`, `reason` | The new `rev` and the ids of added rows, in order, with consecutive ids as a range such as `r1-r120`. |
| `delete_rows` | `workbook`, `sheet`, `row_ids`, `reason` | The new `rev`. |
| `edit_library` | `actions`, `reason` | One line per action that ran. |
| `write_body` | `workbook`, `sheet`, `row_id`, `body`, `reason` | The new `rev`. |
| `restore_version` | `workbook`, `rev`, `reason` | The new `rev`. One change that brings the workbook back to how it was right after `rev`. Its reason shows in the timeline. |

## `read_rows`

- `columns`: the column names to return. Default: all.
- `filter`: an object from column name to text. A row matches when the cell text equals the value without regard to case. For `multi_select`, it matches when one option equals the value.
- `search`: text that must appear in any returned column, without regard to case.
- `row_ids`: return exactly these rows.
- `offset` defaults to 0. `limit` defaults to 50 and is at most 500.
- `max_cell_chars` defaults to 200. A longer cell is cut and ends with `…[+N chars]`. Pass 0 for no limit.

The CSV header is `_id`, `_body`, then the columns. `_body` is `1` when the row has a body.

The status line reads `rows 1-50 of 213 matched (sheet has 480) | rev 57`. When the result stops early, it ends with `| stopped at the size limit, continue with offset 31`.

## `edit_workbook` actions

`actions` is an array. Each entry has an `action` field.

| `action` | Other fields |
| --- | --- |
| `set_title` | `title` |
| `set_info` | `info` |
| `add_sheet` | `name`, `columns?: { name, type, options? }[]` |
| `rename_sheet` | `sheet`, `name` |
| `delete_sheet` | `sheet` |
| `add_column` | `sheet`, `name`, `type`, `options?`, `after?` |
| `update_column` | `sheet`, `column`, `name?`, `type?`, `options?`, `rename_options?` |
| `delete_column` | `sheet`, `column` |
| `move_sheet` | `sheet`, `after` |
| `move_column` | `sheet`, `column`, `after` |

In a move, `after` is the name of the sheet or column to follow, or `null` for the first position.

`options` is the full list of option names. An option that is left out is removed and cleared from its cells. `rename_options` maps an old option name to a new one. A renamed option keeps its id, so its cells keep their value.

Every action resolves a sheet or column name against the workbook as it was before the call. An action cannot refer to a sheet or a column that an earlier action of the same call adds. `add_sheet` takes `columns` for that reason.

## `edit_library` actions

`actions` is an array. Each entry has an `action` field. A folder is a path such as `research/batteries`, and `""` is the top level.

| `action` | Other fields | Effect |
| --- | --- | --- |
| `move_workbook` | `workbook`, `folder` | Moves the workbook. A missing folder is created. |
| `delete_workbook` | `workbook` | Moves the workbook to the trash, with the reason in its record. |
| `restore_workbook` | `workbook`, `folder?` | Moves the workbook out of the trash into `folder`, or into the folder it was in. |
| `create_folder` | `path` | Creates the folder and its missing parents. |
| `move_folder` | `from`, `to` | Moves or renames a folder. `to` is the whole new path. |
| `delete_folder` | `path` | Moves every workbook in the folder, at any depth, to the trash, then removes the folder. |

Actions run in order. The first one that fails stops the call: the result is an error that lists the lines of the actions that ran, then `stopped at action N (<action>): <error>`, then how many later actions did not run. The actions that ran stay done. No action deletes for good: only the person can (ADR 0017).

## `get_changes`

Without `since_rev`, the result starts with a line that says from which `rev` it lists, when earlier changes exist.

The description of a change is the text that a person wrote for it later, or else its reason. A change that only edits a description is not listed. A reason longer than 300 characters is cut.

## `write_rows`

`rows` is an array of `{ id?, cells?, body?, after? }`. An entry with an `id` updates that row and leaves unnamed columns unchanged. An entry without an `id` adds a row at the end. In `cells`, a key is a column name and `null` clears the cell. `after` puts the row after the row with that id, or first when it is `null`. It must name a row that exists before the call. An entry with only `id` and `after` moves a row.

## The agent name

The timeline shows the value of the `agent` query parameter of the MCP URL, for example `http://127.0.0.1:4820/mcp?agent=claude-code`. Without it, the server uses the client name that the MCP request carries, and then `agent`. Only clients of the 2026-07-28 protocol revision send their name with a request, so an older client without the parameter appears as `agent`.

## Server instructions

The `instructions` text of the server stays under 500 characters. It tells an agent that `duo-seen:<id>` names a workbook, to call `get_workbook` first, to read only the columns and rows that it needs, to give a specific reason for every write, and to call `get_changes` with its last `rev` to see what a person changed.

## Errors

A tool returns an error result with one or two lines of text. The text names the bad argument and lists the valid values when the list is short.
