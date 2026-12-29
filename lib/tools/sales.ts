import { z } from "zod";
import { oauthConfig } from "../oauth";
import { formatVantageApiResult, vantageApi } from "../vantage-api";

const day = z.iso.date();
export const listSalesToFinalizeInputSchema = z.object({
  date: day.describe("The business day, YYYY-MM-DD in America/New_York. Resolve words like yesterday first."),
  to: day.optional().describe("Last day of a range that starts on date. At most 7 days in all."),
}).strict().refine(({ date, to }) => !to || (to >= date && (Date.parse(to) - Date.parse(date)) / 864e5 < 7), "to must be date or up to 6 days after it");

type Totals = { on_sheet: number; filed: number; ready: number; needs_answer: number; do_not_file: number };

/** The same guidance in every client, whether or not it supports prompts. */
function nextStep({ on_sheet, ready, needs_answer }: Totals): string {
  if (!on_sheet) return "The Owner's sheet has no sales for these days. Say so, and that a sale nobody entered on the sheet can't appear here.";
  const steps = [
    ready ? "show the ready sales in one table with the lead or \"No lead\"" : "",
    needs_answer ? "ask the one question in reasons for each sale that needs an answer" : "",
  ].filter(Boolean);
  return `Give the counts first. ${steps.length ? `Then ${steps.join(", and ")}. ` : "Nothing is waiting to be filed. "}To file one, use preview_booking_change and get the Owner's yes, or he can file it in Vantage Admin at file_in_admin.`;
}

export async function listSalesToFinalize(input: z.infer<typeof listSalesToFinalizeInputSchema>, api: typeof vantageApi = vantageApi) {
  const { date, to } = listSalesToFinalizeInputSchema.parse(input);
  const result = formatVantageApiResult(await api({ method: "GET", path: "/api/v1/admin/booking-sales-to-finalize", query: { from: date, to: to ?? date } }));
  const totals = (result.data as { data?: { totals?: Totals } } | null)?.data?.totals;
  if (!result.ok || !totals) return { ...result, ok: false };
  return { ...result, next_step: nextStep(totals), file_in_admin: `${oauthConfig().issuer}/bookings/precise` };
}

export const compareBookingRecordsInputSchema = z.object({
  job_no: z.string().trim().regex(/^[A-Za-z]{0,3}\s?\d{5,12}$/).optional().describe("One job number, with or without its P."),
  date: day.optional().describe("Or a business day, YYYY-MM-DD in America/New_York."),
  to: day.optional().describe("Last day of a range that starts on date. At most 7 days in all."),
}).strict()
  .refine((v) => Boolean(v.job_no) !== Boolean(v.date), "Give job_no or date, not both")
  .refine((v) => !v.to || Boolean(v.date && v.to >= v.date && (Date.parse(v.to) - Date.parse(v.date)) / 864e5 < 7), "to goes with date and is up to 6 days after it");

type ComparedSale = { sale_id: string; job_no: string | null; book_date: string | null; verdict: string };

export async function compareBookingRecords(input: z.infer<typeof compareBookingRecordsInputSchema>, api: typeof vantageApi = vantageApi) {
  const { job_no, date, to } = compareBookingRecordsInputSchema.parse(input);
  const query = job_no ? { job_no } : { from: date, to: to ?? date };
  const result = formatVantageApiResult(await api({ method: "GET", path: "/api/v1/admin/booking-record-comparison", query }));
  const envelope = result.data as { data?: { sales?: ComparedSale[] } } | null;
  const sales = envelope?.data?.sales;
  if (!result.ok || !sales) return { ...result, ok: false };
  const next_step = !sales.length
    ? "None of the four records has a sale here. Say what was searched. Sales before covered_from are not covered."
    : "Give the totals, then each sale that isn't all_agree: what differs, each record's value, and the correction you suggest. Offer to preview it with preview_booking_change or preview_cancellation_change. The Owner's sheet is his source of truth for sales, deposits and refunds. Never call an Unavailable sheet a match.";
  if (job_no) return { ...result, next_step };
  // A sale where everything agrees needs one line, so a week fits one reply. Ask by job_no for its full record.
  const short = sales.map((sale) => (sale.verdict === "all_agree"
    ? { sale_id: sale.sale_id, job_no: sale.job_no, book_date: sale.book_date, verdict: sale.verdict } : sale));
  return { ...result, data: { ...envelope, data: { ...envelope!.data, sales: short } }, next_step };
}

export const SALES_TOOLS = [
  {
    name: "list_sales_to_finalize",
    title: "List sales to finalize",
    description:
      "Use this when the Owner asks what he can finalize, book, file or close out for a day, or which sales Vantage is missing. Reads his booking sheet live and sorts each sale: filed (already a Vantage booking), ready, needs_answer (reasons holds the question to ask) or do_not_file (reasons says why). The parts of totals add up to on_sheet. lead.would_link is the lead filing would link; null means the sale is filed without a lead, which is fine. lead.suggestions are only possible leads, never links. granot_only lists jobs Granot has booked that are not on the sheet. undated_rows belong to no day. Read-only: it files nothing. If output_coverage says the answer is partial, ask for one day at a time.",
    inputSchema: listSalesToFinalizeInputSchema,
    run: listSalesToFinalize,
  },
  {
    name: "compare_booking_records",
    title: "Compare booking records",
    description:
      "Use this to check whether the Owner's booking sheet (Booked Deals), Vantage's database, Master Booked and Master Leads agree, for one job number or for a day (up to 7). Reads all of them live. verdict is all_agree, differences, not_in_vantage or not_on_owner_sheet. differences lists what the sheet, Vantage and saved Granot facts disagree on; severity info is minor. master_sheets.rows lists each Master Booked or Master Leads row that should exist, its status (Verified, Mismatch, Missing, Duplicate, Misplaced, Skipped, Unavailable) and the columns that differ. A sale filed without a lead has no Master Leads row. On a day range, sales that agree are one line: ask by job_no for the full record. This only reads: corrections go through the preview tools.",
    inputSchema: compareBookingRecordsInputSchema,
    run: compareBookingRecords,
  },
] as const;
