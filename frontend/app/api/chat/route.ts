import { NextRequest, NextResponse } from "next/server";
import { getGroqModel, isGroqEnabled, streamGroqChat } from "@/lib/atlas/groq";
import type { ChatScope, ThinkingLevel } from "@/lib/atlas/gemini";
import { buildAllKnowledgeContext, buildAllKnowledgeSummary } from "@/lib/atlas/knowledge";
import { localChatReply } from "@/lib/atlas/service";
import { checkRateLimit, clientRateLimitKey } from "@/lib/atlas/rate-limit";
import { apiToken, getState, isAuthorized, persistState, utcNow } from "@/lib/atlas/store";
import type { ChatEntry } from "@/lib/atlas/types";

const ALLOWED_SCOPES = new Set<ChatScope>(["all", "project", "general"]);
const ALLOWED_THINKING = new Set<ThinkingLevel>(["minimal", "low", "medium", "high"]);

function localRepositoryAnswer(message: string, projectId: string | null, authorized: boolean, scope: ChatScope) {
  if (!authorized || scope === "general" || !projectId) return null;
  if (!/\b(algorithm|algorithms|model|models|method|methods|technique|techniques)\b/i.test(message)) return null;
  const project = getState().projects[projectId];
  if (!project?.repo_analysis) return null;
  return localChatReply(project, message);
}

function saveFallbackMessage(message: string, reply: string, scope: ChatScope) {
  const state = getState();
  const now = utcNow();
  const existing = state.global_chat || [];
  existing.push(
    { role: "user", content: message, scope, created_at: now },
    { role: "assistant", content: reply, provider: "ATLAS repository evidence (local)", sources: [], scope, created_at: now }
  );
  state.global_chat = existing.slice(-40);
  persistState();
}

function localAnswerResponse(reply: string, scope: ChatScope, workspaceIncluded: boolean) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      send("meta", { model: "ATLAS repository evidence (local)", scope, workspaceIncluded, webSearch: false, thinkingLevel: "minimal" });
      send("delta", { text: reply });
      send("done", { model: "ATLAS repository evidence (local)", sources: [], workspaceIncluded });
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}

export async function GET(req: NextRequest) {
  const authorized = isAuthorized(req);
  const authRequired = Boolean(apiToken());
  const state = getState();

  return NextResponse.json({
    enabled: isGroqEnabled(),
    model: getGroqModel(),
    provider: "Groq",
    authRequired,
    workspaceAuthorized: authorized,
    knowledgeSummary: authorized ? buildAllKnowledgeSummary() : null,
    messages: authorized ? (state.global_chat || []) : [],
  });
}

export async function POST(req: NextRequest) {
  const rl = checkRateLimit(clientRateLimitKey(req, "chat"), 25, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { detail: `Rate limit exceeded. Try again in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let body: {
    message?: unknown;
    history?: unknown;
    scope?: unknown;
    projectId?: unknown;
    webSearch?: unknown;
    thinkingLevel?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ detail: "Invalid JSON request body" }, { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) {
    return NextResponse.json({ detail: "Message is required" }, { status: 400 });
  }
  if (message.length > 16000) {
    return NextResponse.json({ detail: "Message is too long (max 16,000 characters)" }, { status: 400 });
  }

  const rawScope = typeof body.scope === "string" ? body.scope : "all";
  const scope: ChatScope = ALLOWED_SCOPES.has(rawScope as ChatScope) ? (rawScope as ChatScope) : "all";
  const projectId = typeof body.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : null;
  const authorized = isAuthorized(req);
  const workspaceIncluded = authorized && scope !== "general";

  const activeProject = projectId ? getState().projects[projectId] : null;
  const asksAboutRepoAlgorithms = /\b(algorithm|algorithms|model|models|method|methods|technique|techniques)\b/i.test(message);
  if (
    authorized && scope !== "general" && activeProject?.repo_analysis?.detected?.models?.length && asksAboutRepoAlgorithms
  ) {
    const localAnswer = localChatReply(activeProject, message);
    saveFallbackMessage(message, localAnswer, scope);
    return localAnswerResponse(localAnswer, scope, workspaceIncluded);
  }

  if (!isGroqEnabled()) {
    const localAnswer = localRepositoryAnswer(message, projectId, authorized, scope);
    if (localAnswer) {
      if (authorized) saveFallbackMessage(message, localAnswer, scope);
      return localAnswerResponse(localAnswer, scope, workspaceIncluded);
    }
    return NextResponse.json(
      { detail: "GROQ_API_KEY is not configured on the server. Set it in the server environment and restart the app." },
      { status: 503 }
    );
  }

  const rawThinking = typeof body.thinkingLevel === "string" ? body.thinkingLevel : "medium";
  const thinkingLevel: ThinkingLevel = ALLOWED_THINKING.has(rawThinking as ThinkingLevel)
    ? (rawThinking as ThinkingLevel)
    : "medium";

  const webSearch = body.webSearch !== false;

  const context = workspaceIncluded
    ? buildAllKnowledgeContext({ query: message, projectId, scope })
    : buildAllKnowledgeContext({ query: message, scope: "general" });

  const knowledgeSummary = workspaceIncluded ? buildAllKnowledgeSummary() : null;

  const clientHistory: Pick<ChatEntry, "role" | "content">[] = Array.isArray(body.history)
    ? body.history
        .filter((m): m is { role: unknown; content: unknown } => Boolean(m && typeof m === "object"))
        .map((m) => ({
          role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: typeof m.content === "string" ? m.content.slice(0, 6000) : "",
        }))
        .filter((m) => m.content.trim().length > 0)
        .slice(-14)
    : [];

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      send("meta", {
        model: getGroqModel(),
        scope,
        workspaceIncluded,
        webSearch,
        thinkingLevel,
        knowledgeSummary,
      });

      try {
        for await (const evt of streamGroqChat({
          history: clientHistory,
          message,
          context,
          scope,
          workspaceIncluded,
          webSearch,
        })) {
          if (evt.type === "delta") {
            send("delta", { text: evt.text });
          } else if (evt.type === "sources") {
            send("sources", { sources: evt.sources });
          } else if (evt.type === "done") {
            if (authorized) {
              const state = getState();
              const now = utcNow();
              const existing = state.global_chat || [];
              existing.push(
                { role: "user", content: message, scope, created_at: now },
                {
                  role: "assistant",
                  content: evt.text,
                  provider: `Groq (${evt.model})`,
                  sources: evt.sources,
                  scope,
                  created_at: now,
                }
              );
              state.global_chat = existing.slice(-40);
              persistState();
            }
            send("done", {
              model: evt.model,
              sources: evt.sources,
              workspaceIncluded,
            });
          } else if (evt.type === "error") {
            const localAnswer = localRepositoryAnswer(message, projectId, authorized, scope);
            if (localAnswer) {
              if (authorized) saveFallbackMessage(message, localAnswer, scope);
              send("delta", { text: localAnswer });
              send("done", { model: "ATLAS repository evidence (local)", sources: [], workspaceIncluded });
            } else {
              send("error", { error: evt.error });
            }
          }
        }
      } catch (err) {
        const localAnswer = localRepositoryAnswer(message, projectId, authorized, scope);
        if (localAnswer) {
          if (authorized) saveFallbackMessage(message, localAnswer, scope);
          send("delta", { text: localAnswer });
          send("done", { model: "ATLAS repository evidence (local)", sources: [], workspaceIncluded });
        } else {
          send("error", { error: err instanceof Error ? err.message : String(err) });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function DELETE(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ detail: "Invalid or missing API key" }, { status: 401 });
  }
  const state = getState();
  state.global_chat = [];
  persistState();
  return NextResponse.json({ cleared: true });
}
