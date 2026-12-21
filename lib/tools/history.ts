import { z } from "zod";
import { formatVantageApiResult, vantageApi, type VantageApiQuery } from "../vantage-api";

/**
 * Read-only history tools for the general endpoint.
 *
 * Every tool is a thin call to `/api/v1/internal/sales-intelligence/history/*` on the main
 * server with the request's `x-api-secret`. The server assembles, bounds and redacts; nothing
 * here touches Mongo. The tools return canonical records and provider metadata only: no call
 * analyses, conversations, Move assessments, Outreach records, transcript text, Lead Message
 * bodies or emails.
 */
export const HISTORY_PREFIX = "/api/v1/internal/sales-intelligence/history";

const oid = z.string().regex(/^[a-f\d]{24}$/i, "Expected a 24-hex Mongo id");
const phone = z.string().trim().min(3).max(32);
const leadModel = z.enum(["FormLead", "CallLead"]);
const exactlyOne = <T extends Record<string, unknown>>(keys: (keyof T)[], message: string) =>
  [(value: T) => keys.filter((key) => value[key] !== undefined).length === 1, message] as const;

export const findContactNumberInputSchema = z
  .object({ phone: phone.optional(), contact_number_id: oid.optional() })
  .strict()
  .refine(...exactlyOne(["phone", "contact_number_id"], "Provide exactly one of phone or contact_number_id"));

export const findLeadCandidatesInputSchema = z
  .object({
    phone: phone.optional(),
    contact_number_id: oid.optional(),
    stated_name: z.string().trim().min(1).max(200).optional(),
    reference_mentions: z.array(z.string().trim().min(1).max(200)).max(10).optional(),
  })
  .strict()
  .refine(...exactlyOne(["phone", "contact_number_id"], "Provide exactly one of phone or contact_number_id"));

const changeLimit = z.number().int().min(1).max(500);
const changeCursor = z.string().min(1).max(2048).regex(/^[A-Za-z0-9_-]+$/);
export const getLeadHistoryInputSchema = z.object({
  model: leadModel, id: oid,
  change_limit: changeLimit.optional().describe("Entity changes per page (default 50). Retry smaller if too large."),
  change_cursor: changeCursor.optional().describe("Opaque next_cursor from the last complete page for this exact lead."),
  changes_only: z.boolean().optional().describe("Request just the changes page, particularly on follow-up reads."),
}).strict();

const historyPageSchema = z.object({
  changes: z.array(z.unknown()),
  change_page: z.object({
    limit: changeLimit, returned: z.number().int().min(0).max(500),
    has_more: z.boolean(), next_cursor: changeCursor.nullable(),
  }),
});

export type HistoryApi = typeof vantageApi;

async function history(api: HistoryApi, path: string, query?: VantageApiQuery) {
  return formatVantageApiResult(await api({ method: "GET", path: `${HISTORY_PREFIX}${path}`, query }));
}

export async function findContactNumber(input: z.infer<typeof findContactNumberInputSchema>, api: HistoryApi = vantageApi) {
  return history(api, "/contact-number", { phone: input.phone, id: input.contact_number_id });
}

export async function findLeadCandidates(input: z.infer<typeof findLeadCandidatesInputSchema>, api: HistoryApi = vantageApi) {
  // The route reads repeated `reference` keys; `buildVantageApiUrl` sets one value per key, so join here.
  const query: VantageApiQuery = { phone: input.phone, contact_number_id: input.contact_number_id, stated_name: input.stated_name };
  const path = input.reference_mentions?.length
    ? `/lead-candidates?${input.reference_mentions.map((mention) => `reference=${encodeURIComponent(mention)}`).join("&")}`
    : "/lead-candidates";
  return history(api, path, query);
}

export async function getLeadHistory(input: z.infer<typeof getLeadHistoryInputSchema>, api: HistoryApi = vantageApi) {
  // Omit unspecified pagination fields for compatibility with legacy servers.
  const query = getLeadHistoryInputSchema.parse(input);
  const result = await history(api, "/lead", query);
  const page = z.object({ ok: z.literal(true), data: historyPageSchema }).safeParse(result.data);
  const info = page.success ? page.data.data.change_page : null;
  if (page.success && info && (info.returned !== page.data.data.changes.length ||
      info.returned > info.limit || (query.change_limit !== undefined && query.change_limit !== info.limit) ||
      (info.has_more ? !info.next_cursor || info.next_cursor === query.change_cursor || info.returned === 0 : info.next_cursor !== null))) {
    throw new Error("Invalid change page. Stop pagination and retry the same cursor.");
  }
  return { ...result, evidence_coverage: {
    complete_history: "not_guaranteed",
    source: "materialized_business_facts",
    includes_granot_observations: false,
    external_checks_performed: { granot_live: false, ringcentral_audio: false, google_sheets: false, processor_settlement: false },
    change_pagination: info ? "reported" : "unknown",
    limits: { contact_numbers: 50, entity_changes: info?.limit ?? 50, bookings: 10, cancellations: 10, lead_messages: 50 },
    warning: info
      ? "Follow change_page.next_cursor only from complete pages while has_more. Other history remains bounded."
      : "No verified change_page. Pagination support and remaining changes are unknown. Do not advance a cursor.",
  } };
}

/** Tool catalog for the general endpoint; `register.ts` binds each entry with `wrap`. */
export const HISTORY_TOOLS = [
  {
    name: "find_contact_number",
    title: "Find contact number",
    description:
      "Resolve a phone number (any format) or a Contact Number id to the Contact Number record: E.164, caller-ID names, first and last activity, the call summary (calls in, out and missed, the last call, last inbound and outbound call, waiting_since when a missed call is still waiting on us), its current Lead, other Leads with the same phone and how the link was set (automatic or Owner pin, plus Leads the Owner unlinked). Use this first to turn a phone number into ids for find_lead_candidates and get_lead_history.",
    inputSchema: findContactNumberInputSchema,
    run: findContactNumber,
  },
  {
    name: "find_lead_candidates",
    title: "Find lead candidates",
    description:
      "Which Leads could this phone number belong to? Uses the indexed phone paths of Form and Call Leads, the caller-ID name and, when given, a name the customer stated or a reference they mentioned (form, job number). Each candidate carries its basis, its link to the number (link: lead, other_lead, excluded when the Owner unlinked it, or null), duplicate/booked/cancelled flags, received time and source. Use when a number has no Lead or the wrong one.",
    inputSchema: findLeadCandidatesInputSchema,
    run: findLeadCandidates,
  },
  {
    name: "get_lead_history",
    title: "Get lead history",
    description:
      "Read a Lead's saved origin, current facts, linked Contact Numbers, Entity Changes, official Bookings and Cancellations, and message delivery metadata. Granot updates appear in the saved business facts. Use change_limit (1–500, default 50) and pass change_page.next_cursor as change_cursor with the same model/id while has_more. Use changes_only=true on later pages. If clipped retry the same cursor with fewer changes. Missing pagination is unknown.",
    inputSchema: getLeadHistoryInputSchema,
    run: getLeadHistory,
  },
] as const;
