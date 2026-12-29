import { NextRequest, NextResponse } from "next/server";
import { buildDraft, docxDraft, latexDraft, markdownDraft, zipBundle } from "@/lib/atlas/analysis";
import { analyzeGithubRepo, analyzeGithubSnapshot, analyzeZipUpload, chatWithGroq, geminiConfig, groqConfig } from "@/lib/atlas/external";
import type { GithubRepoSnapshot } from "@/lib/atlas/github-shared";
import { checkRateLimit, clientRateLimitKey } from "@/lib/atlas/rate-limit";
import {
  buildChatContext,
  capabilitiesPayload,
  collectEvidence,
  createPaperFromImport,
  createPaperFromUpload,
  getDraftAndBib,
  getPapersForProject,
  localChatReply,
  MAX_ZIP_BYTES,
  parseCsvRows,
  runLiteratureCheck,
  runProjectAnalysis,
  seedDemoProject,
} from "@/lib/atlas/service";
import {
  ATLAS_VERSION,
  getState,
  isAuthorized,
  newId,
  newShareId,
  persistState,
  projectView,
  submitJob,
  utcNow,
} from "@/lib/atlas/store";
import type { ExperimentRecord, LatexTemplate, MeasuredResult, ProjectRecord, ReviewRecord } from "@/lib/atlas/types";

const ALLOWED_TEMPLATES = new Set<LatexTemplate>(["article", "neurips", "acl", "ieee"]);

function parseLatexTemplate(raw?: string | null): LatexTemplate | undefined {
  const val = (raw || "").trim().toLowerCase();
  return ALLOWED_TEMPLATES.has(val as LatexTemplate) ? (val as LatexTemplate) : undefined;
}

function parseBoolParam(val: unknown): boolean {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") return val === "true" || val === "1" || val === "on" || val === "yes";
  return false;
}

function jsonError(status: number, detail: string) {
  return NextResponse.json({ detail }, { status });
}

function isPublicPath(parts: string[]): boolean {
  if (parts.length === 1 && (parts[0] === "health" || parts[0] === "capabilities")) return true;
  if (parts[0] === "shares") return true;
  return false;
}

function getProjectOrNull(id: string): ProjectRecord | null {
  return getState().projects[id] || null;
}

function recordResults(project: ProjectRecord, rows: Record<string, unknown>[], source: string): MeasuredResult[] {
  const created: MeasuredResult[] = [];
  for (let i = 0; i < Math.min(rows.length, 200); i++) {
    const row = rows[i];
    if (!row || typeof row !== "object" || Object.keys(row).length === 0) continue;
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      fields[String(k).slice(0, 80)] = v === null || v === undefined ? "" : String(v).slice(0, 300);
    }
    created.push({
      id: newId("res"),
      source,
      row: i + 1,
      fields,
      created_at: utcNow(),
      evidence: {
        kind: "measured_result",
        locator: `${source}#row${i + 1}`,
        snippet: JSON.stringify(row).slice(0, 400),
        label: "measured_result",
      },
    });
  }
  project.measured_results.push(...created);
  project.updated_at = utcNow();
  const state = getState();
  project.paper_draft = buildDraft(project, getPapersForProject(project), state.reviews[project.id] || []);
  persistState();
  return created;
}

async function readJsonBody<T = Record<string, unknown>>(req: NextRequest): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug: parts = [] } = await context.params;
  if (!isPublicPath(parts) && !isAuthorized(req)) {
    return jsonError(401, "Invalid or missing API key");
  }
  const state = getState();
  const [a, b, c, d] = parts;

  if (a === "health" && parts.length === 1) {
    return NextResponse.json({
      status: "ok",
      service: "atlas-backend",
      version: ATLAS_VERSION,
      timestamp: utcNow(),
    });
  }
  if (a === "capabilities" && parts.length === 1) {
    return NextResponse.json(capabilitiesPayload());
  }
  if (a === "overview" && parts.length === 1) {
    return NextResponse.json({
      projects: Object.keys(state.projects).length,
      papers: Object.keys(state.papers).length,
      experiments: Object.keys(state.experiments).length,
      evidence_records: Object.keys(state.evidence).length,
      jobs: Object.keys(state.jobs).length,
      shares: Object.keys(state.shares).length,
      storage: capabilitiesPayload().storage,
      llm_enabled: capabilitiesPayload().llm.enabled,
      capability: "evidence-backed research-to-paper intelligence",
    });
  }
  if (a === "projects" && parts.length === 1) {
    const list = Object.values(state.projects).sort((x, y) =>
      y.created_at.localeCompare(x.created_at)
    );
    return NextResponse.json(list);
  }
  if (a === "jobs" && parts.length === 1) {
    const list = Object.values(state.jobs)
      .sort((x, y) => y.created_at.localeCompare(x.created_at))
      .slice(0, 50);
    return NextResponse.json(list);
  }
  if (a === "jobs" && b && parts.length === 2) {
    const job = state.jobs[b];
    if (!job) return jsonError(404, "Job not found");
    return NextResponse.json(job);
  }
  if (a === "experiments" && parts.length === 1) {
    const list = Object.values(state.experiments).sort((x, y) =>
      y.created_at.localeCompare(x.created_at)
    );
    return NextResponse.json(list);
  }
  if (a === "shares" && b && parts.length === 2) {
    const share = state.shares[b];
    if (!share) return jsonError(404, "Share link not found");
    const project = state.projects[share.project_id];
    if (!project) return jsonError(404, "Shared project no longer exists");
    const papers = getPapersForProject(project).map((p) => {
      const rest = { ...p };
      delete rest.text_excerpt;
      delete rest.sha256;
      return rest;
    });
    const projClean = { ...project };
    delete projClean.share_id;
    return NextResponse.json({
      read_only: true,
      share_id: b,
      shared_at: share.created_at,
      project: projClean,
      papers,
      reviews: state.reviews[project.id] || [],
    });
  }

  // /api/v1/projects/:id/...
  if (a === "projects" && b) {
    const project = getProjectOrNull(b);
    if (!project) return jsonError(404, "Project not found");

    if (parts.length === 2) return NextResponse.json(projectView(project));
    if (c === "papers" && parts.length === 3) {
      return NextResponse.json(getPapersForProject(project));
    }
    if (c === "analysis" && parts.length === 3) {
      if (!project.analysis) return jsonError(404, "Analysis not generated yet");
      return NextResponse.json(project.analysis);
    }
    if (c === "literature-check" && parts.length === 3) {
      if (!project.literature_check) return jsonError(404, "Literature check not run yet");
      return NextResponse.json(project.literature_check);
    }
    if (c === "evidence" && parts.length === 3) {
      const q = req.nextUrl.searchParams.get("q");
      const kind = req.nextUrl.searchParams.get("kind");
      const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") || 150) || 150, 400);
      return NextResponse.json({ items: collectEvidence(project, q, kind, limit) });
    }
    if (c === "reviews" && parts.length === 3) {
      return NextResponse.json(state.reviews[project.id] || []);
    }
    if (c === "results" && parts.length === 3) {
      return NextResponse.json(project.measured_results || []);
    }
    if (c === "chat" && parts.length === 3) {
      return NextResponse.json({
        project_id: project.id,
        messages: state.chats[project.id] || [],
        gemini: geminiConfig().enabled,
        groq: groqConfig().enabled,
      });
    }
    if (c === "paper" && d === "draft") {
      if (!project.paper_draft) return jsonError(404, "Draft not generated yet");
      return NextResponse.json(project.paper_draft);
    }
    if (c === "paper" && d && d.startsWith("export.")) {
      const fmt = d.slice("export.".length);
      const { draft, bib, entries } = getDraftAndBib(project);
      const template = parseLatexTemplate(req.nextUrl.searchParams.get("template"));
      if (fmt === "md") {
        return new NextResponse(markdownDraft(draft, entries), {
          headers: { "Content-Type": "text/markdown; charset=utf-8" },
        });
      }
      if (fmt === "tex") {
        return new NextResponse(latexDraft(draft, entries, template), {
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
      if (fmt === "bib") {
        return new NextResponse(bib || "% No references yet.\n", {
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
      if (fmt === "docx") {
        const data = docxDraft(draft);
        return new NextResponse(new Uint8Array(data), {
          headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "Content-Disposition": `attachment; filename="atlas-${project.id}.docx"`,
          },
        });
      }
      if (fmt === "zip") {
        const data = zipBundle(draft, bib, project.analysis, template);
        return new NextResponse(new Uint8Array(data), {
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="atlas-${project.id}.zip"`,
          },
        });
      }
    }
  }

  return jsonError(404, `Route not found: GET /api/v1/${parts.join("/")}`);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug: parts = [] } = await context.params;
  if (!isPublicPath(parts) && !isAuthorized(req)) {
    return jsonError(401, "Invalid or missing API key");
  }
  const state = getState();
  const [a, b, c, d] = parts;

  try {
    // POST /api/v1/projects/seed-demo
    if (a === "projects" && b === "seed-demo" && parts.length === 2) {
      return NextResponse.json(seedDemoProject());
    }

    // POST /api/v1/projects
    if (a === "projects" && parts.length === 1) {
      const body = await readJsonBody<{
        name?: string;
        domain?: string;
        target_venue?: string | null;
        research_question?: string | null;
      }>(req);
      const name = (body.name || "").trim();
      if (!name) return jsonError(400, "Project name is required");
      const now = utcNow();
      const project: ProjectRecord = {
        id: newId("prj"),
        name: name.slice(0, 120),
        domain: body.domain || "AI/ML",
        target_venue: body.target_venue || null,
        research_question: body.research_question || null,
        created_at: now,
        updated_at: now,
        paper_ids: [],
        repo_analysis: null,
        analysis: null,
        paper_draft: null,
        literature_check: null,
        measured_results: [],
        reviews: [],
        share_id: null,
      };
      state.projects[project.id] = project;
      persistState();
      return NextResponse.json(project);
    }

    // POST /api/v1/experiments/run-demo
    if (a === "experiments" && b === "run-demo" && parts.length === 2) {
      const body = await readJsonBody<{ benchmark?: string; seeds?: number[]; execute_real?: boolean }>(req);
      const id = newId("exp");
      const record: ExperimentRecord = {
        id,
        benchmark: body.benchmark || "Cora",
        seeds: Array.isArray(body.seeds) ? body.seeds : [41, 42, 43],
        execute_real: Boolean(body.execute_real),
        status: "blocked",
        created_at: utcNow(),
        metrics: {
          execution_mode: "not_executed",
          benchmark: body.benchmark || "Cora",
          finding:
            "Real PyTorch GNN training requires the Python backend with PyTorch installed (not available in the Node.js runtime). No simulated results are fabricated. Upload measured CSV/JSON experiment results in the Literature & Results tab.",
        },
        logs: [
          {
            at: utcNow(),
            level: "INFO",
            message: "Skipped live PyTorch execution in Node.js runtime; no simulated metrics fabricated.",
          },
        ],
      };
      state.experiments[id] = record;
      persistState();
      return NextResponse.json(record);
    }

    // POST /api/v1/agent/invoke
    if (a === "agent" && b === "invoke" && parts.length === 2) {
      const rl = checkRateLimit(clientRateLimitKey(req, "agent-invoke"), 30, 60_000);
      if (!rl.allowed) {
        return NextResponse.json(
          { detail: `Rate limit exceeded. Try again in ${rl.retryAfterSec}s.` },
          { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
        );
      }
      const body = await readJsonBody<{ task?: string; project_id?: string | null; query?: string | null; use_llm?: boolean }>(req);
      const task = (body.task || "").trim().toLowerCase();
      if (!task) return jsonError(400, "task is required");
      if (task === "status") {
        return NextResponse.json({ agent: "ATLAS", task, status: "completed", result: capabilitiesPayload() });
      }
      if (!body.project_id) return jsonError(400, "project_id is required for this task");
      const project = getProjectOrNull(body.project_id);
      if (!project) return jsonError(404, "Project not found");

      let result: unknown = null;
      let evidence = [] as ReturnType<typeof collectEvidence>;
      if (task === "analyze") {
        result = await runProjectAnalysis(project.id, { useLlm: parseBoolParam(body.use_llm) });
        evidence = collectEvidence(project);
      } else if (task === "literature-check") {
        result = await runLiteratureCheck(project.id, body.query);
      } else if (task === "evidence") {
        evidence = collectEvidence(project, body.query);
        result = { count: evidence.length, items: evidence.slice(0, 40) };
      } else if (task === "draft") {
        if (!project.analysis) await runProjectAnalysis(project.id);
        const { draft, entries } = getDraftAndBib(project);
        result = { draft, markdown: markdownDraft(draft, entries) };
      } else if (task === "summarize") {
        const analysis = project.analysis;
        result = analysis?.executive_summary || {
          project: project.name,
          overview: "No analysis run yet.",
          readiness: analysis?.readiness || null,
          top_gaps: (analysis?.gaps || []).slice(0, 5),
          novelty_candidates: (analysis?.novelty_candidates || []).slice(0, 5),
          roadmap: (analysis?.roadmap || []).slice(0, 5),
        };
        evidence = collectEvidence(project, null, null, 30);
      } else if (task === "chat") {
        const msg = (body.query || "").trim();
        if (!msg) return jsonError(400, "query is required for chat task");
        if (!project.analysis) return jsonError(400, "Run analysis before chatting so answers are evidence-grounded.");
        const reply = await handleProjectChat(project, msg, true);
        result = reply;
      } else {
        return jsonError(
          400,
          `Unknown task: ${body.task}. Supported: status, analyze, literature-check, evidence, draft, summarize, chat`
        );
      }
      return NextResponse.json({
        agent: "ATLAS Research-to-Paper Agent",
        task,
        status: "completed",
        result,
        evidence,
      });
    }

    // /api/v1/projects/:id/...
    if (a === "projects" && b) {
      const project = getProjectOrNull(b);
      if (!project) return jsonError(404, "Project not found");

      if (c === "papers" && d === "import") {
        const body = await readJsonBody<{
          title?: string | null;
          url?: string | null;
          doi?: string | null;
          text?: string;
          notes?: string | null;
          use_llm?: boolean;
        }>(req);
        return NextResponse.json(await createPaperFromImport(project, body));
      }

      if (c === "papers" && d === "upload") {
        const fd = await req.formData();
        const file = fd.get("file");
        if (!(file instanceof File)) return jsonError(400, "File is required");
        const title = (fd.get("title") as string | null) || req.nextUrl.searchParams.get("title");
        const useLlm = parseBoolParam(fd.get("use_llm") ?? req.nextUrl.searchParams.get("use_llm"));
        const useOcr = parseBoolParam(fd.get("use_ocr") ?? req.nextUrl.searchParams.get("use_ocr"));
        const buf = Buffer.from(await file.arrayBuffer());
        return NextResponse.json(
          await createPaperFromUpload(project, file.name || "paper", buf, title, { useLlm, useOcr })
        );
      }

      if (c === "papers" && d === "upload-many") {
        const fd = await req.formData();
        const files = fd.getAll("files").filter((f): f is File => f instanceof File);
        if (files.length === 0) return jsonError(400, "Select at least one file");
        const useLlm = parseBoolParam(fd.get("use_llm") ?? req.nextUrl.searchParams.get("use_llm"));
        const useOcr = parseBoolParam(fd.get("use_ocr") ?? req.nextUrl.searchParams.get("use_ocr"));
        const created = [];
        for (const f of files) {
          const buf = Buffer.from(await f.arrayBuffer());
          created.push(await createPaperFromUpload(project, f.name || "paper", buf, null, { useLlm, useOcr }));
        }
        return NextResponse.json({ uploaded: created.length, papers: created });
      }

      if (c === "repo" && d === "connect") {
        const body = await readJsonBody<{ repo_url?: string; snapshot?: GithubRepoSnapshot }>(req);
        const url = (body.repo_url || "").trim();
        if (!url && !body.snapshot) return jsonError(400, "repo_url is required");
        const analysis = body.snapshot ? analyzeGithubSnapshot(body.snapshot) : await analyzeGithubRepo(url);
        project.repo_analysis = analysis;
        project.updated_at = utcNow();
        project.analysis = null;
        project.paper_draft = null;
        persistState();
        return NextResponse.json(analysis);
      }

      if (c === "repo" && d === "upload-zip") {
        const fd = await req.formData();
        const file = fd.get("file");
        if (!(file instanceof File)) return jsonError(400, "ZIP file is required");
        const buf = Buffer.from(await file.arrayBuffer());
        if (buf.length === 0) return jsonError(400, "Empty ZIP file");
        if (buf.length > MAX_ZIP_BYTES) return jsonError(413, "ZIP too large (max 60 MB)");
        const analysis = analyzeZipUpload(buf, file.name || "project.zip");
        project.repo_analysis = analysis;
        project.updated_at = utcNow();
        project.analysis = null;
        project.paper_draft = null;
        persistState();
        return NextResponse.json(analysis);
      }

      if (c === "analyze" && parts.length === 3) {
        const body = await readJsonBody<{ use_llm?: boolean }>(req);
        const useLlm = parseBoolParam(body.use_llm ?? req.nextUrl.searchParams.get("use_llm"));
        return NextResponse.json(await runProjectAnalysis(project.id, { useLlm }));
      }

      if (c === "analyze" && d === "async") {
        const body = await readJsonBody<{ use_llm?: boolean }>(req);
        const useLlm = parseBoolParam(body.use_llm ?? req.nextUrl.searchParams.get("use_llm"));
        return NextResponse.json(submitJob("analyze", () => runProjectAnalysis(project.id, { useLlm })));
      }

      if (c === "literature-check" && parts.length === 3) {
        const body = await readJsonBody<{ query?: string | null; max_results?: number; async_mode?: boolean }>(req);
        const maxResults = Math.max(1, Math.min(Number(body.max_results || 8), 20));
        if (body.async_mode) {
          return NextResponse.json(
            submitJob("literature-check", () => runLiteratureCheck(project.id, body.query, maxResults))
          );
        }
        return NextResponse.json(await runLiteratureCheck(project.id, body.query, maxResults));
      }

      if (c === "reviews" && parts.length === 3) {
        const body = await readJsonBody<{ item_type?: string; item_key?: string; decision?: string; note?: string | null }>(req);
        if (!body.item_type || !body.item_key || !body.decision) {
          return jsonError(400, "item_type, item_key, and decision are required");
        }
        const record: ReviewRecord = {
          id: newId("rev"),
          item_type: body.item_type,
          item_key: body.item_key.slice(0, 240),
          decision: body.decision,
          note: body.note || null,
          created_at: utcNow(),
        };
        if (!state.reviews[project.id]) state.reviews[project.id] = [];
        state.reviews[project.id].push(record);
        project.paper_draft = buildDraft(project, getPapersForProject(project), state.reviews[project.id]);
        project.updated_at = utcNow();
        persistState();
        return NextResponse.json(record);
      }

      if (c === "results" && d === "upload") {
        const fd = await req.formData();
        const file = fd.get("file");
        if (!(file instanceof File)) return jsonError(400, "CSV or JSON file is required");
        const buf = Buffer.from(await file.arrayBuffer());
        if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
          return jsonError(400, "Results file must be non-empty and under 5 MB");
        }
        const filename = file.name || "results";
        const lower = filename.toLowerCase();
        let rows: Record<string, unknown>[] = [];
        if (lower.endsWith(".json")) {
          const parsed = JSON.parse(buf.toString("utf8"));
          if (Array.isArray(parsed)) rows = parsed.filter((x) => x && typeof x === "object");
          else if (parsed && typeof parsed === "object") {
            rows = Array.isArray((parsed as { results?: unknown }).results)
              ? ((parsed as { results: Record<string, unknown>[] }).results)
              : [parsed as Record<string, unknown>];
          }
        } else if (lower.endsWith(".csv")) {
          rows = parseCsvRows(buf.toString("utf8"));
        } else {
          return jsonError(400, "Upload .csv or .json results file");
        }
        return NextResponse.json({ uploaded: rows.length, results: recordResults(project, rows, filename) });
      }

      if (c === "results" && parts.length === 3) {
        const body = await readJsonBody<{ source?: string; results?: Record<string, unknown>[] }>(req);
        const rows = Array.isArray(body.results) ? body.results : [];
        return NextResponse.json({
          uploaded: rows.length,
          results: recordResults(project, rows, body.source || "pasted results"),
        });
      }

      if (c === "paper" && d === "draft") {
        if (!project.analysis) {
          if (project.paper_ids.length > 0 || project.repo_analysis) {
            await runProjectAnalysis(project.id);
          } else {
            return jsonError(400, "Add papers/repo and run analysis first");
          }
        }
        project.paper_draft = buildDraft(project, getPapersForProject(project), state.reviews[project.id] || []);
        project.updated_at = utcNow();
        persistState();
        return NextResponse.json(project.paper_draft);
      }

      if (c === "share" && parts.length === 3) {
        const shareId = project.share_id || newShareId();
        project.share_id = shareId;
        state.shares[shareId] = { project_id: project.id, created_at: utcNow() };
        persistState();
        return NextResponse.json({
          share_id: shareId,
          url: `/share/${shareId}`,
          json_url: `/api/v1/shares/${shareId}`,
        });
      }

      if (c === "chat" && parts.length === 3) {
        const body = await readJsonBody<{ message?: string; use_context?: boolean }>(req);
        const message = (body.message || "").trim();
        if (!message) return jsonError(400, "message is required");
        if (!project.analysis) {
          return jsonError(400, "Run analysis before chatting so answers are evidence-grounded.");
        }
        return NextResponse.json(await handleProjectChat(project, message, body.use_context !== false));
      }
    }

    return jsonError(404, `Route not found: POST /api/v1/${parts.join("/")}`);
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : String(err));
  }
}

async function handleProjectChat(project: ProjectRecord, message: string, useContext: boolean) {
  const state = getState();
  const history = (state.chats[project.id] || []).slice(-12);
  const context = useContext ? buildChatContext(project) : "";
  const cfg = groqConfig();
  let reply: string;
  let provider: string;
  let sources: { url: string; title?: string }[] | undefined;

  if (cfg.enabled) {
    const res = await chatWithGroq(history, message, context);
    if (!res.ok || !res.reply) {
      throw new Error(res.ok ? "Groq returned an empty response." : res.error);
    }
    reply = res.reply;
    provider = `Groq (${res.model || cfg.model})`;
    sources = res.sources;
  } else {
    reply = localChatReply(project, message);
    provider = "local evidence fallback";
  }

  const now = utcNow();
  if (!state.chats[project.id]) state.chats[project.id] = [];
  state.chats[project.id].push(
    { role: "user", content: message, created_at: now },
    { role: "assistant", content: reply, provider, sources, created_at: now }
  );
  state.chats[project.id] = state.chats[project.id].slice(-30);
  persistState();
  return {
    project_id: project.id,
    reply,
    provider,
    sources,
    messages: state.chats[project.id],
  };
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug: parts = [] } = await context.params;
  if (!isPublicPath(parts) && !isAuthorized(req)) {
    return jsonError(401, "Invalid or missing API key");
  }
  const state = getState();
  const [a, b, c, d] = parts;

  if (a === "projects" && b) {
    const project = getProjectOrNull(b);
    if (!project) return jsonError(404, "Project not found");

    if (parts.length === 2) {
      const body = await readJsonBody<{
        name?: string;
        domain?: string;
        target_venue?: string | null;
        research_question?: string | null;
      }>(req);
      if (typeof body.name === "string") {
        const trimmed = body.name.trim();
        if (!trimmed) return jsonError(400, "Project name cannot be empty");
        project.name = trimmed.slice(0, 120);
      }
      if (typeof body.domain === "string" && body.domain.trim()) {
        project.domain = body.domain.trim().slice(0, 80);
      }
      if (body.target_venue !== undefined) {
        project.target_venue = body.target_venue ? String(body.target_venue).trim().slice(0, 120) : null;
      }
      if (body.research_question !== undefined) {
        project.research_question = body.research_question
          ? String(body.research_question).trim().slice(0, 2000)
          : null;
      }
      project.updated_at = utcNow();
      persistState();
      return NextResponse.json(projectView(project));
    }

    if (c === "paper" && d === "draft" && parts.length === 4) {
      const body = await readJsonBody<{
        custom_markdown?: string | null;
        latex_template?: string;
        abstract?: string;
        reset_custom?: boolean;
      }>(req);
      const papers = getPapersForProject(project);
      const existing = project.paper_draft || buildDraft(project, papers, state.reviews[project.id] || []);
      if (body.reset_custom) {
        existing.custom_markdown = null;
      } else if (body.custom_markdown !== undefined) {
        existing.custom_markdown = body.custom_markdown ? String(body.custom_markdown).slice(0, 100_000) : null;
      }
      const tpl = parseLatexTemplate(body.latex_template);
      if (tpl) existing.latex_template = tpl;
      if (typeof body.abstract === "string" && body.abstract.trim()) {
        existing.sections.abstract = body.abstract.trim().slice(0, 4000);
      }
      project.paper_draft = existing;
      project.updated_at = utcNow();
      persistState();
      return NextResponse.json(existing);
    }
  }

  return jsonError(404, `Route not found: PATCH /api/v1/${parts.join("/")}`);
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug: parts = [] } = await context.params;
  if (!isPublicPath(parts) && !isAuthorized(req)) {
    return jsonError(401, "Invalid or missing API key");
  }
  const state = getState();
  const [a, b, c, d] = parts;

  if (a === "jobs" && b && parts.length === 2) {
    if (!state.jobs[b]) return jsonError(404, "Job not found");
    delete state.jobs[b];
    persistState();
    return NextResponse.json({ deleted: true, job_id: b });
  }

  if (a === "projects" && b) {
    const project = getProjectOrNull(b);
    if (!project) return jsonError(404, "Project not found");

    if (parts.length === 2) {
      for (const pid of project.paper_ids || []) delete state.papers[pid];
      for (const [sid, s] of Object.entries(state.shares)) {
        if (s.project_id === b) delete state.shares[sid];
      }
      delete state.reviews[b];
      delete state.chats[b];
      delete state.projects[b];
      persistState();
      return NextResponse.json({ deleted: true, project_id: b });
    }
    if (c === "papers" && d) {
      if (!project.paper_ids.includes(d)) return jsonError(404, "Paper not found in project");
      project.paper_ids = project.paper_ids.filter((pid) => pid !== d);
      delete state.papers[d];
      project.analysis = null;
      project.paper_draft = null;
      project.updated_at = utcNow();
      persistState();
      return NextResponse.json({ deleted: true, paper_id: d });
    }
    if (c === "reviews" && d) {
      const list = state.reviews[project.id] || [];
      const next = list.filter((r) => r.id !== d);
      if (next.length === list.length) return jsonError(404, "Review not found");
      state.reviews[project.id] = next;
      persistState();
      return NextResponse.json({ deleted: true, review_id: d });
    }
    if (c === "results" && d) {
      const before = project.measured_results.length;
      project.measured_results = project.measured_results.filter((r) => r.id !== d);
      if (project.measured_results.length === before) return jsonError(404, "Result not found");
      project.paper_draft = buildDraft(project, getPapersForProject(project), state.reviews[project.id] || []);
      persistState();
      return NextResponse.json({ deleted: true, result_id: d });
    }
    if (c === "share" && parts.length === 3) {
      const shareId = project.share_id || null;
      project.share_id = null;
      if (shareId) delete state.shares[shareId];
      persistState();
      return NextResponse.json({ deleted: true, share_id: shareId });
    }
    if (c === "chat" && parts.length === 3) {
      state.chats[project.id] = [];
      persistState();
      return NextResponse.json({ project_id: project.id, messages: [] });
    }
  }

  return jsonError(404, `Route not found: DELETE /api/v1/${parts.join("/")}`);
}
