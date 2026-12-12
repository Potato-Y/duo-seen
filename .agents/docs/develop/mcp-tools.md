# MCP tools

This is the reference for the MCP endpoint at `/mcp`. Tool names and parameters are a public contract. Read ADR 0008 and ADR 0009 before you change them.

## Rules

- A tool handler parses its arguments, calls one `WorkbookService` function, and formats the result as text.
- A result is one text block. Do not add `structuredContent`.
- Address a sheet by name or id, a column by name, and a select option by name. Address a row by id.
- Every write tool requires `reason` and rejects an empty one. One call writes one change.
- With default arguments, a result stays under about 8,000 tokens.
- Mark each read tool with `readOnlyHint: true`. Mark `delete_rows` with `destructiveHint: true`.
- Keep each tool description under 60 words. Say what the tool returns and when to use it.
- The server has at most 12 tools.

## Tools

| Tool | Arguments | Returns |
| --- | --- | --- |
| `list_workbooks` | | One line per workbook: id, title, `rev`, last update, sheets with row counts. |
| `get_workbook` | `workbook` | Title, `rev`, the info text, and per sheet its id, name, row count, and columns with types and options. |
| `read_rows` | `workbook`, `sheet`, `columns?`, `filter?`, `search?`, `row_ids?`, `offset?`, `limit?`, `max_cell_chars?` | CSV with a header, then a status line. |
| `read_body` | `workbook`, `sheet`, `row_id` | The body of one row as JSON, or a line that says the row has none. |
| `get_changes` | `workbook`, `since_rev?`, `limit?` | One line per change: `rev`, time, actor, reason, summary. |
| `describe_body_format` | | The body components with their props, and one example. |
| `create_workbook` | `title`, `info?`, `sheets?`, `reason` | The new workbook id and its sheets. |
| `edit_workbook` | `workbook`, `actions`, `reason` | The new `rev` and the ids that were created. |
| `write_rows` | `workbook`, `sheet`, `rows`, `reason` | The new `rev` and the ids of added rows, in order. |
| `delete_rows` | `workbook`, `sheet`, `row_ids`, `reason` | The new `rev`. |
| `write_body` | `workbook`, `sheet`, `row_id`, `body`, `reason` | The new `rev`. |

## `read_rows`

- `columns`: the column names to return. Default: all.
- `filter`: an object from column name to text. A row matches when the cell text equals the value without regard to case. For `multi_select`, it matches when one option equals the value.
- `search`: text that must appear in any returned column, without regard to case.
- `row_ids`: return exactly these rows.
- `offset` defaults to 0. `limit` defaults to 50 and is at most 500.
- `max_cell_chars` defaults to 200. A longer cell is cut and ends with `…[+N chars]`. Pass 0 for no limit.

The CSV header is `_id`, `_body`, then the columns. `_body` is `1` when the row has a body.

The status line reads `rows 1-50 of 213 matched (sheet has 480) | rev 57`.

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
| `update_column` | `sheet`, `column`, `name?`, `type?`, `options?` |
| `delete_column` | `sheet`, `column` |

## `write_rows`

`rows` is an array of `{ id?, cells, body? }`. An entry with an `id` updates that row and leaves unnamed columns unchanged. An entry without an `id` adds a row at the end. In `cells`, a key is a column name and `null` clears the cell.

## The agent name

The timeline shows the value of the `agent` query parameter of the MCP URL, for example `http://127.0.0.1:4820/mcp?agent=claude-code`. Without it, the server uses the client name that the MCP request carries, and then `agent`.

## Server instructions

The `instructions` text of the server stays under 500 characters. It tells an agent to call `get_workbook` first, to read only the columns and rows that it needs, to give a specific reason for every write, and to call `get_changes` with its last `rev` to see what a person changed.

## Errors

A tool returns an error result with one or two lines of text. The text names the bad argument and lists the valid values when the list is short.
