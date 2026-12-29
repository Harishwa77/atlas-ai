import type { ChatEntry, ChatSource } from "./types";

type InteractionStep = {
  type?: string;
  content?: ContentBlock[];
};

type InteractionResponse = {
  output_text?: string;
  steps?: InteractionStep[];
  [key: string]: unknown;
};

type InteractionEvent = {
  event_type?: string;
  delta?: { type?: string; text?: string; annotations?: CitationAnnotation[] };
  interaction?: InteractionResponse;
  step?: InteractionStep;
};

type InteractionRequest = Record<string, unknown> & { stream?: boolean };
type EmbeddingResult = { embeddings?: { values?: number[] }[] };

type GeminiClient = {
  interactions: {
    create(params: InteractionRequest & { stream: true }): Promise<AsyncIterable<InteractionEvent>>;
    create(params: InteractionRequest & { stream?: false | undefined }): Promise<InteractionResponse>;
  };
  models: {
    embedContent(params: { model: string; contents: string[] }): Promise<EmbeddingResult>;
  };
};

const DEPRECATED_MODELS = new Set([
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-pro",
  "gemini-2.0-flash",
  "gemini-2.0-pro",
  "gemini-2.0-flash-thinking",
]);

export type ThinkingLevel = "minimal" | "low" | "medium" | "high";
export type ChatScope = "all" | "project" | "general";

export function getGeminiApiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.ATLAS_GEMINI_API_KEY ||
    ""
  ).trim();
}

export function isGeminiEnabled(): boolean {
  return Boolean(getGeminiApiKey());
}

export function getKnowledgeModel(): string {
  const envModel = (process.env.GEMINI_MODEL || "").trim();
  if (envModel && !DEPRECATED_MODELS.has(envModel) && envModel.startsWith("gemini-")) {
    // Prefer gemini-helium for the Interactions API unless explicitly configured to a Gemini 3/4/Helium model
    if (
      envModel.startsWith("gemini-4") ||
      envModel.startsWith("gemini-3") ||
      envModel === "gemini-helium"
    ) {
      return envModel;
    }
  }
  return "gemini-helium";
}

function responseText(interaction: InteractionResponse): string {
  if (typeof interaction.output_text === "string") return interaction.output_text;
  return (interaction.steps || [])
    .filter((step) => step.type === "model_output")
    .flatMap((step) => step.content || [])
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text || "")
    .join("");
}

async function geminiRequest(path: string, body: Record<string, unknown>): Promise<Response> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured on the server.");
  const baseUrl = (process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey, "User-Agent": "aistudio-build" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
}

async function* readSse(response: Response): AsyncGenerator<InteractionEvent, void, void> {
  if (!response.body) throw new Error("Gemini returned an empty streaming response.");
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
          const event = JSON.parse(data) as InteractionEvent;
          if (event.event_type === "error") {
            const error = (event as InteractionEvent & { error?: { message?: string } }).error;
            throw new Error(error?.message || "Gemini streaming request failed.");
          }
          yield event;
        }
        boundary = pending.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function createInteraction(params: InteractionRequest): Promise<InteractionResponse | AsyncIterable<InteractionEvent>> {
  const response = await geminiRequest("/interactions", params);
  if (!response.ok) {
    const body = await response.text();
    const error = new Error(`Gemini HTTP ${response.status}: ${body.slice(0, 800)}`) as Error & { statusCode?: number; body?: string };
    error.statusCode = response.status;
    error.body = body.slice(0, 800);
    throw error;
  }
  if (params.stream) return readSse(response);
  const payload = (await response.json()) as { interaction?: InteractionResponse } & InteractionResponse;
  const interaction = payload.interaction || payload;
  return { ...interaction, output_text: responseText(interaction) };
}

export function createGeminiClient(): GeminiClient {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured on the server.");
  }
  return {
    interactions: {
      create: createInteraction as GeminiClient["interactions"]["create"],
    },
    models: {
      embedContent: async ({ model, contents }) => {
        const response = await geminiRequest(`/models/${encodeURIComponent(model)}:batchEmbedContents`, {
          requests: contents.map((text) => ({ model, content: { parts: [{ text }] } })),
        });
        if (!response.ok) throw new Error(`Gemini embeddings HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
        return (await response.json()) as EmbeddingResult;
      },
    },
  };
}

type CitationAnnotation = {
  type?: string;
  url?: string;
  title?: string;
};

type ContentBlock = {
  type?: string;
  text?: string;
  annotations?: CitationAnnotation[];
};

export function extractSourcesFromSteps(steps: unknown): ChatSource[] {
  if (!Array.isArray(steps)) return [];
  const seen = new Set<string>();
  const sources: ChatSource[] = [];
  for (const rawStep of steps as InteractionStep[]) {
    if (rawStep?.type !== "model_output") continue;
    for (const block of rawStep.content ?? []) {
      if (block?.type !== "text") continue;
      for (const ann of block.annotations ?? []) {
        if (ann?.type === "url_citation" && typeof ann.url === "string" && ann.url.startsWith("http")) {
          if (!seen.has(ann.url)) {
            seen.add(ann.url);
            sources.push({ url: ann.url, title: typeof ann.title === "string" ? ann.title : undefined });
          }
        }
      }
    }
  }
  return sources;
}

function sanitizeErrorText(text: string): string {
  const apiKey = getGeminiApiKey();
  let cleaned = text;
  if (apiKey) cleaned = cleaned.split(apiKey).join("[REDACTED]");
  return cleaned.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]");
}

export function formatGeminiError(err: unknown): string {
  let detail = err instanceof Error ? err.message : String(err);
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    const body = rec.body ?? rec.error ?? rec.cause;
    if (typeof body === "string" && body.trim()) {
      detail = `${detail} (${body.slice(0, 400)})`;
    } else if (body && typeof body === "object") {
      try {
        const serialized = JSON.stringify(body).slice(0, 400);
        if (serialized && serialized !== "{}") detail = `${detail} (${serialized})`;
      } catch {
        // ignore unserializable objects
      }
    }
    const statusCode = rec.statusCode ?? rec.status;
    if (statusCode && !detail.includes(String(statusCode))) {
      detail = `HTTP ${String(statusCode)}: ${detail}`;
    }
  }
  const message = sanitizeErrorText(detail);
  if (message.includes("API_KEY_INVALID") || message.includes("PERMISSION_DENIED") || message.includes("403")) {
    return "Gemini API authentication failed. Please check the API key in Settings > Secrets.";
  }
  if (message.includes("RESOURCE_EXHAUSTED") || message.includes("429")) {
    return "Gemini API rate limit or quota reached. Please wait a moment or check your billing quota in Settings > Secrets.";
  }
  if (message.includes("NOT_FOUND") || message.includes("404")) {
    return `Gemini model unavailable: ${message}`;
  }
  return message || "Gemini request failed.";
}

function buildInputPayload(
  history: Pick<ChatEntry, "role" | "content">[],
  userMessage: string,
  workspaceContext: string
): string {
  const sections: string[] = [];
  if (workspaceContext.trim()) {
    sections.push(`<ATLAS_KNOWLEDGE_CONTEXT>\n${workspaceContext.trim()}\n</ATLAS_KNOWLEDGE_CONTEXT>`);
  }
  const recent = history
    .slice(-14)
    .map((m) => ({
      role: m.role === "assistant" ? "Assistant" : "User",
      content: String(m.content || "").trim().slice(0, 4000),
    }))
    .filter((m) => m.content.length > 0);
  if (recent.length > 0) {
    sections.push(
      "<CONVERSATION_HISTORY>\n" +
        recent.map((m) => `${m.role}: ${m.content}`).join("\n\n") +
        "\n</CONVERSATION_HISTORY>"
    );
  }
  sections.push(`User: ${userMessage.trim().slice(0, 12000)}`);
  return sections.join("\n\n");
}

function buildSystemInstruction(scope: ChatScope, workspaceIncluded: boolean, webSearch: boolean): string {
  const parts: string[] = [
    "You are ATLAS Knowledge Assistant — a deeply knowledgeable, clear, and honest AI research and general-knowledge chatbot built inside the ATLAS Research-to-Paper Intelligence Platform.",
    "You have access to broad knowledge across science, AI/ML, mathematics, engineering, software development, literature, history, business, writing, and everyday topics" +
      (webSearch ? ", plus live Google Search grounding for current events, recent papers, documentation, and real-time facts." : "."),
  ];

  if (scope === "all" && workspaceIncluded) {
    parts.push(
      "You also have full access to the user's ATLAS workspace knowledge (all projects, uploaded papers, GitHub/ZIP code scans, alignment matrices, gaps, novelty candidates, roadmaps, literature checks, reviews, and measured results) inside <ATLAS_KNOWLEDGE_CONTEXT>."
    );
    parts.push(
      "When answering questions about the user's projects, papers, or repositories, cite exact locators (e.g., paper titles, 'p.2', 'file.py:12') from the context. When answering general, technical, or open-world questions, draw freely on all your knowledge and live search results."
    );
  } else if (scope === "project" && workspaceIncluded) {
    parts.push(
      "Focus primarily on the active project evidence inside <ATLAS_KNOWLEDGE_CONTEXT>. Cite exact locators (paper titles, page numbers, file paths) when referencing project claims, and explicitly note when evidence is missing instead of inventing project-specific results."
    );
  } else {
    parts.push(
      "Answer freely using your broad knowledge" +
        (webSearch ? " and live Google Search results when helpful." : ".")
    );
  }

  parts.push(
    "Honesty & clarity rules:\n" +
      "- Never fabricate experimental numbers, fake citations, fake DOIs, or nonexistent files from the user's workspace.\n" +
      "- Explicitly identify missing evidence whenever a paper claim, metric, baseline, or implementation detail is not supported by the workspace context.\n" +
      "- Distinguish clearly between (a) repository evidence (static code signals and file locators), (b) paper claims (reported text or metrics), (c) live web sources, and (d) general knowledge or reasoning.\n" +
      "- For questions asking which algorithms, models, or methods a repository uses, inspect the repository algorithm/model terms and source evidence first. List only terms supported by scanned file evidence, cite each with its file:line locator, and distinguish a keyword mention from verified execution or use. If no terms were detected, say the scan did not find enough evidence and name the scan coverage.\n" +
      "- Frame novelty candidates and publication readiness strictly as preliminary assessments that require human review and measured experiments.\n" +
      "- Format responses in clean, well-structured Markdown (headings, concise bullet points, numbered steps, tables, or fenced code blocks with language tags when helpful).\n" +
      "- Be thorough yet concise and directly actionable."
  );

  return parts.join("\n\n");
}

function buildCreateParams(params: {
  model: string;
  history: Pick<ChatEntry, "role" | "content">[];
  message: string;
  context: string;
  scope: ChatScope;
  workspaceIncluded: boolean;
  webSearch: boolean;
  thinkingLevel: ThinkingLevel;
}) {
  const req: {
    model: string;
    input: string;
    system_instruction: string;
    tools?: { type: "google_search" }[];
    generation_config?: { thinking_level: ThinkingLevel };
    store: false;
  } = {
    model: params.model,
    input: buildInputPayload(params.history, params.message, params.context),
    system_instruction: buildSystemInstruction(params.scope, params.workspaceIncluded, params.webSearch),
    store: false,
  };
  if (params.webSearch) {
    req.tools = [{ type: "google_search" }];
  }
  if (params.thinkingLevel) {
    req.generation_config = { thinking_level: params.thinkingLevel };
  }
  return req;
}

export async function generateKnowledgeReply(params: {
  history: Pick<ChatEntry, "role" | "content">[];
  message: string;
  context?: string;
  scope?: ChatScope;
  workspaceIncluded?: boolean;
  webSearch?: boolean;
  thinkingLevel?: ThinkingLevel;
}): Promise<{ ok: true; reply: string; model: string; sources: ChatSource[] } | { ok: false; error: string }> {
  if (!isGeminiEnabled()) {
    return { ok: false, error: "GEMINI_API_KEY is not configured on the server." };
  }
  const model = getKnowledgeModel();
  const scope = params.scope ?? "project";
  const webSearch = params.webSearch ?? true;
  const workspaceIncluded = Boolean(params.workspaceIncluded && params.context?.trim());
  const thinkingLevel: ThinkingLevel = params.thinkingLevel ?? "medium";

  try {
    const ai = createGeminiClient();
    const interaction = await ai.interactions.create(
      buildCreateParams({
        model,
        history: params.history,
        message: params.message,
        context: params.context || "",
        scope,
        workspaceIncluded,
        webSearch,
        thinkingLevel,
      })
    );
    const reply = (interaction.output_text || "").trim();
    if (!reply) {
      return { ok: false, error: "Gemini returned an empty response. Please try rephrasing your prompt." };
    }
    const sources = extractSourcesFromSteps(interaction.steps);
    return { ok: true, reply, model, sources };
  } catch (err) {
    return { ok: false, error: formatGeminiError(err) };
  }
}

export type StreamChatEvent =
  | { type: "delta"; text: string }
  | { type: "sources"; sources: ChatSource[] }
  | { type: "done"; text: string; sources: ChatSource[]; model: string }
  | { type: "error"; error: string };

export async function* streamKnowledgeChat(params: {
  history: Pick<ChatEntry, "role" | "content">[];
  message: string;
  context?: string;
  scope?: ChatScope;
  workspaceIncluded?: boolean;
  webSearch?: boolean;
  thinkingLevel?: ThinkingLevel;
}): AsyncGenerator<StreamChatEvent, void, void> {
  if (!isGeminiEnabled()) {
    yield { type: "error", error: "GEMINI_API_KEY is not configured on the server." };
    return;
  }
  const model = getKnowledgeModel();
  const scope = params.scope ?? "all";
  const webSearch = params.webSearch ?? true;
  const workspaceIncluded = Boolean(params.workspaceIncluded && params.context?.trim());
  const thinkingLevel: ThinkingLevel = params.thinkingLevel ?? "medium";

  try {
    const ai = createGeminiClient();
    const stream = await ai.interactions.create({
      ...buildCreateParams({
        model,
        history: params.history,
        message: params.message,
        context: params.context || "",
        scope,
        workspaceIncluded,
        webSearch,
        thinkingLevel,
      }),
      stream: true,
    });

    let fullText = "";
    const collectedSources = new Map<string, ChatSource>();

    for await (const rawEvent of stream) {
      const event = rawEvent as {
        event_type?: string;
        delta?: { type?: string; text?: string; annotations?: CitationAnnotation[] };
        interaction?: { steps?: unknown; output_text?: string };
        step?: InteractionStep;
      };

      if (event.event_type === "step.delta" && event.delta) {
        if (event.delta.type === "text" && event.delta.text) {
          fullText += event.delta.text;
          yield { type: "delta", text: event.delta.text };
        }
        if (Array.isArray(event.delta.annotations)) {
          for (const ann of event.delta.annotations) {
            if (ann?.type === "url_citation" && typeof ann.url === "string" && ann.url.startsWith("http")) {
              collectedSources.set(ann.url, {
                url: ann.url,
                title: typeof ann.title === "string" ? ann.title : undefined,
              });
            }
          }
        }
      } else if (event.event_type === "step.stop" && event.step) {
        for (const s of extractSourcesFromSteps([event.step])) {
          collectedSources.set(s.url, s);
        }
      } else if (event.event_type === "interaction.completed" && event.interaction) {
        for (const s of extractSourcesFromSteps(event.interaction.steps)) {
          collectedSources.set(s.url, s);
        }
        if (!fullText && event.interaction.output_text) {
          fullText = event.interaction.output_text;
          yield { type: "delta", text: fullText };
        }
      }
    }

    const sources = Array.from(collectedSources.values());
    if (!fullText.trim()) {
      yield { type: "error", error: "Gemini returned an empty response. Please try again." };
      return;
    }
    if (sources.length > 0) {
      yield { type: "sources", sources };
    }
    yield { type: "done", text: fullText, sources, model };
  } catch (err) {
    yield { type: "error", error: formatGeminiError(err) };
  }
}

export type GeminiPaperExtraction = {
  title?: string;
  problem?: string;
  methods?: string[];
  datasets?: string[];
  metrics?: string[];
  baselines?: string[];
  reported_results?: { metric: string; value: string }[];
  limitations?: string[];
  claims?: string[];
  evidence?: { snippet: string; label: string }[];
};

const PAPER_EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    problem: { type: "string" },
    methods: { type: "array", items: { type: "string" } },
    datasets: { type: "array", items: { type: "string" } },
    metrics: { type: "array", items: { type: "string" } },
    baselines: { type: "array", items: { type: "string" } },
    reported_results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          metric: { type: "string" },
          value: { type: "string" },
        },
        required: ["metric", "value"],
      },
    },
    limitations: { type: "array", items: { type: "string" } },
    claims: { type: "array", items: { type: "string" } },
    evidence: {
      type: "array",
      items: {
        type: "object",
        properties: {
          snippet: { type: "string" },
          label: { type: "string" },
        },
        required: ["snippet", "label"],
      },
    },
  },
  required: ["methods", "datasets", "metrics", "baselines", "reported_results", "limitations", "claims", "evidence"],
};

function safeParseJsonObject<T>(raw: string): T | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function extractPaperWithGemini(
  text: string,
  title?: string | null
): Promise<GeminiPaperExtraction | null> {
  if (!isGeminiEnabled() || !text.trim()) return null;
  try {
    const ai = createGeminiClient();
    const interaction = await ai.interactions.create({
      model: getKnowledgeModel(),
      system_instruction:
        "You are a careful research-paper extraction assistant. Extract only facts explicitly supported by the provided text. " +
        "Every item in evidence.snippet must be a verbatim quote from the paper text. Never fabricate numbers, datasets, methods, or metrics.",
      input: `Title hint: ${title || "none"}\n\nPaper text:\n${text.slice(0, 24000)}`,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: PAPER_EXTRACTION_SCHEMA,
      },
      generation_config: { thinking_level: "low" },
      store: false,
    });
    return safeParseJsonObject<GeminiPaperExtraction>(interaction.output_text || "");
  } catch {
    return null;
  }
}

export async function extractPdfWithGemini(
  buffer: Buffer,
  filename: string
): Promise<{ text: string; suggested_title?: string } | null> {
  if (!isGeminiEnabled() || buffer.length === 0) return null;
  // Keep inline PDF payload reasonable (<= 14 MB raw)
  if (buffer.length > 14 * 1024 * 1024) return null;
  try {
    const ai = createGeminiClient();
    const interaction = await ai.interactions.create({
      model: getKnowledgeModel(),
      system_instruction:
        "Transcribe and structure all readable text from this PDF document accurately, preserving section headings, tables, metrics, and numerical results verbatim. " +
        "Separate pages with a line containing only '---PAGE---'. Do not invent text that is not visible in the document.",
      input: [
        {
          type: "document",
          data: buffer.toString("base64"),
          mime_type: "application/pdf",
        },
        {
          type: "text",
          text: `Extract all readable text from "${filename}" page by page.`,
        },
      ],
      generation_config: { thinking_level: "low" },
      store: false,
    });
    const text = (interaction.output_text || "").trim();
    if (!text) return null;
    const firstLine = text.split(/\r?\n/).find((l) => l.trim().length >= 8 && l.trim().length <= 160 && !l.includes("---PAGE---"));
    return { text, suggested_title: firstLine?.replace(/^#+\s*/, "").trim() };
  } catch {
    return null;
  }
}

export type GeminiComparisonResult = {
  alignment?: {
    paper: string;
    category: string;
    item: string;
    status: string;
    confidence: number;
    rationale?: string;
    paper_quote?: string;
    code_ref?: string;
  }[];
  gaps?: {
    priority: string;
    title: string;
    why_it_matters: string;
    suggested_action: string;
  }[];
  novelty_candidates?: {
    title: string;
    type: string;
    confidence: number;
    status: string;
    description: string;
    validation_needed: string;
  }[];
  roadmap?: {
    priority: string;
    goal: string;
    action: string;
    success_criteria: string;
  }[];
};

const COMPARISON_SCHEMA = {
  type: "object",
  properties: {
    alignment: {
      type: "array",
      items: {
        type: "object",
        properties: {
          paper: { type: "string" },
          category: { type: "string" },
          item: { type: "string" },
          status: { type: "string" },
          confidence: { type: "number" },
          rationale: { type: "string" },
          paper_quote: { type: "string" },
          code_ref: { type: "string" },
        },
        required: ["paper", "category", "item", "status", "confidence"],
      },
    },
    gaps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          priority: { type: "string" },
          title: { type: "string" },
          why_it_matters: { type: "string" },
          suggested_action: { type: "string" },
        },
        required: ["priority", "title", "why_it_matters", "suggested_action"],
      },
    },
    novelty_candidates: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          type: { type: "string" },
          confidence: { type: "number" },
          status: { type: "string" },
          description: { type: "string" },
          validation_needed: { type: "string" },
        },
        required: ["title", "type", "confidence", "status", "description", "validation_needed"],
      },
    },
    roadmap: {
      type: "array",
      items: {
        type: "object",
        properties: {
          priority: { type: "string" },
          goal: { type: "string" },
          action: { type: "string" },
          success_criteria: { type: "string" },
        },
        required: ["priority", "goal", "action", "success_criteria"],
      },
    },
  },
  required: ["alignment", "gaps", "novelty_candidates", "roadmap"],
};

export async function compareProjectWithGemini(
  paperSummaries: Record<string, unknown>[],
  repoFacts: Record<string, unknown> | null
): Promise<GeminiComparisonResult | null> {
  if (!isGeminiEnabled()) return null;
  try {
    const ai = createGeminiClient();
    const interaction = await ai.interactions.create({
      model: getKnowledgeModel(),
      system_instruction:
        "You are a rigorous research-vs-code comparison assistant. Status must be one of Implemented, Partial, Missing, Different, Unclear. " +
        "Every alignment row must cite a paper_quote or code_ref from the input JSON. Label novelty candidates as potentially_novel_in_provided_corpus. " +
        "Priority must be P0, P1, or P2. Never fabricate files, metrics, or experimental results.",
      input: JSON.stringify({ papers: paperSummaries, repo: repoFacts }).slice(0, 22000),
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: COMPARISON_SCHEMA,
      },
      generation_config: { thinking_level: "low" },
      store: false,
    });
    return safeParseJsonObject<GeminiComparisonResult>(interaction.output_text || "");
  } catch {
    return null;
  }
}

export async function rewriteDraftSection(params: {
  sectionName: string;
  content: string;
  instruction: string;
  projectContext?: string;
}): Promise<{ ok: true; rewritten: string; model: string } | { ok: false; error: string }> {
  if (!isGeminiEnabled()) {
    return { ok: false, error: "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets." };
  }
  const model = getKnowledgeModel();
  try {
    const ai = createGeminiClient();
    const contextBlock = params.projectContext?.trim()
      ? `<PROJECT_EVIDENCE>\n${params.projectContext.trim().slice(0, 14000)}\n</PROJECT_EVIDENCE>\n\n`
      : "";
    const interaction = await ai.interactions.create({
      model,
      system_instruction:
        "You are a careful academic writing editor helping revise a research paper draft section. " +
        "Rules:\n" +
        "- Return ONLY the revised Markdown content for the requested section (no meta preamble or code fences wrapping the whole response).\n" +
        "- Preserve factual accuracy strictly: NEVER invent experimental numbers, datasets, baselines, citations, or claims not present in the original text or <PROJECT_EVIDENCE>.\n" +
        "- Keep any TODO placeholders for unmeasured results intact unless actual values exist in the evidence.",
      input:
        `${contextBlock}Section: ${params.sectionName}\n\n` +
        `Revision instruction: ${params.instruction.trim().slice(0, 1000)}\n\n` +
        `Current section text:\n${params.content.trim().slice(0, 12000)}`,
      generation_config: { thinking_level: "low" },
      store: false,
    });
    const rewritten = (interaction.output_text || "").trim();
    if (!rewritten) {
      return { ok: false, error: "Gemini returned an empty rewrite." };
    }
    return { ok: true, rewritten, model };
  } catch (err) {
    return { ok: false, error: formatGeminiError(err) };
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  if (denom === 0) return 0;
  return dot / denom;
}

export async function computeSemanticEmbeddings(texts: string[]): Promise<number[][] | null> {
  if (!isGeminiEnabled() || texts.length === 0) return null;
  const cleaned = texts.map((t) => String(t || "").trim().slice(0, 2000) || "empty");
  const modelCandidates = Array.from(
    new Set([process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-2", "text-embedding-004"])
  );
  const ai = createGeminiClient();
  for (const model of modelCandidates) {
    try {
      const response = await ai.models.embedContent({
        model,
        contents: cleaned,
      });
      const embeddings = response.embeddings || [];
      if (embeddings.length === cleaned.length && embeddings.every((e) => Array.isArray(e.values) && e.values.length > 0)) {
        return embeddings.map((e) => e.values as number[]);
      }
    } catch {
      // Try next embedding model or fall back to lexical scoring
    }
  }
  return null;
}

