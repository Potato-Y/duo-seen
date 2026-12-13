# Architecture

duo-seen is one Node.js process that owns a data directory. A person edits workbooks in a browser. AI agents edit the same workbooks through MCP. Both see each other's edits as they happen.

## Packages

| Package | Path | Role |
| --- | --- | --- |
| `@duo-seen/core` | `packages/core` | The domain: types, schemas, `prepare`, `applyChange`, `diff`, column types, CSV, body validation, change summaries. Pure functions. No Node.js or DOM API. |
| `duo-seen` | `apps/server` | Storage, the workbook store, the HTTP API, SSE, MCP, export, the CLI. The published npm package. |
| `@duo-seen/web` | `apps/web` | The React client. The server serves its build output. |

`apps/server` and `apps/web` import `@duo-seen/core`. Nothing else crosses a package boundary (ADR 0002).

## Domain model

```
Workbook  { id, title, info, rev, sheets[], notes, next, createdAt, updatedAt }
Sheet     { id, name, columns[], rows[], bodies }
Column    { id, name, type, options? }      type: text | number | checkbox | date | select | multi_select | url
Row       { id, cells }                     cells: column id -> value
Body      a json-render spec for one row    (ADR 0010)
Change    { rev, ts, actor, reason, ops[], names, restore? }
```

- `info` is the Markdown text shown at the top of the workbook page.
- `rev` is the number of changes applied. Every write adds one.
- Ids are short and never reused: `s1` for a sheet, `c1` for a column, `r1` for a row, `o1` for a select option. `next` holds the counters.
- The first column of a sheet is its title column. Its value is the display name of a row.
- A workbook sits in a folder. A folder is a directory under `workbooks/`, and its path is not part of the workbook's state or history (ADR 0013).

## The path of a write

Every write, from the browser or from an agent, takes the same path.

1. A route in `apps/server/src/http/` or a tool in `apps/server/src/mcp/` parses the request into `OpInput[]`, an actor, and a reason.
2. `WorkbookService.write` checks the role with `can(role, action)` and enters the workbook's write queue (ADR 0005).
3. `prepare(state, inputs)` from `packages/core` validates the inputs and returns explicit `Op[]` (ADR 0004).
4. The store builds a `Change`, runs `applyChange(state, change)`, and appends the change to `changes.jsonl`.
5. The store syncs the snapshot files that changed (ADR 0003).
6. The store sends the change to every SSE subscriber. Each browser runs the same `applyChange` (ADR 0007).
7. The caller receives the change.

A read uses the state in memory. It does not touch the disk or the queue.

## Rules that hold everywhere

- `changes.jsonl` is the source of truth. The server never reads a snapshot file back.
- `applyChange` is the only code that changes workbook state. It only assigns, inserts, and removes.
- All parsing, validation, id allocation, and conversion happens in `prepare`, before the change is logged.
- An HTTP route and its matching MCP tool call the same `WorkbookService` function.
- A write from an agent carries a reason that is not empty (ADR 0006).
- The server listens on `127.0.0.1` unless the user says otherwise, and checks `Host` and `Origin` on every request (ADR 0011).

## What v1 does not have

Formulas, row and column reordering, manual sort order, single-change undo, a read-only view of an old revision, import from CSV or XLSX, guest links, a stdio MCP transport, and moving workbooks through MCP. Each is possible without a format change.
