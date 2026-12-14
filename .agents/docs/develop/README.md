# Development guide

These documents state the current rules for working on duo-seen. An AI agent reads them at the start of a task, so each one is short and covers one topic.

## Index

Read `architecture.md` once. Then read only the documents that match your task.

| Document | Read it when you |
| --- | --- |
| [architecture.md](architecture.md) | Start any task. It names the packages, the main types, and the path of a write. |
| [project-structure.md](project-structure.md) | Add a file or a folder, or wonder where code belongs. |
| [coding-conventions.md](coding-conventions.md) | Write or review TypeScript or React code. |
| [data-format.md](data-format.md) | Touch the files in a workbook folder, the change log, or an operation kind. |
| [http-api.md](http-api.md) | Add or change an HTTP route, or call the API from the web client. |
| [mcp-tools.md](mcp-tools.md) | Add or change an MCP tool or its output text. |
| [testing.md](testing.md) | Write a test or decide what must be tested. |
| [workflow.md](workflow.md) | Run, build, commit, or release. |

The reasons behind these rules are in the ADRs at [`../adr/`](../adr/README.md). The ADRs are in a private repository, so that folder is empty in a clone without access to it. A document here links to an ADR by number and does not repeat it.

## Rules for these documents

1. Write in English. Agents read these files in every session, and English costs the fewest tokens.
2. Keep one topic per file and one file per topic. Before you add a file, check that no existing file covers the topic.
3. Keep a file under 150 lines. Split it by topic when it grows past that.
4. State a rule as a command. Add the reason in the same line when the rule is not obvious.
5. Use a table or a list for facts that a reader looks up. Use a paragraph only to explain how parts relate.
6. Name the real file, symbol, command, or flag. Do not describe it.
7. Describe the code as it is now. Put history and rejected options in an ADR.
8. When a code change makes a statement here false, fix the statement in the same commit.
9. Name files in kebab case. Add each new file to the index above.
10. Keep the folder flat. Add subfolders only when it holds more than 12 documents.
