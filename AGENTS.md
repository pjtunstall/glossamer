<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Other Rules

Read the rule that matches the work. Add a line when a new rule is added.

- Follow this [style guide for documentation](.cursor/rules/documentation.mdc) — when writing or editing documentation: the README, files under `docs/`, and other prose for readers. Aim to make documentation readable for a human who has no prior knowledge of this project.
- Always update [docs/description.md](docs/description.md) as necessary, including any relevant diagrams, after making changes to the codebase. Use [docs/glossary.md](docs/glossary.md) to explain any new terms that might not be obvious to the reader.
- Always update [openapi.yaml](openapi.yaml) when an HTTP route, request, response, status, or documented limit changes. Follow [.cursor/rules/openapi.mdc](.cursor/rules/openapi.mdc).
