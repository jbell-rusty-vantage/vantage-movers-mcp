import assert from "node:assert/strict";
import test from "node:test";
import type { VantageApiRequest, vantageApi } from "../vantage-api";
import { compareBookingRecords, compareBookingRecordsInputSchema, listSalesToFinalize, listSalesToFinalizeInputSchema } from "./sales";

test("the day's sales come from the server unchanged, with the next step for clients without prompts", async () => {
  const requests: VantageApiRequest[] = [];
  const reply = (status: number, data: unknown) => (async (request: VantageApiRequest) => {
    requests.push(request);
    return { ok: status < 400, status, url: request.path, data };
  }) as typeof vantageApi;
  const day = (totals: object) => ({ ok: true, data: { totals: { on_sheet: 0, filed: 0, ready: 0, needs_answer: 0, do_not_file: 0, ...totals }, open: [] } });

  const busy = day({ on_sheet: 3, filed: 1, ready: 1, needs_answer: 1 });
  const result = await listSalesToFinalize({ date: "2026-12-28" }, reply(200, busy)) as Record<string, any>;
  assert.deepEqual(requests[0], { method: "GET", path: "/api/v1/admin/booking-sales-to-finalize", query: { from: "2026-12-28", to: "2026-12-28" } });
  assert.deepEqual(result.data, busy);
  assert.match(result.next_step, /ready sales.*needs an answer.*preview_booking_change/);
  assert.match(result.file_in_admin, /\/bookings\/precise$/);
  for (const [totals, expected] of [[{}, /no sales/], [{ on_sheet: 2, filed: 2 }, /Nothing is waiting/]] as const) {
    assert.match((await listSalesToFinalize({ date: "2026-12-28" }, reply(200, day(totals))) as Record<string, any>).next_step, expected);
  }
  // A refusal or an unexpected reply is an error, never an empty day.
  for (const failed of [reply(409, { ok: false, code: "not_connected" }), reply(200, "<html>")]) {
    const refused = await listSalesToFinalize({ date: "2026-12-28" }, failed);
    assert.equal(refused.ok, false);
    assert.equal("next_step" in refused, false);
  }
  for (const [input, ok] of [[{ date: "yesterday" }, false], [{ date: "2026-12-28", to: "2026-12-27" }, false], [{ date: "2026-12-21", to: "2026-12-28" }, false], [{ date: "2026-12-21", to: "2026-12-27" }, true]] as const) {
    assert.equal(listSalesToFinalizeInputSchema.safeParse(input).success, ok, JSON.stringify(input));
  }
});

test("a day's comparison keeps every disagreement whole and shortens only the sales that agree", async () => {
  const requests: VantageApiRequest[] = [];
  const agree = { sale_id: "5550001", job_no: "P5550001", book_date: "2026-12-28", verdict: "all_agree", vantage: { deposit: 500 } };
  const differ = { sale_id: "5550002", job_no: "P5550002", book_date: "2026-12-28", verdict: "differences", vantage: { deposit: 250 }, owner_sheet: { deposit: 500 } };
  const reply = (sales: unknown[], status = 200) => (async (request: VantageApiRequest) => {
    requests.push(request);
    return { ok: status < 400, status, url: request.path, data: { ok: status < 400, data: { totals: { sales: sales.length }, sales } } };
  }) as typeof vantageApi;
  const day = await compareBookingRecords({ date: "2026-12-28" }, reply([agree, differ])) as Record<string, any>;
  assert.deepEqual(day.data.data.sales, [{ sale_id: "5550001", job_no: "P5550001", book_date: "2026-12-28", verdict: "all_agree" }, differ]);
  assert.deepEqual(day.data.data.totals, { sales: 2 });
  assert.deepEqual((await compareBookingRecords({ job_no: "P5550001" }, reply([agree])) as Record<string, any>).data.data.sales, [agree]);
  assert.match((await compareBookingRecords({ job_no: "5559999" }, reply([])) as Record<string, any>).next_step, /None of the four/);
  assert.deepEqual(requests.map((r) => r.query), [{ from: "2026-12-28", to: "2026-12-28" }, { job_no: "P5550001" }, { job_no: "5559999" }]);
  const refused = await compareBookingRecords({ job_no: "5559999" }, reply([], 403));
  assert.equal(refused.ok, false);
  for (const bad of [{}, { job_no: "P5550001", date: "2026-12-28" }, { job_no: "Maggie" }, { job_no: "P5550001", to: "2026-12-28" }]) {
    assert.equal(compareBookingRecordsInputSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});
