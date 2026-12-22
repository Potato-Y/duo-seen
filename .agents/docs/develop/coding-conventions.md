# Coding conventions

Biome enforces formatting, import order, and the import boundaries in `project-structure.md`. This document covers what a linter cannot check.

## TypeScript

- Compile with `strict`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes`.
- Use only syntax that Node.js can strip: no `enum`, no parameter properties, no `namespace`. Node.js runs the server source directly in development.
- Write a relative import with its `.ts` or `.tsx` extension. Mark a type-only import with `type`.
- Do not use `any`, `as` casts, or non-null `!`. Parse the value or narrow the type. A cast is allowed only in a test or directly after a runtime check, with a comment that names the check.
- Model a set of alternatives as a discriminated union with a `type`, `kind`, or `op` field. Handle it with `switch` and an exhaustive `never` check in `default`.
- Give ids their own types (`SheetId`, `ColumnId`, `RowId`, `OptionId`, `WorkbookId`). Never pass a bare `string` where an id is expected.
- Derive a type from its zod schema with `z.infer`. Do not write the type a second time by hand.
- Treat state as immutable. Never assign to a field of a workbook, a sheet, a row, or a change. Return a new object. `applyChange` must leave untouched sheets identical by reference, because the snapshot writer and React both rely on it.
- Keep dates as ISO 8601 strings in state and in files. Create a `Date` only at the point of formatting or export.
- Export named symbols. Do not use default exports.
- Import a package through its entry point: `@duo-seen/core`, never `@duo-seen/core/src/...`.
- Prefer a function to a class. Use a class only for an object that owns state and has a lifetime, such as `WorkbookStore`.

## Boundaries

- Parse every external input with a zod schema at the place where it enters: an HTTP body, an MCP tool argument, a CLI flag, an environment variable, a line of `changes.jsonl`.
- `WorkbookService` is the boundary for a title and for `OpInput[]`: it parses them with the schemas from core, so HTTP and MCP cannot differ. A route or a tool parses only its own envelope.
- After the boundary, trust the types. Do not validate the same value again.
- Keep `packages/core` pure. A function there takes values and returns values. It does not read the clock: the caller passes `ts`.
- Keep a route or a tool handler thin: parse, call one service function, format the result.

## Errors

- Throw `DomainError` with a `code` for anything a caller can cause or fix: `not_found`, `invalid_input`, `conflict`, `forbidden`.
- Write the message for the caller. Say what was wrong and what is valid. For example: `Unknown column "Prise" in sheet "Competitors". Columns: Name, Price, Status.`
- Map `DomainError` to an HTTP status in one place in `http/`, and to an MCP error result in one place in `mcp/`.
- Let any other error propagate. It is a bug, and the top-level handler logs it and returns a 500.
- Never swallow an error from a write to `changes.jsonl`. The write fails and the state in memory stays unchanged.

## React

- Write function components. Keep one component per file, named like the file. The body components are the exception: they are small and live together in `features/row-detail/body-renderer.tsx`.
- Read workbook state through the hooks in `features/workbook/`. Do not copy it into component state.
- Send a write with the API client and wait for the change to arrive on the stream. Do not change workbook state locally (ADR 0007).
- Keep local state for what only the component knows: the open editor, a draft value, a panel width.
- Take every user-visible string from `shared/messages.ts`.
- Use the Radix primitives in `shared/ui/` for menus, popovers, and dialogs, so keyboard and screen-reader behavior stays correct.
- Style with Tailwind classes. Add a CSS file only for something Tailwind cannot express. Biome rejects Tailwind's own at-rules such as `@apply`, so `app/styles.css` is plain CSS.
- `app/zod-config.ts` must stay the first import of `app/main.tsx`. It turns off zod's `eval` probe, which the server's content security policy would report.

## Colors and the theme

- Take every color from the Tailwind palette. The `:root` rule in `app/styles.css` redefines each palette variable that the app uses as `light-dark(<light>, <dark>)`, so a class such as `bg-white` or `text-neutral-800` follows the page's `color-scheme`.
- Add a row to that rule for each color that is new to the app. `npm run e2e` fails without it.
- Name a palette variable, not a color literal, in `app/styles.css` too. The only literals are `DIM_DIALOG` and `DIM_DRAWER` in `shared/ui/classes.ts`: an overlay dims with black in both themes, because `neutral-900` is light in the dark theme.
- Never use Tailwind's `dark:` variant. It follows the `prefers-color-scheme` media query and ignores the theme chosen on the settings page.
- Let CSS decide the look. JavaScript holds only the chosen theme, `auto`, `light`, or `dark`, and never reads `prefers-color-scheme`. `applyTheme` in `shared/theme.ts` sets `data-theme` on `<html>` for `light` and `dark` and removes it for `auto`. `app/styles.css` turns that attribute into the page's `color-scheme`.
- `public/theme.js` applies the stored theme before the first paint. Keep its key and attribute the same as `shared/theme.ts`. It is a file and not an inline script, because the content security policy blocks inline scripts.

## Naming

- Files and folders: kebab case. Types and components: PascalCase. Functions and variables: camelCase. Constants shared across files: UPPER_SNAKE_CASE.
- Name a function for what it returns or does: `formatCell`, `prepare`, `syncSnapshot`. Avoid `handle`, `process`, `manage`, and `util`.
- Use the domain words from `architecture.md` and no synonyms: workbook, sheet, column, row, cell, body, change, rev, actor, reason.

## Comments

- Write a comment only for a reason that the code cannot show: a constraint, an ADR, a known limit.
- Mark a known shortcut as `// shortcut: <the limit>, <when to upgrade>`.
- Do not describe what the next line does. Do not leave commented-out code.

## Dependencies

- Add a runtime dependency only when it replaces more code than it brings risk. A few lines of our own are better than a package.
- Runtime dependencies must be pure JavaScript. A native module breaks the build on machines without a compiler (ADR 0016).
- Pin a package that is below 1.0 or in beta to an exact version.
