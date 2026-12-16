# Data format

This is the reference for the files in a data directory. The format is a public contract. Read ADR 0003 and ADR 0004 before you change it.

## Data directory

```
<data-dir>/
	server.lock                 the running server: { "pid", "host", "port", "startedAt" }
	token                       the access token, mode 0600, created on first start
	workbooks/                  the tree of folders and workbooks (ADR 0013)
		<folder>/.../<workbook-id>/   a workbook, at any depth
	trash/<workbook-id>-<ts>/   a deleted workbook folder, moved here unchanged
	trash/<workbook-id>-<ts>.json   its trash record
```

The server refreshes the modification time of `server.lock` every 5 seconds. A second server on the same host refuses to start while the first process is alive. A server on another host or in another container refuses to start while the lock was refreshed in the last 15 seconds.

A directory under `workbooks/` that holds a regular file `changes.jsonl` is a workbook. The server ignores symbolic links there. A directory that holds neither `changes.jsonl` nor `workbook.json` is a folder, and it can hold workbooks and folders. A folder path is its names joined by `/`, and the root is the empty path. `FolderPathSchema` in `packages/core` defines a valid name: at most 60 characters, none of `/ \ : * ? " < > |`, no control character, no period at the start or the end, and at most 8 levels deep.

A workbook id is the name of its directory and is unique in the whole tree. Moving a workbook renames its directory and changes nothing inside it. It matches `^[\p{L}\p{N}][\p{L}\p{N}-]{0,63}$` in Unicode NFC. The server makes a new id from 10 random characters, `a` to `z` and `0` to `9`, with no part of the title (ADR 0015). An id made from the title by an older version stays valid. Copying a folder under a new name duplicates the workbook.

## Trash

A delete moves the workbook folder unchanged to `trash/<workbook-id>-<ts>/`, where `<ts>` is the time of the delete in ISO 8601 without `-`, `:`, and `.`, such as `20261216T093000123Z`. The server first writes the record `trash/<workbook-id>-<ts>.json`, then moves the folder (ADR 0017).

```json
{"id":"k3m9x2q7ab","title":"Cells","folder":"research/batteries","deletedAt":"2026-12-16T09:30:00.123Z","actor":{"kind":"agent","name":"claude-code"},"reason":"A duplicate of k8p2"}
```

| Field | Meaning |
| --- | --- |
| `folder` | The folder it was in. `""` is the root. |
| `actor` | Who deleted it, in the form of a change's `actor`. |
| `reason` | Why. A string for an agent, `null` when a person gave none. |

- A workbook id is in the trash at most once. A delete of an id that the trash holds is refused. Of several directories with one id, the newest is the entry.
- A directory without a record, from an older version, is still an entry: its title comes from its log, its folder is the root, and its actor and reason are unknown.
- A record without its directory is what a crash left. The server ignores it.
- Restore moves the folder back into the recorded folder or a chosen one, then deletes the record. Delete forever removes both.
- A folder delete sends every workbook in the folder, at any depth, to the trash with a record each, then removes the folders. A file or a link there that is neither a workbook nor a folder refuses it before anything moves.

## Workbook folder

| Path | Written | Contents |
| --- | --- | --- |
| `changes.jsonl` | appended | The source of truth. One change per line. |
| `README.md` | generated | The title of the workbook as its first line, then a fixed text that explains this folder to a reader without the app. |
| `workbook.json` | generated | The manifest: `format`, `id`, `title`, `rev`, `createdAt`, `updatedAt`, and per sheet its `id`, `name`, `file`, `rows`, and `columns`. |
| `info.md` | generated | The info area as Markdown. |
| `sheets/<sheet-id>-<slug>.csv` | generated | One sheet. |
| `bodies/<sheet-id>/<row-id>.json` | generated | The body of one row, pretty-printed. Absent when the row has no body. |

The server regenerates the generated files after every change and deletes generated files that no longer belong. It never reads them.

`format` is `1`. It increases only when a reader of the generated files must change.

## Sheet CSV

- RFC 4180: comma separator, CRLF line ends, a field quoted when it holds a comma, a quote, or a line break.
- UTF-8 with a byte order mark, so that Excel reads Korean text.
- The header is `_id` followed by the column names. Column names are unique in a sheet without regard to case, and `_id` is not allowed as a name.
- Each record is the row id followed by one field per column.

| Column type | Value in state | Text in CSV |
| --- | --- | --- |
| `text` | string | the string |
| `number` | finite number | `String(value)` |
| `checkbox` | boolean | `true` or `false`. An unset cell is `false`. |
| `date` | `YYYY-MM-DD` string | the string |
| `select` | option id | the option name |
| `multi_select` | array of option ids | the option names joined with `, ` |
| `url` | string with an `http`, `https`, or `mailto` scheme | the string |

An empty cell has no key in `cells` and is an empty field in CSV. A checkbox is the exception: an empty one is `false`, the same as an unchecked one. An option name cannot contain a comma.

The snapshot CSV holds exact text. The CSV that a person downloads from the export route also puts `'` before a text field that starts with `=`, `+`, `-`, or `@`, so a spreadsheet program does not run it as a formula.

## Change log

Each line of `changes.jsonl` is one JSON object.

```json
{"rev":7,"ts":"2026-12-13T03:00:00.000Z","actor":{"kind":"agent","name":"claude-code"},"reason":"Add the price from the Q3 report","ops":[{"op":"row.update","sheetId":"s1","rowId":"r5","set":{"c3":120},"prev":{"c3":100}}],"names":{"s1":"Competitors","r5":"Samsung SDI","c3":"Price"}}
```

| Field | Meaning |
| --- | --- |
| `rev` | The revision that this change produces. Line N holds `rev` N. |
| `ts` | When the server accepted the change, ISO 8601 in UTC. |
| `actor` | `kind` is `user`, `agent`, or `guest`. `name` is a label. |
| `reason` | Why. A string that is not empty for an agent. `null` when a person gave none. |
| `ops` | The operations, applied in order. |
| `names` | The display name, at the time of the change, of every id that `ops` mention. The name of a select option has the key `<column-id>/<option-id>`. |
| `restore` | Present on a restore. The revision that was restored. Its `reason` is `null` or the reason given for the restore. |

## Operation kinds

`after` is the id of the item that the new item follows, or `null` for the first position. In `set` and `prev`, `null` means an empty cell.

| `op` | Fields | Effect |
| --- | --- | --- |
| `workbook.create` | `title` | Creates the workbook. Always the first operation of revision 1, and valid nowhere else. |
| `workbook.update` | `set: { title?, info? }`, `prev: { title? }` | Sets the title or the info text. |
| `sheet.add` | `sheet: { id, name }`, `after` | Adds an empty sheet. |
| `sheet.update` | `sheetId`, `set: { name }`, `prev: { name }` | Renames a sheet. |
| `sheet.delete` | `sheetId` | Removes a sheet with its rows and bodies. |
| `sheet.move` | `sheetId`, `after` | Moves a sheet to follow another sheet, or to the front. |
| `column.add` | `sheetId`, `column: { id, name, type, options? }`, `after` | Adds a column. Existing rows get an empty cell. |
| `column.update` | `sheetId`, `columnId`, `set: { name?, type?, options? }`, `prev` with the same keys | Changes a column. It does not touch cells. A column whose new type is not `select` or `multi_select` loses its options. |
| `column.delete` | `sheetId`, `columnId` | Removes a column and its cells. |
| `column.move` | `sheetId`, `columnId`, `after` | Moves a column to follow another column, or to the front. The cells stay with the column. |
| `row.add` | `sheetId`, `row: { id, cells }`, `after` | Adds a row. |
| `row.update` | `sheetId`, `rowId`, `set`, `prev` | Sets or clears cells of one row. |
| `row.delete` | `sheetId`, `rowId` | Removes a row and its body. |
| `row.move` | `sheetId`, `rowId`, `after` | Moves a row to follow another row, or to the front. |
| `body.set` | `sheetId`, `rowId`, `body` | Sets the body of a row, or removes it when `body` is `null`. |
| `change.annotate` | `rev`, `reason` | Replaces the description shown for an earlier change. |

## Compatibility rules

- Never rewrite, reorder, or delete a line of `changes.jsonl`.
- Never change what a released operation kind does. Add a new kind.
- `applyChange` throws on an operation that does not fit the state, such as an unknown id. It never guesses.
- A new field on an operation must be optional, and its absence must mean the old behavior.
- `packages/core/src/fixtures/log-v1.jsonl` is a log that uses every operation kind, and `log-v1.expected.json` is the state that it must produce. Append to the log when you add a kind. Never edit the existing lines.

## Loading and recovery

- The server replays `changes.jsonl` when a workbook is first used, then syncs the generated files.
- A last line that is not complete JSON is removed, because that write was never acknowledged.
- A line that fails to parse, or whose `rev` is not the previous `rev` plus one, stops the load. The error names the file and the line.
- An unknown `op` stops the load with a message that names the kind. The log was written by a newer version.
