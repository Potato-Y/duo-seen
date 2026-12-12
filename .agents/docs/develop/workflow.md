# Workflow

## Setup

```sh
git submodule update --init
npm install
```

You need Node.js 24 or later.

## Commands

Run these from the repository root.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the server on port 4820 with the data directory `.data/` and the Vite dev server on port 5173. Open `http://localhost:5173`. |
| `npm run build` | Builds the web client, then bundles the server with core and every dependency into `apps/server/dist/cli.mjs`, and copies the web build to `apps/server/dist/public`. |
| `npm start` | Runs the built server. |
| `npm test` | Runs every test. |
| `npm run check` | Runs Biome and the TypeScript compiler on every package. |
| `npm run fix` | Applies Biome's safe fixes and formatting. |

## Before you call a task done

1. `npm run check` and `npm test` pass.
2. You ran the changed behavior for real. For a server change, call the route or the MCP tool on a running server. For a web change, open the page and use the feature.
3. The documents in this folder are still true. Fix them in the same commit.
4. A change that matches "When to write an ADR" in `../adr/README.md` has its ADR.

## Manual check of the web client

1. Run `npm run dev` and open a workbook in the browser.
2. From a second terminal, write a row through MCP or `curl`. The row must appear in the open page without a reload.
3. Edit a cell in the page. The timeline must show the edit.
4. Restore an earlier revision from the timeline. The table must return to that state.

## Commits

- Use Conventional Commits: `type(scope): description`. Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`. Scopes: `core`, `server`, `web`, `mcp`, `adr`, `docs`.
- Write the description and the body in Korean. Keep identifiers and technical terms in English. Example: `feat(core): column type 변환 시 cell 값을 변환`.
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
3. The workflow `.github/workflows/release.yml` publishes the npm package and the Docker image.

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
