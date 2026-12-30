# Vantage MCP server

Remote MCP server that lets ChatGPT, Codex and Claude read Vantage and, for a signed-in Owner, change bookings, leads and cancellations. It owns no data: every business rule lives in `vantage-movers-server`.

- **Tools, settings, sign-in and deploy:** [README](README.md).
- **Prompts for a manager:** [manager guide](docs/MANAGER-GUIDE.md).
- **Business words and Owner rules:** [glossary](https://github.com/jbell-rusty-vantage/vantage-movers-server/blob/main/docs/operations/shared-glossary.md) and [Owner rules](https://github.com/jbell-rusty-vantage/vantage-movers-server/blob/main/docs/operations/owner-directives.md) in the main server repository.
- **How leads and bookings work today:** [lead lifecycle](https://github.com/jbell-rusty-vantage/vantage-movers-server/blob/main/docs/knowledge/lead-lifecycle/README.md).

## Rules

- `/api/manager-mcp` never offers raw Mongo. `/api/mcp` adds the administrative tools and accepts API keys only.
- A change needs the Owner's sign-in with `vantage.write`. `apply_change` accepts only a sealed preview. An API key never writes on the manager endpoint.
- Do not calculate reporting, billing, live prices or call qualification here. Ask the main server.
- Nothing here creates a Call Lead. Only a qualified RingCentral call does.
- Lead changes go through the main server's API, never straight to Mongo.
- Intake queues, the Job Timeline and detailed Outreach need a signed Admin login. Do not work around that.
- A Git push does not deploy. See [Development and release](README.md#development-and-release).

Run `pnpm test`, `pnpm typecheck` and `pnpm build` before a pull request.
