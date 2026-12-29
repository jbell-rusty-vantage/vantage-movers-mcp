const exampleConfig = `{
  "mcpServers": {
    "vantage-movers": {
      "url": "https://vantage-movers-mcp.vercel.app/api/manager-mcp",
      "headers": {
        "Authorization": "Bearer <VANTAGE_API_SECRET>"
      }
    }
  }
}`;

export default function HomePage() {
  return (
    <main>
      <p className="kicker">Vantage Movers</p>
      <h1>Ask about your business</h1>
      <p>
        Connect your assistant to review Lead origins, rep performance,
        official Bookings and Cancellations. The manager connection provides
        business reports, eight ready-to-use prompts, and corrections to leads,
        bookings and cancellations that the Owner approves one by one.
      </p>

      <h2>ChatGPT, Codex and Claude</h2>
      <p>
        Add <code>https://vantage-movers-mcp.vercel.app/api/manager-mcp</code> as a
        custom MCP server or connector with OAuth, or install the Vantage plugin in
        Codex or Claude Code. The Owner signs in with their Vantage Admin login.
        No key is needed.
      </p>

      <h2>Other clients</h2>
      <p>
        Send <code>VANTAGE_API_SECRET</code> on every request. The server copies
        that value into the <code>x-api-secret</code> header when it calls{" "}
        <code>vantage-movers-main-server</code>. Use either{" "}
        <code>Authorization: Bearer &lt;secret&gt;</code> or{" "}
        <code>x-api-secret</code>.
      </p>
      <pre>
        <code>{exampleConfig}</code>
      </pre>

      <h2>Try these requests</h2>
      <ul>
        <li>What can we finalize for yesterday?</li>
        <li>Which Source Companies brought us the best Booking results last week?</li>
        <li>How are my reps performing this month? Separate sales credit from Lead assignment.</li>
        <li>Trace this Booking back to its Lead origin and show any missing evidence.</li>
        <li>What do we know about follow-up for this customer&apos;s phone number?</li>
      </ul>
      <h2>What the assistant can review</h2>
      <p>
        Canonical source and rep reports, live Lead costs, official outcomes,
        exact Booking-to-Lead links and customer history from saved Lead facts,
        Entity Changes and message delivery records. Missing evidence is
        reported as unknown. Intake queues and detailed Outreach cadence
        performance currently require the authorized Admin dashboard.
      </p>
      <p>
        The original <code>/api/mcp</code> connection retains administrative
        tools and custom MongoDB reads. Both connections use the same API
        credential; the manager URL offers a read-only tool set, not a
        separate access role.
      </p>
    </main>
  );
}
