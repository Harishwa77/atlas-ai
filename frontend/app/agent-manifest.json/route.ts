import { NextRequest, NextResponse } from "next/server";
import { capabilitiesPayload, publicOrigin } from "@/lib/atlas/service";
import { ATLAS_VERSION } from "@/lib/atlas/store";

export function GET(req: NextRequest) {
  const base = publicOrigin(req);
  return NextResponse.json({
    name: "ATLAS Research-to-Paper Agent",
    version: ATLAS_VERSION,
    base_url: base,
    discovery: `${base}/.well-known/agent-card.json`,
    capabilities: capabilitiesPayload(),
    endpoints: {
      invoke: "/api/v1/agent/invoke",
      analyze: "/api/v1/projects/{id}/analyze",
      analyze_async: "/api/v1/projects/{id}/analyze/async",
      literature_check: "/api/v1/projects/{id}/literature-check",
      evidence: "/api/v1/projects/{id}/evidence",
      exports: [
        "/api/v1/projects/{id}/paper/export.md",
        "/api/v1/projects/{id}/paper/export.tex",
        "/api/v1/projects/{id}/paper/export.bib",
        "/api/v1/projects/{id}/paper/export.docx",
        "/api/v1/projects/{id}/paper/export.zip",
      ],
      shares: "/api/v1/shares/{share_id}",
      jobs: "/api/v1/jobs/{job_id}",
      chat: "/api/v1/projects/{id}/chat",
    },
  });
}
