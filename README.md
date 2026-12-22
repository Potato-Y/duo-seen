# duo-seen

English | [한국어](README.ko.md)

duo-seen is a workbook that you and your AI agents edit at the same time. You work in the browser. Your agents work through MCP. Each side sees the other's edits as they happen, and every edit lands in a timeline with its reason.

It runs on your own PC and stores each workbook as plain files, so you can read your data without the app.

## What it does

- A workbook holds sheets. A sheet is a table with typed columns: text, number, checkbox, date, select, multi-select, and URL.
- A row can have a body: a longer page that an agent writes as structured UI (headings, tables, callouts, Markdown) and the browser renders. You can open a row as a page of its own, and change its body in a block editor or as raw JSON.
- An info area at the top of each workbook holds its goal or notes, in Markdown. You can fold it or change its height.
- An agent must give a reason for every edit. The timeline shows who changed what and why.
- You can restore the workbook to any earlier revision. A restore is itself an entry in the timeline, so nothing is lost.
- Workbooks live in folders. A tree on the home page and beside the open workbook lets you move between them. You name and rename a workbook or a folder in a text box right in the tree, and you drag a workbook or a folder onto a folder to move it. The home page searches the tree by name.
- A deleted workbook goes to the trash, and so does every workbook in a deleted folder. The **Trash** page, in the menu below the tree, shows where each one was, who deleted it, when, and why. You restore it to its folder or to another one, or delete it forever. Only you can delete forever: an agent cannot.
- An agent can organize the library as you do: move and delete workbooks, restore them from the trash, and create, rename, move, and delete folders. It can also restore an earlier revision with a reason and get the download link of an export.
- A new sheet, its first column, a new workbook, and a new folder get default names in the page language, such as `Sheet N` and `Name` in English or `시트 N` and `이름` in Korean. The tab of a new sheet opens a text box so that you name it right away. A double click on a tab renames the sheet in the same box.
- You drag a column header or a sheet tab to change the order. You drag across the row numbers to select rows, then drag the selected rows to move them, or press Delete or Backspace to delete them after a confirm.
- You drag across cells to select them, then copy and paste as in a spreadsheet: into another sheet, or to and from Excel. The corner of the table selects every cell.
- A workbook exports to XLSX or CSV, and to HTML with the row bodies: one file, or a zip of small pages that an AI agent can read one at a time.
- The page comes in English and Korean. It starts in the language of your browser, and you can change the language on the **Settings** page.
- The page has a light and a dark theme. It follows the theme of your system, and you can choose **Light** or **Dark** on the **Settings** page.

## Use it on your PC

You need [Node.js](https://nodejs.org) 24 or later and git. duo-seen runs on Windows, macOS, and Linux.

### Install

```sh
git clone https://github.com/Potato-Y/duo-seen.git
cd duo-seen
npm install
npm run build
```

### Start

Run this in the `duo-seen` folder:

```sh
npm start
```

The server prints two addresses. Open the `Web` address in your browser. Give the `MCP` address to your agents, as the next section describes. The server listens on `127.0.0.1:4820` and keeps its data in `~/duo-seen`.

The server runs while its terminal stays open. Press Control+C to stop it. Your workbooks stay in `~/duo-seen`, and the next start shows them again.

To change an option, put it after `--`. For example, `npm start -- --port 5000` uses another port. [Configuration](#configuration) lists the options.

### Update

Stop the server, then run these commands in the `duo-seen` folder and start it again:

```sh
git pull
npm install
npm run build
```

An update does not touch `~/duo-seen`.

### With Docker

With Docker, duo-seen runs in the background and starts again when your PC restarts. You do not need Node.js on your PC.

Start it once. Docker downloads the image:

```sh
docker run -d --name duo-seen --restart unless-stopped -p 127.0.0.1:4820:4820 -v duo-seen-data:/data ghcr.io/potato-y/duo-seen
```

Inside a container the server cannot tell your own PC from the network, so it requires an access token. Print the addresses, which hold the token:

```sh
docker logs duo-seen
```

Open the `Web` address in your browser, and add it to your bookmarks. Your browser keeps the token only until you close it, and the bookmarked address holds the token. Give the `MCP` address and the token to your agents, as the next section describes. The token stays the same until you remove the data. To choose it yourself, add `-e DUO_SEEN_TOKEN=<a long random string>` to `docker run`.

| To do this | Run |
| --- | --- |
| Stop duo-seen | `docker stop duo-seen` |
| Start it again | `docker start duo-seen` |
| Read its messages | `docker logs duo-seen` |

Your workbooks are in the volume `duo-seen-data`. They stay when you stop, remove, or replace the container.

To update, download the new image and replace the container. Stop the container before you remove it:

```sh
docker pull ghcr.io/potato-y/duo-seen
docker stop duo-seen
docker rm duo-seen
docker run -d --name duo-seen --restart unless-stopped -p 127.0.0.1:4820:4820 -v duo-seen-data:/data ghcr.io/potato-y/duo-seen
```

To build the image yourself, run `docker build -t duo-seen .` in a clone of this repository, and use `duo-seen` as the image name in the commands above.

## Connect an agent

Start the server first. Then add `http://127.0.0.1:4820/mcp` to your agent as an HTTP MCP server. The `agent` parameter sets the name that the timeline shows for that agent.

| Agent | Setup |
| --- | --- |
| Claude Code | `claude mcp add --transport http duo-seen "http://127.0.0.1:4820/mcp?agent=claude-code"` |
| Codex CLI | `codex mcp add duo-seen --url "http://127.0.0.1:4820/mcp?agent=codex"` |
| Gemini CLI | `gemini mcp add --transport http duo-seen "http://127.0.0.1:4820/mcp?agent=gemini"` |
| Cursor | In `~/.cursor/mcp.json`: `{"mcpServers":{"duo-seen":{"url":"http://127.0.0.1:4820/mcp?agent=cursor"}}}` |
| Claude Desktop | It starts local servers over stdio only. In `claude_desktop_config.json`: `{"mcpServers":{"duo-seen":{"command":"npx","args":["-y","mcp-remote","http://127.0.0.1:4820/mcp?agent=claude-desktop"]}}}` |

When the server requires a token, send it as the header `Authorization: Bearer <token>`, or add `&token=<token>` to the address.

Then ask your agent something like: "Create a duo-seen workbook that compares the five largest EV battery makers, with a row per company."

To point your agent at a workbook that exists, click **Copy workbook code** at the top of the workbook or in its menu in the tree. It copies a short code such as `duo-seen:k3f9x2m7qa`. Paste it into your message and write what you want, for example: "duo-seen:k3f9x2m7qa Add a column for the head office."

## Your data

Each workbook is a directory under `~/duo-seen/workbooks/`. The folders that you make in the app are directories there too, so the tree on disk is the tree in the app. A workbook directory is named by the workbook's id, 10 random letters and digits such as `k3f9x2m7qa`, so the title is the first line of the `README.md` inside it.

| File | Contents |
| --- | --- |
| `changes.jsonl` | Every change, one JSON object per line, with who made it and why. This file is the source of truth. |
| `workbook.json` | The title, the sheets, and their columns. |
| `info.md` | The info area. |
| `sheets/*.csv` | One CSV per sheet, with the exact text of every cell. |
| `bodies/` | One JSON file per row body. |

The server rewrites every file except `changes.jsonl` after each change. Edit those files and the server overwrites your edit. To back up a workbook, copy its folder. A deleted workbook moves unchanged to `~/duo-seen/trash/`, with a small JSON file beside it that records where it was, who deleted it, when, and why. Restore it from the **Trash** page. Delete forever removes it from the disk.

## Configuration

| Flag | Environment variable | Default |
| --- | --- | --- |
| `--port` | `DUO_SEEN_PORT` | `4820` |
| `--host` | `DUO_SEEN_HOST` | `127.0.0.1` |
| `--data-dir` | `DUO_SEEN_DATA_DIR` | `~/duo-seen` |
| `--require-token` | `DUO_SEEN_REQUIRE_TOKEN=1` | off on `127.0.0.1`, always on for any other host |
| | `DUO_SEEN_TOKEN` | a token that the server creates and stores in the data directory |

## Security

- By default the server accepts connections from your own PC only, and it rejects requests that a web page in your browser tries to send to it.
- On a PC that several people log in to, any of them can reach the server. Start it with `--require-token` in that case.
- Do not expose the port to the internet. v1 has no user accounts and no guest access.
- An agent can write anything into a cell or a body, including text that it copied from a web page. A body cannot run scripts. The CSV and XLSX that you download with **Export** are safe to open in a spreadsheet program: a cell that looks like a formula stays text.
- The CSV files in the data folder hold exact text, so a cell that starts with `=` would run as a formula in Excel. Open those files in Excel only when you trust what your agents wrote, or use **Export**.
- The reason that an agent must give is enforced on MCP. A program on your PC that calls the HTTP API directly is treated as you.

## Limits of v1

No formulas, no undo of a single change, no import from CSV or XLSX, and no shared links for guests. Two edits to the same cell at the same moment do not merge: the later one wins, and the timeline keeps both.

## Develop

See [`AGENTS.md`](AGENTS.md) and [`.agents/docs/develop/`](.agents/docs/develop/README.md).

## License

MIT. See [`LICENSE`](LICENSE).
