# Workflow

## Setup

```sh
git submodule update --init
npm install
```

You need Node.js 24 or later.

The ADR repository is private. `git submodule update --init` works only for a person who has access to it, and everyone else skips that command: the build and the tests do not need the ADRs. The URL of the submodule in `.gitmodules` is relative, so git fetches it from the same host and account as this repository.

## Commands

Run these from the repository root.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the server on port 4820 with the data directory `.data/` and the Vite dev server on port 5173. Open `http://localhost:5173`. |
| `npm run build` | Builds the web client, then bundles the server with core and every dependency into `apps/server/dist/cli.mjs`, and copies the web build to `apps/server/dist/public`. |
| `npm start` | Runs the built server. |
| `npm test` | Runs every test. |
| `npm run e2e` | Runs `e2e/run.mjs`: the built app in Firefox, with an agent writing over MCP. Run `npm run build` first. |
| `npm run e2e:drag` | Runs `e2e/drag.mjs`: the built app in Chrome, with the real mouse and keyboard. Run `npm run build` first. |
| `npm run check` | Runs Biome and the TypeScript compiler on every package. |
| `npm run fix` | Applies Biome's safe fixes and formatting. |

`npm run build` replaces the files that a running server serves, but not the code of that server process. Restart the server after a build: stop it, then `npm start`. Until then a page shows a warning that it and the server are from different versions.

## Before you call a task done

1. `npm run check` and `npm test` pass.
2. You ran the changed behavior for real. For a server change, call the route or the MCP tool on a running server. For a web change, run `npm run build` and `npm run e2e`, and add a check to `e2e/run.mjs` for what you changed.
3. The documents in this folder are still true. Fix them in the same commit.
4. A change that matches "When to write an ADR" in `../adr/README.md` has its ADR.

## The browser check

`npm run e2e` starts the built server on a free port with a temporary data directory, seeds a workbook through MCP, and drives the page in headless Firefox. It checks that an agent's write appears without a reload, that a person's edit reaches the timeline and the agent, the description edit, the restore, the body renderer, the row page, the body editor and its raw mode, the folder tree with its name boxes and the search of the home page, the trash with restore, delete forever, and folder delete, the library tools of an agent, the export links and the HTML export, the order of columns, sheets, and rows, the selection of cells and rows, copy and paste, the copy of a workbook reference for an agent, that a long timeline or a long row body does not make the page scroll, the fold and the height of the info area, the layout at two widths, the light and dark theme of the system, the choice of theme on the settings page, a dark value for every palette color, a return to a workbook page with the back button, and that the browser reports no error.

- It needs Firefox. Set `DUO_SEEN_E2E_BROWSER` to the binary when it is not at `/usr/bin/firefox`.
- It tests `apps/server/dist`, not the source. Build first.
- CI does not run it yet.
- Firefox keeps no page with an open event stream in its back/forward cache, so the back button loads the page again. No script covers a restore from that cache, which only Chrome does.
- Puppeteer cannot emulate `prefers-color-scheme` in Firefox. The script sets the system theme with the Firefox preference `ui.systemUsesDarkTheme`: light for the main run, dark for a second, short browser.
- Headless Firefox never fires `drop` for a mouse drag. `e2e/run.mjs` sends the drag events of a workbook, a folder, a column header, and a sheet tab from a script, which cannot show that a press starts a drag. After a change to one of those drags, run `npm run e2e:drag` as well: it drags with the real mouse in headless Chrome. It needs Chrome. Set `DUO_SEEN_E2E_CHROME` to the binary when it is not at `/opt/google/chrome/chrome`.
- The grid follows the pointer itself to select cells and rows and to move rows, with no drag events. Both scripts use the real mouse for those.

## Commits

- Use Conventional Commits: `type(scope): description`. Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`. Scopes: `core`, `server`, `web`, `mcp`, `adr`, `docs`.
- Write the description and the body in Korean. Keep identifiers and technical terms in English. Example: `feat(core): column type 변환 시 cell 값을 변환`.
- End every line with a noun form such as `~함`, `~추가`, `~변경`, or `~수정`. Do not write a sentence that ends in `~다` or `~요`. Write the body as a list of such lines.
- Keep the subject under 72 characters and do not end it with a period.
- Do not add an AI co-author, a generation notice, or model or session information.
- Make one commit per change that stands on its own and passes `npm run check` and `npm test`.
- Use the body to say why, when the subject does not.
- Work on a branch. Do not commit to `main` directly.

## Docker

`docker build -t duo-seen .` builds the image from the repository root. `docker run --rm -p 127.0.0.1:4820:4820 -v duo-seen-data:/data duo-seen` runs it. The server in the container requires the token and prints it in the log.

## ADR changes

The ADRs are a submodule. Commit in `.agents/docs/adr/` first, then commit the new pointer in this repository. `../adr/README.md` has the commands.

## Release

1. Set the version in `apps/server/package.json`.
2. Commit, tag the commit `v<version>`, and push the tag.
3. The workflow `.github/workflows/release.yml` publishes the Docker image to `ghcr.io`.

Only the repository owner pushes tags.

## Configuration

| Flag | Environment variable | Default |
| --- | --- | --- |
| `--port` | `DUO_SEEN_PORT` | `4820` |
| `--host` | `DUO_SEEN_HOST` | `127.0.0.1` |
| `--data-dir` | `DUO_SEEN_DATA_DIR` | `~/duo-seen` |
| `--require-token` | `DUO_SEEN_REQUIRE_TOKEN=1` | off on loopback, always on otherwise |
| | `DUO_SEEN_TOKEN` | the token stored in the data directory |
| | `DUO_SEEN_ALLOWED_ORIGINS` | none. A comma-separated list of extra origins. |
