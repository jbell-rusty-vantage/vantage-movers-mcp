# Vantage Movers MCP

Remote MCP for owner and manager reporting. Start with the [manager guide](docs/MANAGER-GUIDE.md) for eight ready-to-use prompts.

## Connections

| Endpoint | Tools |
| --- | --- |
| /api/manager-mcp | Business analytics, official Bookings/Cancellations, catalog, Booking-origin trace, customer/Lead history and eight review prompts. No raw Mongo. |
| /api/mcp | Those reads/prompts plus existing Lead administration, health and custom Mongo reads. |

Production host: https://vantage-movers-mcp.vercel.app. New functionality requires deployment.

Configure a Streamable HTTP client with URL https://vantage-movers-mcp.vercel.app/api/manager-mcp and an MCP key in the Authorization Bearer header or x-api-secret. Both endpoints accept the same client keys. ChatGPT, Codex and Claude can use a [Vantage login](#sign-in-with-a-vantage-login) instead. The manager endpoint restricts the available tools. The additional key can be scoped to MCP by configuring a separate server-only credential for its Main API requests.

### Sign in with a Vantage login

The manager endpoint also accepts a Vantage login, so an app can connect without a key.

- **Codex and Claude Code:** install the Vantage plugin 0.4.0 or later and authenticate its vantage-manager server.
- **Claude apps:** add the address below as a custom connector with OAuth.
- **ChatGPT on the web:** open Plugins, press plus, choose **Add custom MCP server**, enter `https://vantage-movers-mcp.vercel.app/api/manager-mcp` and pick OAuth. OpenAI decides which ChatGPT plans can add custom servers.

The app opens Vantage Admin, where the Owner signs in and chooses **Allow reading and changes** or **Allow reading only**. A connection made before changes existed stays read-only until it is disconnected and connected again.

Admin issues the tokens (`docs/implementation-map.md#connect-chatgpt-codex-or-claude` in `vantage-admin`) and [lib/oauth.ts](lib/oauth.ts) checks them: signature, issuer, this exact resource, expiry and the `vantage.read` scope. `vantage.write` with the Owner's email also unlocks the change tools; an API key never does. Calls to the main API then use this server's own `VANTAGE_API_SECRET`. `/api/mcp` accepts API keys only.

## Business tools

| Tool | Purpose |
| --- | --- |
| get_business_analytics | Canonical Insights overview, sources, team or bookings view with period, comparisons, live Lead costs, definitions and data quality. |
| get_reporting_catalog | Source Companies, Source Granularities, reps and merchants including inactive entries. Cached five minutes; failed subcatalog loads can appear empty. |
| list_bookings / get_booking | Paginated official Bookings and exact detail. |
| list_cancellations / get_cancellation | Paginated official Cancellations and exact detail. |
| verify_booking_evidence | Pass an exact booking id from list_bookings. Compares IDs, lead link, jobs, dates, binder and deposit in integer cents. Returns a minimal timeline and explicitly unchecked external sources. |
| list_sales_to_finalize | The Owner's sales for a day (or up to 7), read live from his booking sheet: filed, ready, needs an answer or do not file, with the lead filing would link. Files nothing. |
| compare_booking_records | One job, or a day (up to 7), side by side: the Owner's sheet, Vantage, Master Booked, Master Leads and saved Granot facts, with a verdict and the columns that differ. Fixes nothing. |
| trace_booking_origin | Booking → exact saved Lead model/id → canonical history. Distinguishes Referral, Leadless and unknown origin; no same-phone inference. |
| find_contact_number / find_lead_candidates | Number call rollup, current Lead link, other Leads, candidate identities and Owner exclusions. |
| get_lead_history | Canonical Lead facts, changes, exact-job Granot evidence, official outcomes and message metadata. |

The evidence verdict is deterministic. `consistent` means that the checked Vantage projections agree. It does not establish that money settled. `review` flags a conflict, including a potentially legitimate second Granot job. `insufficient_evidence` includes missing links and bounded history. Missing or mismatched record identities from upstream may produce a tool error. No external reads beyond the same Vantage booking and history routes, AI requests or writes are involved.

Business analytics and admin browse read **production**, regardless of MCP TEST_MODE. History follows the main server configuration. Money is dollars, rates are fractions. Source/receiver conversion follows a Lead cohort; period activity is a different basis. Preserve the API's definitions, comparison coverage and quality flags. Sales credit comes from Booking Agent Allocations, not current receiver assignment. Split-agent Booking counts do not sum to company distinct Bookings. Binder is not profit.

Analytics ranking arrays use page/page_size (default two rows per array) and report_scope totals/has_next_page. Follow every page to compare all Sources or reps; whole-filter scorecards remain intact on every page. Sources selects one source_breakdown (companies with feed children, move type, pickup states or lanes). Sparklines are omitted unless include_series is requested. This keeps ordinary reviews within the response budget.

The [golden query set](docs/GOLDEN-QUERIES.md) covers manager inspection scenarios. The read-only live verifier is ops/verify-manager-mcp.ts: run with the existing credential loaded privately and argument local or the production manager URL. It prints scenario results only, never customer records or credentials.

For a full read-only production preflight, run `pwsh -File ops/Test-ProductionManager.ps1` on the provisioned Windows account. This uses the same Bearer authentication as the plugin, checks the 22 expected tools and API/database health, and prints only scenario receipts. The script requires Node 24 and installed dependencies. For a non-Windows client supply `VANTAGE_MCP_KEY` privately and run `node --import tsx ops/verify-manager-mcp.ts https://vantage-movers-mcp.vercel.app/api/manager-mcp`.

The manager reads saved facts through the main API. History explicitly reports that it did not check live Granot, RingCentral audio, Google Sheets or processor settlement. A booking trace rejects a missing or mismatched history identity. Use separately authorized connections for independent verification.

On a provisioned Windows account, run `pwsh -File ops/Read-ProductionFormLeads.ps1` to browse three recent Production Form Leads using the account-encrypted operator key. Use `-Endpoint mcp` to check the administrative endpoint.

Booking/Cancellation browse accepts start_date/end_date for full business dates on default Book/Cancel Date fields, stored as UTC calendar dates. Actual timestamp fields use explicit from/to instants. Do not mix modes or confuse these stored calendar dates with true New York midnight instants.

Intake-case queues, detailed Outreach cadence performance, Owner Job Timeline, allocation-cost and Money require signed dashboard actors that this connection does not carry. Use the authorized Admin dashboard. There are no intake confirmation or message-send tools here.

## Changing records

Only the manager endpoint has these, and only for an Owner who allowed changes at sign-in.

| Tool | Purpose |
| --- | --- |
| preview_booking_change | File, correct or delete a booking. Saves nothing. |
| preview_lead_change | Correct or delete a Form or Call Lead, or create a missed Form Lead. Saves nothing. |
| preview_cancellation_change | Record, correct or delete a cancellation or refund. Saves nothing and moves no money. |
| apply_change | Saves one approved preview. |
| check_saved_record | Reads the Master Leads and Master Booked rows after a save. |

- **The preview seals the change.** `change_token` is signed, tied to the signed-in Owner and valid for 15 minutes. `apply_change` accepts nothing else, so the saved values are the shown ones.
- **It refuses a stale approval:** the record changed since the preview, or the change was already saved. A repeated new booking returns the first one.
- **The main server applies the rules and queues both Master sheets.** Its history records the Owner's email and a request id that starts with `mcp-`.
- **Never possible:** creating a Call Lead, writing the Owner's own sheet, changing Granot, deleting a booked lead or a cancelled booking before its booking or cancellation.
- **Left to Vantage Admin:** a saved booking's source, phone or lead link, and crediting a former agent.

Deploy Admin's `vantage.write` support first. This server advertises that permission, and an older Admin refuses a sign-in that asks for it.

## History and retention

The main server reads saved Lead facts, linked Contact Numbers, Entity Changes, official Bookings and Cancellations, and message delivery metadata. Granot updates appear through the business changes they produced. Daily history work uses these records directly.

History bounds are 50 Contact Numbers, 10 Bookings, 10 Cancellations and 50 Lead Messages. Only Entity Changes can be paginated. Start with `get_lead_history` using `model`, `id` and optional `change_limit` (1–500, default 50). Read `data.data.change_page` for limit, returned, has_more and next_cursor. While has_more, send the opaque next_cursor as `change_cursor` with the same model and id. Use `changes_only: true` for subsequent pages. If output is too large, retry the same cursor with fewer changes before advancing. A missing page on older servers means unknown coverage. Never infer completeness beyond retained changes. Set `VANTAGE_VERIFY_CHANGE_PAGING=1` for the live verifier to require change pagination after the main API rollout. Number/call activity may also be retained/redacted independently. Missing evidence is unknown, not proof of no event. History excludes email, transcript text and message bodies. A disabled feature may return 404.

API failures become MCP errors. Oversized output stays valid JSON, removing whole array records with explicit output_coverage omissions while preserving summary fields. Indivisible oversized responses fail explicitly. Never total a partial page or transport-trimmed array.

## Administrative and Mongo tools

The original endpoint retains search_leads, list_leads, get_lead, update_lead, delete_lead, create_lead and vantage_health. Manual creation supports **Form Leads only**. Ordinary Call creation requires qualified RingCentral ingestion. Preserve closed historical/final-import Best Relocation exceptions; another import is not authorized.

The mongo_* tools are our custom implementation using the MongoDB driver, **not an embedded official MongoDB MCP connection**. They list databases/collections/indexes/schema and run read-only find, aggregate, count and stats. $out and $merge are blocked. Raw reads do not implement canonical qualification, billing, live pricing or archive restoration.

## Development and release

Next.js, mcp-handler and the MCP server SDK provide Streamable HTTP. Run pnpm install, copy .env.example to .env.local privately, then pnpm test, pnpm typecheck and pnpm build. pnpm dev serves http://localhost:3100/api/manager-mcp.

Production is CLI-only, not Git-connected. Follow the [deployment skill](../.agents/skills/deploy-vantage-movers-mcp/SKILL.md); Git push does not deploy.

| Environment name | Role |
| --- | --- |
| VANTAGE_API_SECRET | Shared server/client authentication and outbound main API secret |
| VANTAGE_API_SECRET_NEXT | Optional additional key accepted by both MCP endpoints while the primary key remains valid |
| VANTAGE_API_SECRET_NEXT_UPSTREAM | Optional server-only Main API key used for requests authenticated with the additional MCP key. Defaults to forwarding the additional key. |
| VANTAGE_API_BASE_URL | Optional main API URL, defaults to production |
| VANTAGE_ADMIN_ORIGIN | Optional Admin origin that issues the sign-ins, defaults to production. Must equal Admin's ADMIN_PUBLIC_BASE_URL |
| VANTAGE_MCP_RESOURCE_URL | Optional public URL of the manager endpoint, defaults to production |
| MONGO_URI | Atlas connection for technical Mongo tools only |
| MONGO_DATABASE_NAME | Optional raw Mongo database override |
| TEST_MODE | Changes raw Mongo default to testvantagemovers, not production analytics/admin reads |

Plan upstream authentication when promoting an MCP-only key out of the additional slot. The upstream override applies only to requests authenticated in that slot.
