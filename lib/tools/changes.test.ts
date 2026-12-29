import assert from "node:assert/strict";
import test from "node:test";
import { runWithRequestContext } from "../request-context";
import type { VantageApiRequest, vantageApi } from "../vantage-api";
import { applyChange, previewBookingChange, previewCancellationChange, previewLeadChange, withWritePermission } from "./changes";

const id = (n: number) => String(n).repeat(24);
const owner = { id: "owner-1", email: "owner@example.test" };
const as = <T>(run: () => Promise<T>) => runWithRequestContext({ apiSecret: "synthetic-key", actor: owner }, run);

/** A small stand-in for the main server: records by path, and what every write answers. */
function server(records: Record<string, any>, write: { status?: number; data?: unknown; drop?: boolean } = {}) {
  const writes: VantageApiRequest[] = [];
  const forms: unknown[] = [];
  const api = (async (request: VantageApiRequest) => {
    const reply = (status: number, data: unknown) => ({ ok: status < 400, status, url: request.path, data });
    if (request.path === "/api/v1/form-leads/search") return reply(200, { ok: true, data: { matches: [...forms] } });
    if (request.path === "/api/v1/admin/booked-leads") {
      return reply(200, { ok: true, data: { items: Object.values(records).filter((r) => r.job_no?.includes(request.query!.job_no)) } });
    }
    if (request.method === "GET") {
      const record = records[request.path.split("/").at(-1)!];
      return record ? reply(200, { ok: true, data: record }) : reply(404, { ok: false, error: "Not found" });
    }
    writes.push(request);
    if (write.drop) throw new Error("socket hang up");
    if (request.path === "/api/v1/form-leads") forms.push({ id: "new" });
    return reply(write.status ?? 200, write.data ?? { ok: true, data: { _id: id(9) }, sheet_sync: { mode: "queued", jobs: [] } });
  }) as typeof vantageApi;
  return { api, writes };
}
const booking = (over = {}) => ({
  _id: id(1), job_no: "P5550001", book_date: "2026-12-28T00:00:00.000Z", customer: { full_name: "Pat Doe" }, deposit_amount: 500, total_binder_amount: 500,
  merchant: "Elavon", agent_allocations: [{ agent_name_snapshot: "Rep One", binder_amount: 500 }], domain_revision: 3, ...over,
});
const sale = { action: "create" as const, job_no: "P5550002", customer_name: "Sam Roe", book_date: "2026-12-28", agents: [{ name: "Rep One", binder_amount: 500 }], deposit_amount: 500, merchant: "Elavon" };

test("a preview saves nothing, and the approved token saves exactly what was shown", async () => {
  const { api, writes } = server({ [id(1)]: booking() });
  const shown = await as(() => previewBookingChange({ action: "update", booking_id: id(1), deposit_amount: 600, merchant: "Elavon", agents: [{ name: "Rep Two", binder_amount: 700 }] }, api));
  assert.equal(writes.length, 0);
  assert.deepEqual(shown.changes, [
    { field: "agents", now: [{ name: "Rep One", binder_amount: 500 }], new: [{ name: "Rep Two", binder_amount: 700 }] },
    { field: "deposit_amount", now: 500, new: 600 },
  ].sort((a, b) => shown.changes.findIndex((c) => c.field === a.field) - shown.changes.findIndex((c) => c.field === b.field)));
  assert.match(shown.warnings.join(), /binder is larger/);
  const done = await as(() => applyChange({ change_token: shown.change_token }, api));
  assert.deepEqual([done.saved, writes.length, writes[0]!.method, writes[0]!.path], [true, 1, "PATCH", `/api/v1/booked-leads/${id(1)}`]);
  assert.deepEqual(writes[0]!.body, { deposit_amount: 600, agent_allocation_mode: "replace", agent_allocations: [{ agent_name: "Rep Two", binder_amount: 700 }] });
  assert.match(done.next_step!, /check_saved_record/);

  const created = await as(() => previewBookingChange({ ...sale, lead_id: id(7) }, api));
  const filed = await as(() => applyChange({ change_token: created.change_token }, api)) as { id?: string };
  const { submission_id, ...body } = writes[1]!.body as Record<string, unknown>;
  assert.match(String(submission_id), /^mcp-/); // a retry of the same approval replays the same booking
  assert.deepEqual(body, { lead_type: "Auto", book_date: "2026-12-28", job_no: "P5550002", customer_name: "Sam Roe", agent: "Rep One", deposit_amount: 500, merchant: "Elavon", binder_amount: 500, lead_id: id(7) });
  assert.equal(filed.id, id(9));
});

test("an approval stops working when it is altered, old, someone else's, already used, or about a record that moved", async () => {
  const records = { [id(1)]: booking() };
  const { api, writes } = server(records);
  const preview = () => as(() => previewBookingChange({ action: "update", booking_id: id(1), deposit_amount: 600 }, api));
  const { change_token } = await preview();
  const [payload, mac] = change_token.split(".");
  const raised = Buffer.from(Buffer.from(payload!, "base64url").toString().replace("600", "900")).toString("base64url");
  await assert.rejects(as(() => applyChange({ change_token: `${raised}.${mac}` }, api)), /isn't valid/);
  await assert.rejects(runWithRequestContext({ apiSecret: "synthetic-key", actor: { ...owner, id: "owner-2" } }, () => applyChange({ change_token }, api)), /someone else/);
  await assert.rejects(as(() => applyChange({ change_token }, api, Date.now() + 16 * 60_000)), /15 minutes/);
  // Another save touched the booking, or this change already landed.
  records[id(1)] = booking({ domain_revision: 4 });
  await assert.rejects(as(() => applyChange({ change_token }, api)), /changed after the preview/);
  // A finished sheet row is not a change to the booking.
  const again = await preview();
  records[id(1)] = booking({ domain_revision: 4, sheet_sync: [{ status: "synced" }], updatedAt: "2026-12-29T00:00:00Z" });
  assert.equal((await as(() => applyChange({ change_token: again.change_token }, api))).saved, true);

  const lead = { action: "create" as const, kind: "form" as const, name: "Sam Roe", phone_number: "555-010-0000", source_company: "main_site", pickup_zip: "33101", delivery_zip: "10001", move_size: "Studio" as const };
  const form = await as(() => previewLeadChange(lead, api));
  assert.equal((await as(() => applyChange({ change_token: form.change_token }, api))).saved, true);
  assert.deepEqual(writes.at(-1)!.body, { name: "Sam Roe", phone_number: "555-010-0000", source_company: "main_site", pickup_zip: "33101", destination_zip: "10001", move_size: "Studio", post_to_granot: false, no_sync: false }); // on Master Leads, not in Granot
  await assert.rejects(as(() => applyChange({ change_token: form.change_token }, api)), /already created/);
});

test("the Owner's rules refuse before anything is previewed", async () => {
  const records = {
    [id(1)]: booking(), [id(2)]: booking({ _id: id(2), job_no: "5550003", cancelled: { _id: id(3) } }),
    [id(4)]: { _id: id(4), name: "Pat Doe", phone_number: "(555) 010-0000", booked: id(1) },
  };
  const { api, writes } = server(records);
  const cancel = { cancel_date: "2026-12-29", refund_amount: 500, reason: "Refunded", kind: "refund" as const };
  const cases: Array<[() => Promise<unknown>, RegExp]> = [
    [() => previewLeadChange({ action: "create", kind: "call", phone_number: "5550100000" }, api), /Call Leads can't be created/],
    [() => previewBookingChange({ ...sale, job_no: "5550001" }, api), /already has a booking/], // P5550001 and 5550001 are one job
    [() => previewBookingChange({ ...sale, merchant: undefined, deposit_amount: undefined }, api), /Still needed: deposit_amount, merchant/],
    [() => previewBookingChange({ ...sale, referral: true, lead_id: id(4) }, api), /Referral has no lead/],
    [() => previewBookingChange({ action: "update", booking_id: id(1), source: "10best Inbounds" }, api), /changed in Vantage Admin/],
    [() => previewBookingChange({ action: "update", booking_id: id(1), deposit_amount: 500 }, api), /nothing to change/],
    [() => previewBookingChange({ action: "delete", booking_id: id(2) }, api), /Delete the cancellation first/],
    [() => previewLeadChange({ action: "delete", kind: "form", lead_id: id(4) }, api), /Delete the booking first/],
    [() => previewLeadChange({ action: "update", kind: "form", lead_id: id(4), phone_number: "+1 555 010 0000" }, api), /nothing to change/],
    [() => previewCancellationChange({ action: "create", booking_id: id(2), ...cancel }, api), /already cancelled/],
    [() => previewBookingChange({ action: "update", booking_id: id(8), deposit_amount: 1 }, api), /No Booking has this id/],
  ];
  for (const [run, message] of cases) await assert.rejects(as(run), message);
  const partial = await as(() => previewCancellationChange({ action: "create", booking_id: id(1), ...cancel, refund_amount: 200 }, api));
  assert.match(partial.warnings.join(), /partial refund/);
  assert.equal(writes.length, 0);
});

test("a refused save says nothing changed; a lost answer never invites a blind retry", async () => {
  const results: Array<[Parameters<typeof server>[1], unknown, RegExp]> = [
    [{ status: 409, data: { ok: false, error: "Another booking already uses this job number", reason: "job_number_taken", existing_booking_id: id(5) } }, false, /Nothing was saved/],
    [{ status: 500, data: { ok: false } }, "unknown", /before trying again/],
    [{ drop: true }, "unknown", /Don't try again yet/],
  ];
  for (const [write, saved, next] of results) {
    const { api } = server({ [id(1)]: booking() }, write);
    const { change_token } = await as(() => previewBookingChange({ action: "delete", booking_id: id(1) }, api));
    const result = await as(() => applyChange({ change_token }, api)) as Record<string, any>;
    assert.deepEqual([result.ok, result.saved], [false, saved]);
    assert.match(result.next_step, next);
    if (saved === false) assert.equal(result.existing_booking_id, id(5));
  }
  const denied = await runWithRequestContext({ apiSecret: "synthetic-key" }, () => withWritePermission(async () => assert.fail("must not run"))({})) as { isError: boolean };
  assert.equal(denied.isError, true);
});
