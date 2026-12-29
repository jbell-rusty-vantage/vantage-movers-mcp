import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { toolErrorResult, toolTextResult } from "../json-result";
import { READ_SCOPE } from "../oauth";
import { formatVantageApiResult, vantageApi } from "../vantage-api";
import {
  createLead,
  createLeadInputSchema,
  deleteLead,
  deleteLeadInputSchema,
  getLead,
  getLeadInputSchema,
  listLeads,
  listLeadsInputSchema,
  searchLeads,
  searchLeadsInputSchema,
  updateLead,
  updateLeadInputSchema,
} from "./leads";
import { HISTORY_TOOLS } from "./history";
import { BUSINESS_TOOLS } from "./business";
import { SALES_TOOLS } from "./sales";
import { CHANGE_TOOLS, withWritePermission, writeMeta } from "./changes";
import {
  mongoAggregateInputSchema,
  mongoAggregateTool,
  mongoCollectionIndexesInputSchema,
  mongoCollectionIndexesTool,
  mongoCollectionSchemaInputSchema,
  mongoCollectionSchemaTool,
  mongoCountInputSchema,
  mongoCountTool,
  mongoDbStatsInputSchema,
  mongoDbStatsTool,
  mongoFindInputSchema,
  mongoFindTool,
  mongoListCollectionsInputSchema,
  mongoListCollectionsTool,
  mongoListDatabasesInputSchema,
  mongoListDatabasesTool,
} from "./mongo-ops";

/** ChatGPT reads this to know the manager tools need the Owner's sign-in. */
const signInMeta = { securitySchemes: [{ type: "oauth2", scopes: [READ_SCOPE] }] };
const readAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

function wrap<T>(run: (input: T) => Promise<unknown>) {
  return async (input: T) => {
    try {
      return toolTextResult(await run(input));
    } catch (error) {
      return toolErrorResult(error);
    }
  };
}

export function registerVantageTools(server: McpServer, options: { manager?: boolean } = {}) {
  const _meta = options.manager ? signInMeta : undefined;

  server.registerTool(
    "vantage_health",
    {
      title: "Vantage API health",
      annotations: readAnnotations,
      _meta,
      description:
        "Ping the Vantage / Granot backend health and database endpoints.",
      inputSchema: z.object({}).strict(),
    },
    wrap(async () => {
      const [health, db] = await Promise.all([
        vantageApi({ method: "GET", path: "/health" }),
        vantageApi({ method: "GET", path: "/db" }),
      ]);
      return {
        ok: health.ok && db.ok,
        health: formatVantageApiResult(health),
        db: formatVantageApiResult(db),
      };
    }),
  );

  server.registerTool(
    "search_leads",
    {
      title: "Search leads",
      annotations: readAnnotations,
      _meta,
      description:
        "Scored identity search for Form Leads or Call Leads. Use this to resolve a person by phone, email, name, Tracking Reference, or Job Number. Writes never go through this tool.",
      inputSchema: searchLeadsInputSchema,
    },
    wrap(searchLeads),
  );

  server.registerTool(
    "list_leads",
    {
      title: "List leads",
      annotations: readAnnotations,
      _meta,
      description:
        "Browse recent Form Leads or Call Leads with optional text and source filters. Distinct from scored search_leads.",
      inputSchema: listLeadsInputSchema,
    },
    wrap(listLeads),
  );

  server.registerTool(
    "get_lead",
    {
      title: "Get lead",
      annotations: readAnnotations,
      _meta,
      description: "Fetch one Form Lead or Call Lead by Mongo id. Call detail uses the production Admin read; Form detail follows the main server database configuration.",
      inputSchema: getLeadInputSchema,
    },
    wrap(getLead),
  );

  if (!options.manager) server.registerTool(
    "create_lead",
    {
      title: "Create lead",
      description:
        "Create a Form Lead through the Vantage API. Call Leads cannot be created manually; ordinary Call creation requires qualified RingCentral ingestion. Do not insert leads directly in Mongo.",
      inputSchema: createLeadInputSchema,
    },
    wrap(createLead),
  );

  if (!options.manager) server.registerTool(
    "update_lead",
    {
      title: "Update lead",
      description:
        "Patch a Form Lead or Call Lead through the Vantage API. Use the official write path so Sheet Sync stays owned by the backend.",
      inputSchema: updateLeadInputSchema,
    },
    wrap(updateLead),
  );

  if (!options.manager) server.registerTool(
    "delete_lead",
    {
      title: "Delete lead",
      description:
        "Delete a Form Lead or Call Lead through the Vantage API. confirm must be true. Set cascade when a booked Form Lead must be removed with its booking chain.",
      inputSchema: deleteLeadInputSchema,
    },
    wrap(deleteLead),
  );

  // Read-only main server routes; never Mongo.
  for (const tool of [...HISTORY_TOOLS, ...BUSINESS_TOOLS, ...SALES_TOOLS]) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.inputSchema,
        annotations: readAnnotations, _meta },
      wrap(tool.run as (input: unknown) => Promise<unknown>),
    );
  }

  // The manager surface uses business reads and previewed changes only; technical Mongo
  // exploration and the older administrative mutations remain on the original endpoint.
  if (options.manager) {
    // Visible to every client so it can offer to ask for the permission; each call checks it.
    for (const tool of CHANGE_TOOLS) {
      server.registerTool(
        tool.name,
        { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations, _meta: writeMeta },
        withWritePermission(tool.run as (input: unknown) => Promise<unknown>),
      );
    }
    return;
  }

  server.registerTool(
    "mongo_list_databases",
    {
      title: "MongoDB list databases",
      description:
        "Read-only Atlas inventory, matching the official MongoDB MCP list-databases tool.",
      inputSchema: mongoListDatabasesInputSchema,
    },
    wrap(mongoListDatabasesTool),
  );

  server.registerTool(
    "mongo_list_collections",
    {
      title: "MongoDB list collections",
      description:
        "Read-only collection list for a database. Defaults to vantagemovers unless TEST_MODE is on.",
      inputSchema: mongoListCollectionsInputSchema,
    },
    wrap(mongoListCollectionsTool),
  );

  server.registerTool(
    "mongo_collection_schema",
    {
      title: "MongoDB collection schema",
      description:
        "Infer field types from a recent sample of documents. Read-only. Same idea as the official MongoDB MCP collection-schema tool.",
      inputSchema: mongoCollectionSchemaInputSchema,
    },
    wrap(mongoCollectionSchemaTool),
  );

  server.registerTool(
    "mongo_collection_indexes",
    {
      title: "MongoDB collection indexes",
      description: "Describe indexes on a collection. Read-only.",
      inputSchema: mongoCollectionIndexesInputSchema,
    },
    wrap(mongoCollectionIndexesTool),
  );

  server.registerTool(
    "mongo_find",
    {
      title: "MongoDB find",
      description:
        "Read-only find. Prefer Vantage lead tools for lead CRUD. Limit is capped at 50. Do not use this to mutate documents.",
      inputSchema: mongoFindInputSchema,
    },
    wrap(mongoFindTool),
  );

  server.registerTool(
    "mongo_aggregate",
    {
      title: "MongoDB aggregate",
      description:
        "Read-only aggregation. $out and $merge are blocked. Result size is capped.",
      inputSchema: mongoAggregateInputSchema,
    },
    wrap(mongoAggregateTool),
  );

  server.registerTool(
    "mongo_count",
    {
      title: "MongoDB count",
      description: "Count documents in a collection. Read-only.",
      inputSchema: mongoCountInputSchema,
    },
    wrap(mongoCountTool),
  );

  server.registerTool(
    "mongo_db_stats",
    {
      title: "MongoDB db stats",
      description: "Database storage statistics. Read-only.",
      inputSchema: mongoDbStatsInputSchema,
    },
    wrap(mongoDbStatsTool),
  );
}
