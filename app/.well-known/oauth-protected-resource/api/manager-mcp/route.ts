import { protectedResourceMetadata } from "@/lib/oauth";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(protectedResourceMetadata(), { headers: { "access-control-allow-origin": "*" } });
}
