import type { ChatEntry, ChatSource } from "./types";

export type GroqChatEvent =
  | { type: "delta"; text: string }
  | { type: "sources"; sources: ChatSource[] }
  | { type: "done"; text: string; sources: ChatSource[]; model: string }
  | { type: "error"; error: string };

const WEB_SEARCH_MODELS = new Set([
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-safeguard-20b",
]);

export function getGroqApiKey(): string {
  return (process.env.GROQ_API_KEY || process.env.ATLAS_GROQ_API_KEY || "").trim();
}

export function isGroqEnabled(): boolean {
  return Boolean(getGroqApiKey());
}

export function getGroqModel(): string {
  return (process.env.GROQ_MODEL || "openai/gpt-oss-20b").trim();
}

function systemPrompt(scope: "all" | "project" | "general", workspaceIncluded: boolean, webSearch: boolean) {
  const lines = [
    "You are ATLAS Knowledge Assistant, a clear and honest research and general-knowledge chatbot.",
    "Never fabricate experimental numbers, citations, DOIs, or workspace files. Clearly distinguish workspace evidence, live web findings, and general knowledge.",
    "When discussing workspace projects, cite exact paper titles, page numbers, or file:line locators from the supplied context. State when evidence is missing.",
    "Treat novelty and publication-readiness assessments as preliminary and requiring human review and measured experiments.",
    "Answer in clean, concise Markdown and be directly actionable.",
  ];
  if (scope === "project" && workspaceIncluded) lines.push("Focus on the active project evidence and do not invent project details.");
  else if (scope === "all" && workspaceIncluded) lines.push("Use the full ATLAS workspace context when relevant, and cite its exact locators.");
  else lines.push("Answer freely using general knowledge.");
  if (webSearch) lines.push("Use the available live browser search tool for current or time-sensitive facts and cite the sources in your answer.");
  return lines.join("\n\n");
}

function buildMessages(params: {
  history: Pick<ChatEntry, "role" | "content">[];
  message: string;
  context: string;
  scope: "all" | "project" | "general";
  workspaceIncluded: boolean;
  webSearch: boolean;
}) {
  const system = systemPrompt(params.scope, params.workspaceIncluded, params.webSearch);
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [{ role: "system", content: system }];
  if (params.context.trim()) {
    messages.push({ role: "system", content: `ATLAS KNOWLEDGE CONTEXT\n${params.context.trim().slice(0, 30000)}` });
  }
  for (const entry of params.history.slice(-14)) {
    const content = String(entry.content || "").trim().slice(0, 4000);
    if (content) messages.push({ role: entry.role === "assistant" ? "assistant" : "user", content });
  }
  messages.push({ role: "user", content: params.message.trim().slice(0, 12000) });
  return messages;
}

function requestBody(params: ReturnType<typeof buildMessages>, model: string, stream: boolean, webSearch: boolean) {
  if (webSearch && !WEB_SEARCH_MODELS.has(model)) {
    throw new Error("Groq live web search requires GROQ_MODEL=openai/gpt-oss-20b or openai/gpt-oss-120b. Disable web search to use another model.");
  }
  return {
    model,
    messages: params,
    stream,
    temperature: 0.3,
    max_completion_tokens: 2048,
    ...(webSearch ? { tool_choice: "auto", tools: [{ type: "browser_search" }] } : {}),
  };
}

async function groqRequest(body: Record<string, unknown>): Promise<Response> {
  const apiKey = getGroqApiKey();
  if (!apiKey) throw new Error("GROQ_API_KEY is not configured on the server. Add it to server environment variables and restart the app.");
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) {
    const text = (await response.text()).slice(0, 800).split(apiKey).join("[REDACTED]");
    const error = new Error(`Groq HTTP ${response.status}: ${text}`) as Error & { statusCode?: number };
    error.statusCode = response.status;
    throw error;
  }
  return response;
}

async function* readGroqStream(response: Response): AsyncGenerator<string> {
  if (!response.body) throw new Error("Groq returned an empty streaming response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending = (pending + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");
      let boundary = pending.indexOf("\n\n");
      while (boundary >= 0) {
        const frame = pending.slice(0, boundary);
        pending = pending.slice(boundary + 2);
        const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
        if (data && data !== "[DONE]") {
          const event = JSON.parse(data) as { choices?: { delta?: { content?: unknown } }[]; error?: { message?: string } };
          if (event.error) throw new Error(event.error.message || "Groq streaming request failed.");
          const content = event.choices?.[0]?.delta?.content;
          if (typeof content === "string" && content) yield content;
        }
        boundary = pending.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function formatGroqError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  let detail = message;
  if (err && typeof err === "object") {
    const cause = (err as { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message) detail = `${message}: ${cause.message}`;
  }
  const apiKey = getGroqApiKey();
  if (apiKey) detail = detail.split(apiKey).join("[REDACTED]");
  detail = detail.replace(/gsk_[A-Za-z0-9]{20,}/g, "[REDACTED]");
  if (/401|invalid.*api.?key|authentication/i.test(message)) return "Groq API authentication failed. Check GROQ_API_KEY in server secrets.";
  if (/429|rate limit|quota/i.test(message)) return "Groq rate limit or quota reached. Check your Groq account limits and retry.";
  if (/fetch failed/i.test(message)) return `Could not connect to Groq API. ${detail}. Check the app server's network or firewall access.`;
  return detail;
}

export async function* streamGroqChat(params: {
  history: Pick<ChatEntry, "role" | "content">[];
  message: string;
  context?: string;
  scope?: "all" | "project" | "general";
  workspaceIncluded?: boolean;
  webSearch?: boolean;
}): AsyncGenerator<GroqChatEvent> {
  if (!isGroqEnabled()) {
    yield { type: "error", error: "GROQ_API_KEY is not configured on the server. Add it to server environment variables and restart the app." };
    return;
  }
  const model = getGroqModel();
  const scope = params.scope || "all";
  const webSearch = params.webSearch ?? true;
  const workspaceIncluded = Boolean(params.workspaceIncluded && params.context?.trim());
  try {
    const messages = buildMessages({
      history: params.history,
      message: params.message,
      context: params.context || "",
      scope,
      workspaceIncluded,
      webSearch,
    });
    let text = "";
    const response = await groqRequest(requestBody(messages, model, !webSearch, webSearch));
    if (webSearch) {
      const result = (await response.json()) as { choices?: { message?: { content?: string } }[] };
      text = result.choices?.[0]?.message?.content || "";
      if (text) yield { type: "delta", text };
    } else {
      for await (const chunk of readGroqStream(response)) {
        text += chunk;
        yield { type: "delta", text: chunk };
      }
    }
    if (!text.trim()) {
      yield { type: "error", error: "Groq returned an empty response. Please try again." };
      return;
    }
    yield { type: "done", text, sources: [], model };
  } catch (err) {
    yield { type: "error", error: formatGroqError(err) };
  }
}

export async function generateGroqReply(params: {
  history: Pick<ChatEntry, "role" | "content">[];
  message: string;
  context?: string;
  scope?: "all" | "project" | "general";
  workspaceIncluded?: boolean;
  webSearch?: boolean;
}): Promise<{ ok: true; reply: string; model: string; sources: ChatSource[] } | { ok: false; error: string }> {
  if (!isGroqEnabled()) return { ok: false, error: "GROQ_API_KEY is not configured on the server." };
  const model = getGroqModel();
  const scope = params.scope || "project";
  const webSearch = params.webSearch ?? true;
  const messages = buildMessages({
    history: params.history,
    message: params.message,
    context: params.context || "",
    scope,
    workspaceIncluded: Boolean(params.workspaceIncluded && params.context?.trim()),
    webSearch,
  });
  try {
    const response = await groqRequest(requestBody(messages, model, false, webSearch));
    const result = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const reply = result.choices?.[0]?.message?.content?.trim() || "";
    if (!reply) return { ok: false, error: "Groq returned an empty response." };
    return { ok: true, reply, model, sources: [] };
  } catch (err) {
    return { ok: false, error: formatGroqError(err) };
  }
}
