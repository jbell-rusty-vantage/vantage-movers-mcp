import assert from "node:assert/strict";
import test from "node:test";
import { buildVantageApiUrl } from "../vantage-api";
import {
  createLeadInputSchema,
  deleteLeadInputSchema,
  getLeadInputSchema,
  updateLeadInputSchema,
  searchLeadsInputSchema,
} from "./leads";

test("searchLeadsInputSchema requires an identity field", () => {
  const missing = searchLeadsInputSchema.safeParse({ kind: "form" });
  assert.equal(missing.success, false);

  const parsed = searchLeadsInputSchema.parse({
    kind: "call",
    phone_number: "5551234567",
  });
  assert.equal(parsed.phone_number, "5551234567");
});

test("createLeadInputSchema enforces form identity and move facts", () => {
  const missing = createLeadInputSchema.safeParse({
    kind: "form",
    phone_number: "5551234567",
  });
  assert.equal(missing.success, false);

  const parsed = createLeadInputSchema.parse({
    kind: "form",
    name: "Ada Lovelace",
    phone_number: "5551234567",
    pickup_zip: "10001",
    destination_zip: "94105",
    move_size: "Studio",
    email: "ada@example.com",
  });
  assert.equal(parsed.kind, "form");
  assert.equal(parsed.move_size, "Studio");
});

test("createLeadInputSchema rejects manual Call Lead creation", () => {
  const parsed = createLeadInputSchema.safeParse({
    kind: "call",
    job_no: "P5556278",
  });
  assert.equal(parsed.success, false);
});

test("deleteLeadInputSchema requires an explicit confirm", () => {
  const missing = deleteLeadInputSchema.safeParse({
    kind: "form",
    id: "aaaaaaaaaaaaaaaaaaaaaaaa",
  });
  assert.equal(missing.success, false);

  const parsed = deleteLeadInputSchema.parse({
    kind: "form",
    id: "aaaaaaaaaaaaaaaaaaaaaaaa",
    confirm: true,
  });
  assert.equal(parsed.confirm, true);
});

test("a lead id can't climb to another API route", () => {
  for (const id of ["../admin/exports/form-leads.csv", "..%2fadmin", "65f0000000000000000000a1/../../x", "65f0000000000000000000a1?x=1", ""]) {
    assert.equal(getLeadInputSchema.safeParse({ kind: "form", id }).success, false, id);
    assert.equal(updateLeadInputSchema.safeParse({ kind: "form", id, patch: { name: "A" } }).success, false, id);
    assert.equal(deleteLeadInputSchema.safeParse({ kind: "form", id, confirm: true }).success, false, id);
  }
  assert.equal(getLeadInputSchema.safeParse({ kind: "form", id: "65f0000000000000000000a1" }).success, true);
  for (const path of ["/api/v1/form-leads/../admin/x", "/api/v1/form-leads/%2e%2e/admin", "/api/v1/form-leads/..\\admin"]) {
    assert.throws(() => buildVantageApiUrl("https://api.example.test", path), /Invalid Vantage API path/, path);
  }
  assert.equal(buildVantageApiUrl("https://api.example.test/", "/api/v1/form-leads", { q: "a b" }), "https://api.example.test/api/v1/form-leads?q=a+b");
});
