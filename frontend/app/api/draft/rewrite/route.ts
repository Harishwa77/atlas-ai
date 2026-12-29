import { NextRequest, NextResponse } from "next/server";
import { rewriteDraftSection } from "@/lib/atlas/gemini";
import { checkRateLimit, clientRateLimitKey } from "@/lib/atlas/rate-limit";
import { buildChatContext } from "@/lib/atlas/service";
import { getState, isAuthorized } from "@/lib/atlas/store";

export async function POST(req: NextRequest) {
  const rl = checkRateLimit(clientRateLimitKey(req, "draft-rewrite"), 15, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { detail: `Rate limit exceeded. Try again in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let body: {
    sectionName?: unknown;
    content?: unknown;
    instruction?: unknown;
    projectId?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ detail: "Invalid JSON request body" }, { status: 400 });
  }

  const sectionName = typeof body.sectionName === "string" ? body.sectionName.trim().slice(0, 80) : "Draft Section";
  const content = typeof body.content === "string" ? body.content.trim() : "";
  const instruction =
    typeof body.instruction === "string" && body.instruction.trim()
      ? body.instruction.trim().slice(0, 1000)
      : "Tighten academic clarity and conciseness while preserving all factual claims and TODO markers.";

  if (!content) {
    return NextResponse.json({ detail: "Section content is required" }, { status: 400 });
  }
  if (content.length > 16000) {
    return NextResponse.json({ detail: "Section content is too long (max 16,000 characters)" }, { status: 400 });
  }

  let projectContext = "";
  const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
  if (projectId && isAuthorized(req)) {
    const project = getState().projects[projectId];
    if (project) projectContext = buildChatContext(project);
  }

  const result = await rewriteDraftSection({
    sectionName,
    content,
    instruction,
    projectContext,
  });

  if (!result.ok) {
    return NextResponse.json({ detail: result.error }, { status: 502 });
  }
  return NextResponse.json({ rewritten: result.rewritten, model: result.model });
}
