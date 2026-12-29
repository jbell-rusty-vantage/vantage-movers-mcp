# Manager review with Vantage MCP

Connect your MCP client to `https://vantage-movers-mcp.vercel.app/api/manager-mcp` with your MCP key in the Authorization Bearer header. With an MCP key the manager endpoint only reads. Signing in as the Owner can also allow changes. The existing `/api/mcp` endpoint retains its administrative tools. Use the manager connection for owner reviews.

Both endpoints accept the same MCP keys. The additional MCP key reaches the Main API through the server's upstream credential. Separate manager credentials require a further authorization change.

The manager endpoint offers eight MCP prompts. Choose one in a client that supports prompts, pass a free-form `period`, and optionally supply `focus` with a Source Company, rep, phone, Job Number or Lead identifier. A prompt guides a review; it does not itself run a report or guarantee that every requested detail is available. Dates must be resolved to exact America/New_York boundaries. The assistant should explain missing access, incomplete pages or limited history instead of inventing results.

| MCP prompt | Paste-ready request |
| --- | --- |
| `owner_daily_briefing` | Give me my owner briefing for today. State the exact New York dates, Lead volume and live Lead cost, official Bookings and Cancellations, and what needs my attention. Show the evidence and any coverage gaps. |
| `finalize_bookings` | What can we finalize for yesterday? Give me the counts, the sales ready to file, and what you need from me on the rest. |
| `sync_records` | Bring Vantage in line with my sheet for last week. Show me what differs and what you would correct, then save the ones I approve. |
| `source_to_booking_performance` | Compare Source Companies and Source Granularities for last week. Show eligible Lead counts, spend and official Booking outcomes. Separate activity in the week from conversion of the week's Lead cohort and state every denominator. |
| `rep_performance` | Review rep performance for this month so far. Separate official Booking credit from current Lead receiver assignment and Receiver-attributed spend. Include unresolved attribution and explain what the evidence cannot tell us. |
| `job_journey` | Trace the customer at [phone] for [period], including Form Leads, Call Leads, saved Granot-driven changes, official Bookings and Cancellations. Show a dated timeline, identity conflicts and missing history. |
| `intake_review` | Review intake for [period]. Explain qualification and billability concerns, duplicates and Form Fill, and separate Granot assertions from official outcomes. Tell me whether the available tools cover the reconciliation-case queue. Do not change anything. |
| `ringcentral_followup` | Review follow-up evidence for [phone] during [period]. Explain whether settled call evidence establishes Waiting on us, what later handling is visible, and what history is unavailable. Do not call or message anyone. |

Ask "Does everything match for job P5550001?" or "Compare the sheet with Vantage for last week" and the assistant uses `compare_booking_records`.

`list_sales_to_finalize` reads the Owner's booking sheet live. It can't see a sale nobody entered there, and by itself it files nothing.

To correct records, say "Bring Vantage in line with my sheet for last week" (`sync_records`), or ask for one change. The assistant shows each change first and saves it only after a yes.

Business totals come from `get_business_analytics`, the canonical Insights API. Official outcomes can be checked with `list_bookings`, `get_booking`, `list_cancellations` and `get_cancellation`. Customer reviews start with `find_contact_number`, `find_lead_candidates` and `get_lead_history`. A direct Job Number lookup or a complete intake/follow-up queue may require capabilities this connection does not expose; the assistant must say so and can ask for a phone or Lead identifier.

An activity report counts events during the period. A Lead cohort report follows Leads created during the period to their outcomes, possibly after the period. Those are different questions. Current receiver assignment does not establish Booking credit; official Booking Agent Allocations do. Granot Priority, Quoted and Booked/Release observations never substitute for official Booking or Cancellation records, Binder or Refund.

A saved Call Lead is not automatically billable. Reviews must preserve canonical RingCentral qualification, approved historical and final-import exceptions, and reporting exclusions such as Form Fill, duplicates and Bad Calls. Missing recent history can reflect retention; use the returned coverage limits and describe unresolved history as unknown. These reviews do not authorize another Best Relocation import or any record mutation.
