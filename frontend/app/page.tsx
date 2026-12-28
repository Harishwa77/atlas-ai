"use client";

import { useEffect, useMemo, useState } from "react";

const API = process.env.NEXT_PUBLIC_ATLAS_API ?? "http://127.0.0.1:8000";
let API_KEY = "";

type Evidence = { kind?: string; locator?: string; snippet?: string; label?: string };
type EvidenceItem = Evidence & { source_type?: string; source_id?: string; source_title?: string };
type AlignmentRow = { paper: string; category: string; item: string; status: string; confidence: number; paper_evidence?: Evidence; code_evidence?: Evidence; note?: string };
type Gap = { priority: string; title: string; why_it_matters: string; suggested_action: string; evidence?: Evidence[] };
type Novelty = { title: string; type: string; confidence: number; status: string; description: string; validation_needed: string; evidence?: Evidence[]; external_overlap?: number; closest_external_work?: string | null; external_literature_checked?: boolean };
type RoadmapItem = { id: string; priority: string; action: string; goal: string; success_criteria: string };
type AgentStep = { agent: string; status: string; message: string; evidence_count: number };
type Analysis = {
  alignment: AlignmentRow[];
  gaps: Gap[];
  novelty_candidates: Novelty[];
  roadmap: RoadmapItem[];
  readiness: { score: number; label: string; breakdown: { paper_alignment: number; repo_maturity: number; evidence_density: number }; note: string };
  limitations: string[];
  summary?: { implemented: number; partial: number; missing: number; unclear: number; evidence_count: number };
  agent_trace?: AgentStep[];
  analysis_engine?: string;
  generated_at?: string;
  project_review?: { pros: string[]; cons: string[]; possible_innovations: string[]; publication_guidance: string[]; evidence_note?: string } | null;
};
type Paper = {
  id: string; title: string; url?: string | null; doi?: string | null; analysis_note?: string;
  pdf?: { total_pages?: number; extracted_pages?: number; char_count?: number; engine?: string; ocr_used?: boolean; scanned_or_image_only?: boolean; identifiers?: { arxiv_id?: string | null; doi?: string | null } } | null;
  summary?: { methods?: string[]; datasets?: string[]; metrics?: string[]; baselines?: string[]; reported_claims?: string[]; reported_results?: { metric: string; value: string }[]; sections?: { section: string; page: number }[] };
};
type RepoAnalysis = { repo_url: string; commit_hash?: string | null; file_count: number; languages: string[]; signals: Record<string, boolean>; detected: Record<string, string[]>; research_summary?: string; analysis_note?: string };
type Draft = { title: string; sections: { abstract: string; contributions_candidate: string[]; experiments_and_results: { status: string; required: string[]; note: string } }; next_actions: string[] };
type Review = { id: string; item_type: string; item_key: string; decision: string; note?: string; created_at: string };
type MeasuredResult = { id: string; source: string; row: number; fields: Record<string, string>; created_at: string };
type ChatMessage = { role: "user" | "assistant"; content: string; provider?: string; created_at?: string };
type LiteratureWork = { title: string; authors?: string[]; year?: number | null; venue?: string | null; doi?: string | null; url?: string | null; open_access_url?: string | null; open_access?: boolean; source?: string; overlap?: number; matching_terms?: string[] };
type NewsItem = { title: string; url: string; published_at?: string | null; source?: string; domain?: string; language?: string };
type LiteratureCheck = { query: string; works: LiteratureWork[]; news?: NewsItem[]; ranked_works?: LiteratureWork[]; ranked_news?: NewsItem[]; sources_queried?: string[]; news_sources_queried?: string[]; errors?: string[]; checked_at?: string };
type Capabilities = { version: string; storage: string; auth_required: boolean; llm: { enabled: boolean; model: string }; ocr: { available: boolean }; exports: string[]; features: string[] };
type Project = {
  id: string; name: string; domain: string; target_venue?: string | null; research_question?: string | null; created_at: string;
  papers: Paper[]; repo_analysis?: RepoAnalysis | null; analysis?: Analysis | null; paper_draft?: Draft | null;
  literature_check?: LiteratureCheck | null; measured_results?: MeasuredResult[]; reviews?: Review[]; share_url?: string | null;
};

function authHeaders(extra?: HeadersInit): HeadersInit {
  const h = new Headers(extra || {});
  if (API_KEY) h.set("x-api-key", API_KEY);
  return h;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const res = await fetch(`${API}${path}`, { ...init, headers: authHeaders(init?.headers) });
  if (!res.ok) {
    const body = await res.text();
    let detail = body;
    try { detail = JSON.parse(body).detail || body; } catch { /* keep the original response text */ }
    throw new Error(`${method} ${path} failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
  const ct = res.headers.get("content-type") || "";
  return (ct.includes("application/json") ? await res.json() : await res.text()) as T;
}

function badge(status: string) {
  const s = status.toLowerCase();
  if (s.includes("implement")) return "border-emerald-400/30 bg-emerald-400/10 text-emerald-300";
  if (s.includes("partial")) return "border-amber-400/30 bg-amber-400/10 text-amber-200";
  if (s.includes("missing") || s.includes("overlap")) return "border-rose-400/30 bg-rose-400/10 text-rose-200";
  return "border-slate-400/20 bg-slate-400/10 text-slate-300";
}
function prioBadge(p: string) {
  if (p === "P0") return "bg-rose-400/15 text-rose-200 border border-rose-400/20";
  if (p === "P1") return "bg-amber-400/15 text-amber-200 border border-amber-400/20";
  return "bg-slate-400/10 text-slate-300 border border-slate-400/20";
}
const TABS = ["Workspace", "Evidence & Reviews", "Literature & Results", "Exports & Sharing", "Research Chat", "Agent API"] as const;
type Tab = (typeof TABS)[number];

export default function Home() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [project, setProject] = useState<Project | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [tab, setTab] = useState<Tab>("Workspace");
  const [status, setStatus] = useState("Ready");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [apiKey, setApiKey] = useState("");

  const [name, setName] = useState("My Research Project");
  const [domain, setDomain] = useState("AI/ML");
  const [venue, setVenue] = useState("");
  const [question, setQuestion] = useState("");
  const [paperTitle, setPaperTitle] = useState("");
  const [paperUrl, setPaperUrl] = useState("");
  const [paperText, setPaperText] = useState("");
  const [paperFile, setPaperFile] = useState<File | null>(null);
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [useOcr, setUseOcr] = useState(false);
  const [useLlm, setUseLlm] = useState(true);
  const [repoUrl, setRepoUrl] = useState("");
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [draftMd, setDraftMd] = useState("");
  const [bibTxt, setBibTxt] = useState("");
  const [demoResult, setDemoResult] = useState("");

  const [literatureQuery, setLiteratureQuery] = useState("");
  const [literatureAsync, setLiteratureAsync] = useState(false);
  const [evidenceQuery, setEvidenceQuery] = useState("");
  const [evidenceKind, setEvidenceKind] = useState("");
  const [evidenceItems, setEvidenceItems] = useState<EvidenceItem[]>([]);
  const [resultsFile, setResultsFile] = useState<File | null>(null);
  const [resultsJson, setResultsJson] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [agentTask, setAgentTask] = useState("summarize");
  const [agentOutput, setAgentOutput] = useState("");
  const [jobInfo, setJobInfo] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [geminiEnabled, setGeminiEnabled] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem("atlas_api_key") || "";
    setApiKey(saved); API_KEY = saved;
    api<Capabilities & { gemini?: { enabled: boolean } }>("/api/v1/capabilities").then((c) => { setCaps(c); setGeminiEnabled(Boolean(c.gemini?.enabled)); }).catch(() => {});
  }, []);

  async function loadProject(id: string) {
    const p = await api<Project>(`/api/v1/projects/${id}`);
    setProject(p);
    setShareUrl(p.share_url ? `${API}${p.share_url}` : "");
    const chat = await api<{ messages: ChatMessage[]; gemini: boolean }>(`/api/v1/projects/${id}/chat`);
    setChatMessages(chat.messages || []);
    setGeminiEnabled(chat.gemini);
  }
  async function refreshProjects(select?: string) {
    const list = await api<Project[]>("/api/v1/projects");
    setProjects(list);
    const id = select || selectedId || list[0]?.id || "";
    if (id) { setSelectedId(id); await loadProject(id); } else setProject(null);
  }
  useEffect(() => { refreshProjects().catch((e) => setError(String(e.message || e))); }, []);
  useEffect(() => { if (selectedId) loadProject(selectedId).catch((e) => setError(String(e.message || e))); }, [selectedId]);

  const analysis = project?.analysis || null;
  const readiness = analysis?.readiness;
  const summary = analysis?.summary;
  const stats = useMemo(() => ([
    ["Papers", project?.papers?.length ?? 0],
    ["Repo files", project?.repo_analysis?.file_count ?? 0],
    ["Gaps", analysis?.gaps?.length ?? 0],
    ["Novelty candidates", analysis?.novelty_candidates?.length ?? 0],
  ]), [project, analysis]);

  async function run(action: () => Promise<void>, ok: string) {
    setBusy(true); setError(""); setStatus("Working...");
    try { await action(); setStatus(ok); } catch (e: any) { setError(e.message || String(e)); setStatus("Error"); } finally { setBusy(false); }
  }

  function downloadExport(fmt: string) {
    if (!selectedId) return;
    return run(async () => {
      const res = await fetch(`${API}/api/v1/projects/${selectedId}/paper/export.${fmt}`, { headers: authHeaders() });
      if (!res.ok) throw new Error((await res.text()) || `Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `atlas-${selectedId}.${fmt}`; a.click();
      URL.revokeObjectURL(url);
      setStatus(`Downloaded .${fmt}`);
    }, `Exported .${fmt}`);
  }

  const createProject = () => run(async () => {
    const p = await api<Project>("/api/v1/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, domain, target_venue: venue || null, research_question: question || null }) });
    await refreshProjects(p.id);
  }, "Project created");

  const createAndAnalyzeRepo = () => {
    const url = repoUrl.trim();
    if (!url) return;
    return run(async () => {
      const repoName = url.replace(/\/+$/, "").split("/").pop()?.replace(/\.git$/i, "") || "GitHub Research Project";
      const p = await api<Project>("/api/v1/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name === "My Research Project" ? repoName : name, domain, target_venue: venue || null, research_question: question || null }),
      });
      setSelectedId(p.id);
      await api(`/api/v1/projects/${p.id}/repo/connect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repo_url: url }) });
      await api(`/api/v1/projects/${p.id}/analyze`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ use_llm: useLlm }) });
      await refreshProjects(p.id);
      setTab("Workspace");
    }, "GitHub project analyzed");
  };

  const deleteProject = (p: Project) => { if (!window.confirm(`Delete project “${p.name}” and its saved project data and chat history? This cannot be undone.`)) return; return run(async () => {
    await api(`/api/v1/projects/${p.id}`, { method: "DELETE" });
    const remaining = await api<Project[]>("/api/v1/projects");
    setProjects(remaining);
    if (selectedId === p.id) {
      const nextId = remaining[0]?.id || "";
      setSelectedId(nextId);
      if (nextId) await loadProject(nextId);
      else { setProject(null); setChatMessages([]); setShareUrl(""); }
    }
  }, "Project deleted"); };

  const loadDemo = () => run(async () => { const p = await api<Project>("/api/v1/projects/seed-demo", { method: "POST" }); await refreshProjects(p.id); }, "Demo project loaded");

  const addPaper = () => { if (!selectedId) return; return run(async () => {
    if (paperFile) {
      const fd = new FormData(); fd.append("file", paperFile); if (paperTitle) fd.append("title", paperTitle);
      fd.append("use_ocr", String(useOcr)); fd.append("use_llm", String(useLlm));
      await api(`/api/v1/projects/${selectedId}/papers/upload${paperTitle ? `?title=${encodeURIComponent(paperTitle)}` : ""}`, { method: "POST", body: fd });
    } else {
      await api(`/api/v1/projects/${selectedId}/papers/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: paperTitle || null, url: paperUrl || null, text: paperText, use_llm: useLlm }) });
    }
    setPaperTitle(""); setPaperUrl(""); setPaperText(""); setPaperFile(null); await loadProject(selectedId);
  }, "Paper added"); };

  const uploadPdfs = () => {
    if (!selectedId || pdfFiles.length === 0) return;
    return run(async () => {
      const fd = new FormData();
      pdfFiles.forEach((f) => fd.append("files", f));
      fd.append("use_ocr", String(useOcr)); fd.append("use_llm", String(useLlm));
      const result = await api<{ uploaded: number }>(`/api/v1/projects/${selectedId}/papers/upload-many`, { method: "POST", body: fd });
      setPdfFiles([]);
      await loadProject(selectedId);
      setStatus(`Uploaded ${result.uploaded} PDF(s)`);
    }, "PDFs analyzed");
  };

  const connectRepo = () => { if (!selectedId || !repoUrl.trim()) return; return run(async () => {
    await api(`/api/v1/projects/${selectedId}/repo/connect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repo_url: repoUrl }) });
    await api(`/api/v1/projects/${selectedId}/analyze`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ use_llm: useLlm }) });
    await loadProject(selectedId);
  }, "Repo, papers, and current research analyzed"); };

  const uploadZip = () => { if (!selectedId || !zipFile) return; return run(async () => {
    const fd = new FormData(); fd.append("file", zipFile);
    await api(`/api/v1/projects/${selectedId}/repo/upload-zip`, { method: "POST", body: fd });
    await api(`/api/v1/projects/${selectedId}/analyze`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ use_llm: useLlm }) });
    setZipFile(null); await loadProject(selectedId);
  }, "ZIP, papers, and current research analyzed"); };

  const analyze = () => { if (!selectedId) return; return run(async () => { await api(`/api/v1/projects/${selectedId}/analyze`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ use_llm: useLlm }) }); await loadProject(selectedId); }, "Analysis complete"); };
  const analyzeAsync = () => { if (!selectedId) return; return run(async () => {
    const job = await api<{ id: string; status: string }>(`/api/v1/projects/${selectedId}/analyze/async`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ use_llm: useLlm }) });
    setJobInfo(`Job ${job.id}: ${job.status}. Poll /api/v1/jobs/${job.id}`);
  }, "Analysis queued"); };
  const makeDraft = () => { if (!selectedId) return; return run(async () => {
    await api(`/api/v1/projects/${selectedId}/paper/draft`, { method: "POST" });
    setDraftMd(await api<string>(`/api/v1/projects/${selectedId}/paper/export.md`));
    setBibTxt(await api<string>(`/api/v1/projects/${selectedId}/paper/export.bib`));
    await loadProject(selectedId);
  }, "Draft generated"); };
  const deletePaper = (paperId: string) => { if (!selectedId) return; return run(async () => { await api(`/api/v1/projects/${selectedId}/papers/${paperId}`, { method: "DELETE" }); await loadProject(selectedId); }, "Paper removed"); };
  const runDemo = () => run(async () => { const r = await api<any>(`/api/v1/experiments/run-demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ benchmark: "Cora", seeds: [41, 42, 43], execute_real: true }) }); setDemoResult(JSON.stringify(r.metrics ?? r, null, 2)); }, "Demo experiment finished");

  const inspectEvidence = () => { if (!selectedId) return; return run(async () => {
    const qs = new URLSearchParams();
    if (evidenceQuery.trim()) qs.set("q", evidenceQuery.trim());
    if (evidenceKind.trim()) qs.set("kind", evidenceKind.trim());
    const res = await api<{ items: EvidenceItem[] }>(`/api/v1/projects/${selectedId}/evidence?${qs}`);
    setEvidenceItems(res.items);
  }, "Evidence loaded"); };

  const addReview = (item_type: string, item_key: string, decision: string) => { if (!selectedId) return; return run(async () => {
    await api(`/api/v1/projects/${selectedId}/reviews`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ item_type, item_key, decision }) });
    await loadProject(selectedId);
  }, `Review: ${decision}`); };
  const deleteReview = (reviewId: string) => { if (!selectedId) return; return run(async () => { await api(`/api/v1/projects/${selectedId}/reviews/${reviewId}`, { method: "DELETE" }); await loadProject(selectedId); }, "Review removed"); };

  const runLiteratureCheck = () => { if (!selectedId) return; return run(async () => {
    const res = await api<any>(`/api/v1/projects/${selectedId}/literature-check`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: literatureQuery.trim() || null, async_mode: literatureAsync }) });
    if (literatureAsync) setJobInfo(`Job ${res.id}: ${res.status}. Poll /api/v1/jobs/${res.id}`);
    else setStatus(`Literature check: ${(res.works || []).length} work(s)`);
    await loadProject(selectedId);
  }, "Literature check complete"); };

  const uploadResults = () => { if (!selectedId) return; return run(async () => {
    if (resultsFile) {
      const fd = new FormData(); fd.append("file", resultsFile);
      await api(`/api/v1/projects/${selectedId}/results/upload`, { method: "POST", body: fd });
      setResultsFile(null);
    } else if (resultsJson.trim()) {
      await api(`/api/v1/projects/${selectedId}/results`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: "pasted JSON", results: JSON.parse(resultsJson) }) });
      setResultsJson("");
    } else throw new Error("Choose a CSV/JSON file or paste a JSON array of result rows");
    await loadProject(selectedId);
  }, "Measured results added"); };
  const deleteResult = (resultId: string) => { if (!selectedId) return; return run(async () => { await api(`/api/v1/projects/${selectedId}/results/${resultId}`, { method: "DELETE" }); await loadProject(selectedId); }, "Result removed"); };

  const createShare = () => { if (!selectedId) return; return run(async () => {
    const res = await api<{ url: string }>(`/api/v1/projects/${selectedId}/share`, { method: "POST" });
    setShareUrl(`${API}${res.url}`);
  }, "Share link ready"); };
  const deleteShare = () => { if (!selectedId) return; return run(async () => { await api(`/api/v1/projects/${selectedId}/share`, { method: "DELETE" }); setShareUrl(""); await loadProject(selectedId); }, "Share link revoked"); };

  const invokeAgent = () => run(async () => {
    const res = await api<any>("/api/v1/agent/invoke", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: agentTask, project_id: selectedId || null, use_llm: useLlm }) });
    setAgentOutput(JSON.stringify(res, null, 2));
  }, `Agent task '${agentTask}' completed`);

  const sendChat = () => { if (!selectedId || !chatInput.trim()) return; return run(async () => {
    const result = await api<{ messages: ChatMessage[]; provider: string }>(`/api/v1/projects/${selectedId}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: chatInput.trim(), use_context: true }) });
    setChatMessages(result.messages || []);
    setChatInput("");
  }, "Chat reply ready"); };
  const clearChat = () => { if (!selectedId || !window.confirm("Delete the chat history for this project? This cannot be undone.")) return; return run(async () => {
    await api(`/api/v1/projects/${selectedId}/chat`, { method: "DELETE" });
    setChatMessages([]);
  }, "Chat cleared"); };

  const reviewButtons = (itemType: string, key: string) => (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {["accept", "needs_evidence", "defer", "reject"].map((d) => (
        <button key={d} onClick={() => addReview(itemType, key, d)} disabled={busy} className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300 hover:border-cyan-400/40 hover:text-cyan-200 disabled:opacity-50">{d}</button>
      ))}
    </div>
  );

  return (
    <main className="atlas-app min-h-screen bg-[#070b14] text-slate-100">
      <nav className="atlas-nav flex h-[72px] items-center justify-between gap-3 border-b border-white/8 px-5 lg:px-10">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-cyan-300 to-blue-500 text-sm font-black text-slate-950 shadow-lg shadow-cyan-950/40">A</div>
          <div>
            <div className="font-semibold tracking-[0.18em]">ATLAS</div>
            <div className="text-[9px] uppercase tracking-[0.2em] text-slate-400">Research intelligence workspace</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <input value={apiKey} onChange={e => { setApiKey(e.target.value); API_KEY = e.target.value; window.localStorage.setItem("atlas_api_key", e.target.value); }} placeholder="API key (optional)" className="hidden w-40 rounded-lg border border-white/10 bg-[#090e1a] px-2 py-1.5 text-xs outline-none focus:border-cyan-400/50 md:block" />
          <button onClick={loadDemo} disabled={busy} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 disabled:opacity-50">Load demo</button>
          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-300"><span className={`h-1.5 w-1.5 rounded-full ${status === "Error" ? "bg-rose-400" : status === "Working..." ? "animate-pulse bg-amber-300" : "bg-emerald-400"}`} />{status}</div>
        </div>
      </nav>

      <div className="mx-auto max-w-[1600px] px-4 py-7 sm:px-6 lg:px-9">
        <header className="atlas-hero mb-6 flex flex-col gap-5 rounded-2xl border border-white/[0.07] bg-gradient-to-br from-[#101a2d] via-[#0c1424] to-[#0b1120] p-6 shadow-2xl shadow-black/10 lg:flex-row lg:items-end lg:justify-between lg:p-8">
          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-300">Research review · v{caps?.version ?? "0.6.0"}</div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">From repository to research direction</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">Review what is implemented, compare it with research papers, identify evidence-backed gaps, and shape a credible path toward publication.</p>
            <div className="mt-5 grid max-w-3xl gap-2 sm:grid-cols-3">
              {["Connect a GitHub repository", "Compare papers and evidence", "Plan experiments and a paper"].map((step, index) => <div key={step} className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-black/10 px-3 py-2 text-[11px] text-slate-300"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-cyan-400/10 text-[10px] font-bold text-cyan-200">{index + 1}</span>{step}</div>)}
            </div>
            {caps && <div className="mt-3 flex flex-wrap gap-2 text-[10px]">
              <span className="rounded border border-cyan-400/20 bg-cyan-400/10 px-2 py-0.5 text-cyan-200">Storage: {caps.storage}</span>
              <span className={`rounded border px-2 py-0.5 ${caps.llm.enabled ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-200" : "border-white/10 bg-white/5 text-slate-400"}`}>LLM: {caps.llm.enabled ? caps.llm.model : "heuristic fallback"}</span>
              <span className={`rounded border px-2 py-0.5 ${caps.ocr.available ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-200" : "border-white/10 bg-white/5 text-slate-400"}`}>OCR: {caps.ocr.available ? "available" : "not installed"}</span>
              <span className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-slate-400">Exports: {caps.exports.join(", ")}</span>
            </div>}
          </div>
          <button onClick={runDemo} disabled={busy} className="shrink-0 rounded-lg border border-cyan-300/20 bg-cyan-300/10 px-4 py-3 text-sm font-semibold text-cyan-100 transition hover:bg-cyan-300/15 disabled:opacity-50">Explore the Cora demo</button>
        </header>

        <div className="atlas-tabs mb-5 flex gap-1 overflow-x-auto rounded-xl border border-white/[0.07] bg-[#0b111e] p-1.5">
          {TABS.map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`shrink-0 rounded-lg px-3.5 py-2.5 text-xs font-semibold transition ${tab === t ? "bg-[#17243a] text-cyan-200 shadow-sm ring-1 ring-inset ring-cyan-300/15" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100"}`}>{t}</button>
          ))}
        </div>

        {error && <div className="mb-4 rounded-lg border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm text-rose-200 whitespace-pre-wrap">{error}</div>}
        {jobInfo && <div className="mb-4 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-4 py-2 text-xs text-cyan-200">{jobInfo}</div>}

        <div className="grid items-start gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
          <aside className="space-y-4">
            <div className="atlas-card rounded-xl border border-white/[0.07] bg-[#0b111e] p-5">
              <div className="mb-1 text-sm font-semibold">Start a research project</div>
              <p className="mb-4 text-xs leading-5 text-slate-500">Set your research context, then connect a public repository.</p>
              <div className="space-y-2">
                <input value={name} onChange={e=>setName(e.target.value)} placeholder="Project name" className="w-full rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                <input value={domain} onChange={e=>setDomain(e.target.value)} placeholder="Domain (AI/ML)" className="w-full rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                <input value={venue} onChange={e=>setVenue(e.target.value)} placeholder="Target venue (optional)" className="w-full rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                <textarea value={question} onChange={e=>setQuestion(e.target.value)} placeholder="Research question (optional)" className="h-20 w-full resize-none rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                <button onClick={createProject} disabled={busy} className="w-full rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-4 py-2.5 text-sm font-semibold text-cyan-300 disabled:opacity-50">Create workspace</button>
                <div className="border-t border-white/8 pt-3">
                  <label className="mb-2 block text-xs font-medium text-slate-300">Public GitHub repository</label>
                  <input value={repoUrl} onChange={e=>setRepoUrl(e.target.value)} placeholder="https://github.com/owner/repo" className="w-full rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                  <button onClick={createAndAnalyzeRepo} disabled={busy || !repoUrl.trim()} className="mt-2 w-full rounded-lg bg-cyan-300 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:opacity-50">Create and analyze repository</button>
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-500">Public repositories only. Add a paper after analysis for a direct implementation comparison.</p>
                </div>
              </div>
            </div>
            <div className="atlas-card rounded-xl border border-white/[0.07] bg-[#0b111e] p-5">
              <div className="mb-3 flex items-center justify-between"><div className="text-sm font-semibold">Your projects</div><span className="rounded-md bg-white/[0.05] px-2 py-1 text-[10px] text-slate-400">{projects.length}</span></div>
              <div className="space-y-2">
                {projects.length === 0 && <div className="text-xs text-slate-500">No projects yet. Click "Load demo" for an instant walkthrough.</div>}
                {projects.map(p => (
                  <div key={p.id} className={`flex items-stretch gap-2 rounded-lg border px-2 py-2 ${selectedId===p.id?"border-cyan-400/30 bg-cyan-400/10":"border-white/8 bg-white/[0.02] hover:bg-white/[0.04]"}`}>
                    <button onClick={()=>setSelectedId(p.id)} className="min-w-0 flex-1 rounded-md px-1 py-1 text-left">
                      <div className="truncate text-sm font-medium text-slate-100">{p.name}</div>
                      <div className="mt-1 text-[11px] text-slate-500">{p.domain} · {new Date(p.created_at).toLocaleString()}</div>
                    </button>
                    <button onClick={() => deleteProject(p)} disabled={busy} aria-label={`Delete project ${p.name}`} title="Delete project and its history" className="self-center rounded-md border border-rose-400/20 bg-rose-400/5 px-2.5 py-2 text-xs text-rose-200 hover:bg-rose-400/10 disabled:opacity-50">Delete</button>
                  </div>
                ))}
              </div>
            </div>
          </aside>

          <section className="space-y-5">
            {!project ? (
              <div className="rounded-xl border border-white/8 bg-white/[0.02] p-10 text-center text-slate-400">Create a project (or load the demo) to start.</div>
            ) : (
              <>
                <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                  <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                    <div>
                      <div className="text-xs uppercase tracking-[0.2em] text-slate-500">Selected project</div>
                      <h2 className="mt-1 text-2xl font-semibold">{project.name}</h2>
                      <div className="mt-1 text-xs text-slate-400">Domain: {project.domain} {project.target_venue ? `· Venue: ${project.target_venue}` : ""} {analysis?.analysis_engine ? `· Engine: ${analysis.analysis_engine}` : ""}</div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <label className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-xs text-slate-300"><input type="checkbox" checked={useLlm} onChange={e=>setUseLlm(e.target.checked)} /> LLM assist</label>
                      <button onClick={analyze} disabled={busy} className="rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-4 py-2.5 text-sm font-semibold text-cyan-300 disabled:opacity-50">Run analysis</button>
                      <button onClick={analyzeAsync} disabled={busy} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-xs font-semibold text-slate-200 disabled:opacity-50">Queue job</button>
                      <button onClick={makeDraft} disabled={busy} className="rounded-lg bg-cyan-400 px-4 py-2.5 text-sm font-semibold text-slate-950 disabled:opacity-50">Generate paper draft</button>
                    </div>
                  </div>
                  <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
                    {stats.map(([label, value]) => (
                      <div key={String(label)} className="rounded-lg border border-white/8 bg-[#090e1a] p-4">
                        <div className="text-xs text-slate-500">{label}</div>
                        <div className="mt-2 text-2xl font-semibold">{value}</div>
                      </div>
                    ))}
                  </div>
                  {readiness && (
                    <div className="mt-4 rounded-lg border border-white/8 bg-[#090e1a] p-4">
                      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                        <div>
                          <div className="text-sm font-semibold">Publication readiness: {readiness.label} ({readiness.score}/100)</div>
                          <div className="mt-1 text-xs text-slate-400">Alignment {readiness.breakdown.paper_alignment}% · Repo maturity {readiness.breakdown.repo_maturity}% · Evidence density {readiness.breakdown.evidence_density}%</div>
                        </div>
                        <div className="h-2 w-52 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-cyan-400" style={{width:`${readiness.score}%`}} /></div>
                      </div>
                      {summary && <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
                        <span className="rounded border border-emerald-400/20 bg-emerald-400/10 px-2 py-1 text-emerald-300">Implemented: {summary.implemented}</span>
                        <span className="rounded border border-amber-400/20 bg-amber-400/10 px-2 py-1 text-amber-200">Partial: {summary.partial}</span>
                        <span className="rounded border border-rose-400/20 bg-rose-400/10 px-2 py-1 text-rose-200">Missing: {summary.missing}</span>
                        <span className="rounded border border-slate-400/20 bg-slate-400/10 px-2 py-1 text-slate-300">Unclear: {summary.unclear}</span>
                        <span className="rounded border border-cyan-400/20 bg-cyan-400/10 px-2 py-1 text-cyan-200">Evidence items: {summary.evidence_count}</span>
                      </div>}
                      <div className="mt-2 text-[11px] text-slate-500">{readiness.note}</div>
                    </div>
                  )}
                </div>

                {tab === "Workspace" && (
                  <>
                    {analysis?.agent_trace && analysis.agent_trace.length > 0 && (
                      <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                        <div className="mb-3 text-sm font-semibold">Agent pipeline trace</div>
                        <div className="grid gap-2 lg:grid-cols-3">
                          {analysis.agent_trace.map((s, i) => (
                            <div key={i} className="rounded-lg border border-white/7 bg-[#090e1a] p-3">
                              <div className="flex items-center justify-between gap-2">
                                <div className="text-xs font-semibold text-slate-100">{s.agent}</div>
                                <span className={`rounded-full px-2 py-0.5 text-[10px] ${s.status==="done"?"bg-emerald-400/10 text-emerald-300":"bg-slate-400/10 text-slate-300"}`}>{s.status}</span>
                              </div>
                              <div className="mt-2 text-[11px] text-slate-400">{s.message}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {analysis?.project_review && (
                      <div className="rounded-xl border border-cyan-400/15 bg-gradient-to-br from-cyan-400/[0.07] to-white/[0.02] p-5">
                        <div className="mb-1 text-sm font-semibold">Repository research assessment</div>
                        <p className="mb-4 text-xs text-slate-400">A first-pass review from repository evidence and current related work. Contribution ideas are hypotheses to test, not novelty claims.</p>
                        {project.literature_check && <div className="mb-3 text-[11px] text-cyan-200/80">Checked {project.literature_check.works?.length ?? 0} related works and {project.literature_check.news?.length ?? 0} recent news items · open the Literature &amp; Results tab for links.</div>}
                        <div className="grid gap-4 xl:grid-cols-2">
                          {[
                            ["Pros · evidence found", analysis.project_review.pros, "text-emerald-200"],
                            ["Cons · risks to address", analysis.project_review.cons, "text-amber-200"],
                            ["Possible innovations", analysis.project_review.possible_innovations, "text-cyan-200"],
                            ["Publication guidance", analysis.project_review.publication_guidance, "text-slate-200"],
                          ].map(([title, items, color]) => (
                            <div key={title as string} className="rounded-lg border border-white/8 bg-[#090e1a]/80 p-4">
                              <div className={`mb-2 text-xs font-semibold ${color as string}`}>{title as string}</div>
                              <ul className="space-y-2 text-xs leading-relaxed text-slate-300">
                                {(items as string[]).map((item, index) => <li key={index} className="flex gap-2"><span className="text-slate-600">•</span><span>{item}</span></li>)}
                              </ul>
                            </div>
                          ))}
                        </div>
                        {analysis.project_review.evidence_note && <div className="mt-3 text-[11px] text-slate-500">{analysis.project_review.evidence_note}</div>}
                      </div>
                    )}

                    <div className="grid gap-5 lg:grid-cols-2">
                      <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                        <div className="mb-3 flex items-center justify-between gap-2">
                          <div className="text-sm font-semibold">1) Add research papers</div>
                          <span className="rounded-full border border-cyan-400/20 bg-cyan-400/10 px-2 py-0.5 text-[10px] text-cyan-300">Multi-PDF + arXiv + OCR</span>
                        </div>
                        <div className="mb-3 flex flex-wrap gap-3 text-[11px] text-slate-300">
                          <label className="flex items-center gap-1.5"><input type="checkbox" checked={useOcr} onChange={e=>setUseOcr(e.target.checked)} /> OCR scanned PDFs {caps?.ocr.available ? "" : "(not installed)"}</label>
                          <label className="flex items-center gap-1.5"><input type="checkbox" checked={useLlm} onChange={e=>setUseLlm(e.target.checked)} /> LLM extraction</label>
                        </div>
                        <div
                          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                          onDragLeave={() => setDragOver(false)}
                          onDrop={(e) => {
                            e.preventDefault(); setDragOver(false);
                            const picked = Array.from(e.dataTransfer.files || []).filter(f => f.name.toLowerCase().endsWith(".pdf"));
                            if (picked.length) setPdfFiles((prev) => [...prev, ...picked]);
                          }}
                          className={`rounded-xl border-2 border-dashed p-4 text-center transition ${dragOver ? "border-cyan-400/60 bg-cyan-400/10" : "border-white/10 bg-[#090e1a]"}`}
                        >
                          <div className="text-xs font-semibold text-slate-200">Drop research paper PDFs here</div>
                          <div className="mt-1 text-[11px] text-slate-500">Extracts text per page, detects sections/arXiv ID/DOI, adds page-level citations (max 25 MB/file)</div>
                          <label className="mt-3 inline-flex cursor-pointer rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-2 text-xs font-semibold text-cyan-300">
                            Choose PDF files
                            <input type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e) => setPdfFiles(Array.from(e.target.files || []))} />
                          </label>
                          {pdfFiles.length > 0 && (
                            <div className="mt-3 space-y-2 text-left">
                              {pdfFiles.map((f, i) => (
                                <div key={i} className="flex items-center justify-between gap-2 rounded border border-white/8 bg-white/[0.02] px-2 py-1 text-[11px] text-slate-300">
                                  <span className="truncate">{f.name} ({(f.size / 1024).toFixed(0)} KB)</span>
                                  <button onClick={() => setPdfFiles((prev) => prev.filter((_, j) => j !== i))} className="text-slate-500 hover:text-rose-300">x</button>
                                </div>
                              ))}
                              <button onClick={uploadPdfs} disabled={busy} className="w-full rounded-lg bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">Upload & analyze {pdfFiles.length} PDF(s)</button>
                            </div>
                          )}
                        </div>

                        <div className="mt-3 space-y-2">
                          <div className="text-[11px] uppercase tracking-wider text-slate-500">Or add by text / link</div>
                          <input value={paperTitle} onChange={e=>setPaperTitle(e.target.value)} placeholder="Paper title (optional)" className="w-full rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                          <input value={paperUrl} onChange={e=>setPaperUrl(e.target.value)} placeholder="Paper URL / arXiv / DOI (arXiv + Crossref metadata supported)" className="w-full rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                          <textarea value={paperText} onChange={e=>setPaperText(e.target.value)} placeholder="Paste abstract / key claims / method (recommended for best analysis)" className="h-28 w-full resize-none rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                          <input type="file" accept=".txt,.md" onChange={e=>setPaperFile(e.target.files?.[0] || null)} className="block w-full text-xs text-slate-400 file:mr-3 file:rounded file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-slate-200" />
                          <button onClick={addPaper} disabled={busy} className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold text-slate-100 disabled:opacity-50">Add paper</button>
                        </div>
                        <div className="mt-4 space-y-2">
                          {project.papers?.map(p => (
                            <div key={p.id} className="rounded-lg border border-white/7 bg-[#090e1a] p-3">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="text-sm font-medium">{p.title}</div>
                                  <div className="mt-1 text-[11px] text-slate-500">{p.url || p.doi || "uploaded/text input"}</div>
                                </div>
                                <button onClick={()=>deletePaper(p.id)} className="text-[11px] text-slate-500 hover:text-rose-300">Remove</button>
                              </div>
                              <div className="mt-2 text-[11px] text-slate-400">Methods: {(p.summary?.methods||[]).join(", ") || "-"} · Datasets: {(p.summary?.datasets||[]).join(", ") || "-"} · Metrics: {(p.summary?.metrics||[]).join(", ") || "-"}</div>
                              {p.pdf && <div className="mt-1 text-[11px] text-cyan-300/80">PDF: {p.pdf.extracted_pages}/{p.pdf.total_pages} pages · {p.pdf.char_count ?? 0} chars · {p.summary?.sections?.length ?? 0} sections · {p.pdf.engine}{p.pdf.ocr_used ? " (OCR)" : ""}</div>}
                              {(p.summary?.reported_results?.length ?? 0) > 0 && <div className="mt-1 text-[11px] text-slate-400">Reported results: {p.summary?.reported_results?.slice(0,4).map(r => `${r.metric} ${r.value}`).join(" · ")}</div>}
                              {p.analysis_note && <div className="mt-1 text-[11px] text-amber-300/80">{p.analysis_note}</div>}
                            </div>
                          ))}
                          {(!project.papers || project.papers.length===0) && <div className="text-xs text-slate-500">No papers added yet.</div>}
                        </div>
                      </div>

                      <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                        <div className="mb-3 text-sm font-semibold">2) Connect your project (GitHub or ZIP)</div>
                        <div className="flex gap-2">
                          <input value={repoUrl} onChange={e=>setRepoUrl(e.target.value)} placeholder="https://github.com/owner/repo" className="w-full rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                          <button onClick={connectRepo} disabled={busy} className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold disabled:opacity-50">Analyze repo + research</button>
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <input type="file" accept=".zip,application/zip" onChange={e=>setZipFile(e.target.files?.[0] || null)} className="block text-xs text-slate-400 file:mr-3 file:rounded file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-slate-200" />
                          {zipFile && <button onClick={uploadZip} disabled={busy} className="rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-2 text-xs font-semibold text-cyan-300 disabled:opacity-50">Analyze ZIP + research</button>}
                        </div>
                        <div className="mt-2 text-[11px] text-slate-500">A repository is enough to start. ATLAS runs static analysis, then searches current related work and recent news automatically; it does not execute repository code.</div>
                        {project.repo_analysis ? (
                          <div className="mt-4 rounded-lg border border-white/7 bg-[#090e1a] p-4">
                            <div className="text-sm font-medium break-all">{project.repo_analysis.repo_url}</div>
                            <div className="mt-1 text-[11px] text-slate-500">Commit: {project.repo_analysis.commit_hash || "-"} · Files: {project.repo_analysis.file_count}</div>
                            {project.repo_analysis.research_summary && <div className="mt-2 rounded border border-cyan-400/10 bg-cyan-400/[0.04] p-2 text-[11px] leading-relaxed text-slate-300"><span className="text-cyan-200">Repository summary:</span> {project.repo_analysis.research_summary}</div>}
                            <div className="mt-2 text-[11px] text-slate-400">Languages: {project.repo_analysis.languages.slice(0,8).join(", ") || "-"}</div>
                            <div className="mt-2 text-[11px] text-slate-400">Detected models: {(project.repo_analysis.detected?.models||[]).join(", ") || "-"} · datasets: {(project.repo_analysis.detected?.datasets||[]).join(", ") || "-"} · metrics: {(project.repo_analysis.detected?.metrics||[]).join(", ") || "-"}</div>
                            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                              {Object.entries(project.repo_analysis.signals || {}).map(([k,v]) => (
                                <div key={k} className={`rounded border px-2 py-1 ${v?"border-emerald-400/20 bg-emerald-400/5 text-emerald-300":"border-white/8 bg-white/[0.02] text-slate-400"}`}>{k}: {v?"yes":"no"}</div>
                              ))}
                            </div>
                            {project.repo_analysis.analysis_note && <div className="mt-2 text-[11px] text-amber-300/80">{project.repo_analysis.analysis_note}</div>}
                          </div>
                        ) : <div className="mt-4 text-xs text-slate-500">No repo connected yet.</div>}
                      </div>
                    </div>

                    {analysis && (
                      <>
                        <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                          <div className="mb-3">
                            <div className="text-sm font-semibold">3) Paper vs Project comparison (evidence-backed)</div>
                            <div className="mt-1 text-xs text-slate-500">Each row shows whether the paper requirement appears in the repo. "Missing/Unclear" means not enough evidence was found.</div>
                          </div>
                          <div className="overflow-auto">
                            <table className="w-full min-w-[980px] text-left text-xs">
                              <thead className="text-slate-400">
                                <tr className="border-b border-white/8"><th className="py-2 pr-3">Paper</th><th className="py-2 pr-3">Category</th><th className="py-2 pr-3">Item</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Evidence (paper)</th><th className="py-2">Evidence (code)</th></tr>
                              </thead>
                              <tbody>
                                {analysis.alignment.map((row, i) => (
                                  <tr key={i} className="border-b border-white/5 align-top">
                                    <td className="py-2 pr-3 text-slate-300">{row.paper}</td>
                                    <td className="py-2 pr-3 text-slate-400">{row.category}</td>
                                    <td className="py-2 pr-3 font-medium text-slate-100">{row.item}</td>
                                    <td className="py-2 pr-3"><span className={`inline-flex rounded-full border px-2 py-0.5 ${badge(row.status)}`}>{row.status}</span></td>
                                    <td className="py-2 pr-3 text-slate-400">{row.paper_evidence?.snippet ? <span><span className="text-slate-500">{row.paper_evidence.locator}:</span> {row.paper_evidence.snippet.slice(0,140)}</span> : "-"}</td>
                                    <td className="py-2 text-slate-400">{row.code_evidence?.locator ? <span><span className="text-cyan-300/80">{row.code_evidence.locator}</span> — {row.code_evidence.snippet?.slice(0,120)}</span> : "-"}</td>
                                  </tr>
                                ))}
                                {analysis.alignment.length===0 && <tr><td className="py-4 text-slate-500" colSpan={6}>No alignment rows yet. Add paper content and/or connect a repo.</td></tr>}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        <div className="grid gap-5 lg:grid-cols-2">
                          <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                            <div className="mb-3 text-sm font-semibold">4) What's missing (gaps) + review</div>
                            <div className="space-y-3">
                              {analysis.gaps.map((g, i) => (
                                <div key={i} className="rounded-lg border border-white/7 bg-[#090e1a] p-3">
                                  <div className="flex items-center gap-2"><span className={`rounded px-1.5 py-0.5 text-[10px] ${prioBadge(g.priority)}`}>{g.priority}</span><div className="text-sm font-medium">{g.title}</div></div>
                                  <div className="mt-1 text-xs text-slate-400">{g.why_it_matters}</div>
                                  <div className="mt-2 text-xs text-cyan-200/90">Action: {g.suggested_action}</div>
                                  {reviewButtons("gap", g.title)}
                                </div>
                              ))}
                              {analysis.gaps.length===0 && <div className="text-xs text-slate-500">No major gaps detected by heuristics.</div>}
                            </div>
                          </div>
                          <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                            <div className="mb-3 text-sm font-semibold">5) Potential novelty / what’s new</div>
                            <div className="mb-3 text-[11px] text-amber-200/80">Potential novelty relative to provided papers only. Validate with broader literature + experiments.</div>
                            <div className="space-y-3">
                              {analysis.novelty_candidates.map((n, i) => (
                                <div key={i} className="rounded-lg border border-white/7 bg-[#090e1a] p-3">
                                  <div className="flex items-center justify-between gap-2"><div className="text-sm font-medium">{n.title}</div><span className="rounded-full border border-violet-400/25 bg-violet-400/10 px-2 py-0.5 text-[10px] text-violet-200">{n.type}</span></div>
                                  <div className="mt-1 text-xs text-slate-400">{n.description}</div>
                                  <div className="mt-2 text-[11px] text-slate-500">Validation: {n.validation_needed}</div>
                                  {n.external_literature_checked && <div className={`mt-1 text-[11px] ${(n.external_overlap ?? 0) >= 0.35 ? "text-rose-300" : "text-emerald-300"}`}>External overlap: {n.external_overlap} {n.closest_external_work ? `· closest: ${n.closest_external_work}` : ""}</div>}
                                  {reviewButtons("novelty", n.title)}
                                </div>
                              ))}
                              {analysis.novelty_candidates.length===0 && <div className="text-xs text-slate-500">No novelty candidates detected yet.</div>}
                            </div>
                          </div>
                        </div>

                        <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                          <div className="mb-3 text-sm font-semibold">6) Research roadmap (what to do next)</div>
                          <div className="grid gap-3 lg:grid-cols-2">
                            {analysis.roadmap.map((r) => (
                              <div key={r.id} className="rounded-lg border border-white/7 bg-[#090e1a] p-3">
                                <div className="flex items-center gap-2"><span className="rounded bg-cyan-400/10 px-1.5 py-0.5 text-[10px] text-cyan-300">{r.id}</span><span className={`rounded px-1.5 py-0.5 text-[10px] ${prioBadge(r.priority)}`}>{r.priority}</span><div className="text-sm font-medium">{r.goal}</div></div>
                                <div className="mt-2 text-xs text-slate-400">{r.action}</div>
                                <div className="mt-2 text-[11px] text-slate-500">Success: {r.success_criteria}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="text-sm font-semibold">7) Paper draft (exportable)</div>
                          <div className="mt-1 text-xs text-slate-500">Evidence-grounded draft. Missing results are left as TODOs (no fabricated results).</div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button onClick={() => downloadExport("md")} disabled={busy} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200">.md</button>
                          <button onClick={() => downloadExport("tex")} disabled={busy} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200">.tex</button>
                          <button onClick={() => downloadExport("bib")} disabled={busy} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200">.bib</button>
                          <button onClick={() => downloadExport("docx")} disabled={busy} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200">.docx</button>
                          <button onClick={() => downloadExport("zip")} disabled={busy} className="rounded-lg bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950">.zip package</button>
                        </div>
                      </div>
                      {draftMd ? <pre className="max-h-[360px] overflow-auto rounded-lg border border-white/8 bg-[#090e1a] p-4 text-xs leading-6 text-slate-200 whitespace-pre-wrap">{draftMd}</pre> : <div className="text-xs text-slate-500">No draft preview yet. Click "Generate paper draft".</div>}
                    </div>
                  </>
                )}

                {tab === "Evidence & Reviews" && (
                  <>
                    <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                      <div className="mb-3 text-sm font-semibold">Evidence inspector</div>
                      <div className="flex flex-wrap gap-2">
                        <input value={evidenceQuery} onChange={e=>setEvidenceQuery(e.target.value)} placeholder="Search snippets, labels, locators..." className="min-w-[220px] flex-1 rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                        <input value={evidenceKind} onChange={e=>setEvidenceKind(e.target.value)} placeholder="Kind filter (paper_quote, code_ref...)" className="min-w-[180px] flex-1 rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                        <button onClick={inspectEvidence} disabled={busy} className="rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-300">Inspect evidence</button>
                      </div>
                      <div className="mt-4 overflow-auto">
                        <table className="w-full min-w-[860px] text-left text-xs">
                          <thead className="text-slate-400"><tr className="border-b border-white/8"><th className="py-2 pr-3">Source</th><th className="py-2 pr-3">Kind</th><th className="py-2 pr-3">Locator</th><th className="py-2 pr-3">Label</th><th className="py-2">Snippet</th></tr></thead>
                          <tbody>
                            {evidenceItems.map((e, i) => (
                              <tr key={i} className="border-b border-white/5 align-top">
                                <td className="py-2 pr-3 text-slate-300">{e.source_title || e.source_type}</td>
                                <td className="py-2 pr-3 text-cyan-300/80">{e.kind}</td>
                                <td className="py-2 pr-3 text-slate-400">{e.locator}</td>
                                <td className="py-2 pr-3 text-slate-400">{e.label}</td>
                                <td className="py-2 text-slate-300">{e.snippet?.slice(0, 260)}</td>
                              </tr>
                            ))}
                            {evidenceItems.length === 0 && <tr><td colSpan={5} className="py-4 text-slate-500">Click "Inspect evidence" to load all page- and code-level citations.</td></tr>}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                      <div className="mb-3 text-sm font-semibold">Review decisions</div>
                      {(project.reviews || []).length === 0 && <div className="text-xs text-slate-500">No decisions recorded yet. Use the review buttons in the Workspace tab on gaps or novelty candidates.</div>}
                      <div className="space-y-2">
                        {(project.reviews || []).map((rev) => (
                          <div key={rev.id} className="flex items-start justify-between gap-3 rounded-lg border border-white/7 bg-[#090e1a] p-3">
                            <div>
                              <div className="flex items-center gap-2 text-xs"><span className="rounded border border-cyan-400/20 bg-cyan-400/10 px-2 py-0.5 text-cyan-200">{rev.decision}</span><span className="text-slate-400">{rev.item_type}</span></div>
                              <div className="mt-1 text-sm text-slate-100">{rev.item_key}</div>
                              <div className="mt-1 text-[11px] text-slate-500">{new Date(rev.created_at).toLocaleString()}</div>
                            </div>
                            <button onClick={() => deleteReview(rev.id)} className="text-[11px] text-slate-500 hover:text-rose-300">Remove</button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {tab === "Literature & Results" && (
                  <>
                    <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="text-sm font-semibold">Broader literature novelty check</div>
                        <span className="text-[11px] text-amber-200/80">OpenAlex OA · arXiv · Crossref metadata · 30-day news</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input value={literatureQuery} onChange={e=>setLiteratureQuery(e.target.value)} placeholder={project.research_question || project.repo_analysis?.research_summary?.slice(0,100) || "Search terms inferred from project and repository"} className="min-w-[240px] flex-1 rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                        <label className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-xs text-slate-300"><input type="checkbox" checked={literatureAsync} onChange={e=>setLiteratureAsync(e.target.checked)} /> Async job</label>
                        <button onClick={runLiteratureCheck} disabled={busy} className="rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-300">Run check</button>
                      </div>
                      {project.literature_check && (
                        <div className="mt-4">
                          <div className="text-xs text-slate-400">Query: <span className="text-slate-100">{project.literature_check.query}</span> · {project.literature_check.works?.length ?? 0} works · {project.literature_check.news?.length ?? 0} recent news items · checked {project.literature_check.checked_at ? new Date(project.literature_check.checked_at).toLocaleString() : "-"}</div>
                          <div className="mt-3 space-y-2">
                            {(project.literature_check.ranked_works || project.literature_check.works || []).map((w, i) => (
                              <div key={i} className="rounded-lg border border-white/7 bg-[#090e1a] p-3">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="text-sm font-medium text-slate-100">{w.title}</div>
                                  <div className="flex shrink-0 gap-2 text-[10px]">
                                    {typeof w.overlap === "number" && <span className={`rounded px-2 py-0.5 ${w.overlap >= 0.35 ? "bg-rose-400/15 text-rose-200" : "bg-cyan-400/10 text-cyan-200"}`}>overlap {w.overlap}</span>}
                                    <span className="rounded bg-white/5 px-2 py-0.5 text-slate-400">{w.source}</span>
                                  </div>
                                </div>
                                <div className="mt-1 text-[11px] text-slate-400">{(w.authors || []).slice(0, 4).join(", ") || "Authors n/a"} · {w.year ?? "?"} · {w.venue || "Venue n/a"}</div>
                                {w.matching_terms && w.matching_terms.length > 0 && <div className="mt-1 text-[11px] text-slate-500">Matching terms: {w.matching_terms.join(", ")}</div>}
                                {(w.open_access_url || w.url) && <a href={w.open_access_url || w.url || "#"} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[11px] text-cyan-300 hover:underline">{w.open_access_url ? "Open access copy ↗" : w.doi || w.url}</a>}
                              </div>
                            ))}
                          </div>
                          {(project.literature_check.news || []).length > 0 && <div className="mt-5 border-t border-white/8 pt-4">
                            <div className="mb-2 text-xs font-semibold text-slate-200">Recent research and technology news</div>
                            <div className="space-y-2">
                              {(project.literature_check.news || []).map((item, i) => <article key={`${item.url}-${i}`} className="rounded-lg border border-white/7 bg-[#090e1a] p-3">
                                <a href={item.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-cyan-200 hover:underline">{item.title}</a>
                                <div className="mt-1 text-[11px] text-slate-500">{item.domain || item.source || "News source"}{item.published_at ? ` · ${item.published_at}` : ""}{item.language ? ` · ${item.language}` : ""}</div>
                              </article>)}
                            </div>
                            <p className="mt-2 text-[10px] text-slate-500">News search covers the latest 30 days through GDELT. Headlines provide context, not peer-reviewed evidence.</p>
                          </div>}
                          {!project.literature_check.works?.length && !project.literature_check.news?.length && <div className="mt-3 text-xs text-slate-500">No external results returned. Check the source errors or try a shorter topic query.</div>}
                          {(project.literature_check.errors || []).length > 0 && <div className="mt-2 text-[11px] text-amber-300/80">Source errors: {(project.literature_check.errors || []).join(" · ")}</div>}
                        </div>
                      )}
                    </div>
                    <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                      <div className="mb-3 text-sm font-semibold">Measured experiment results (evidence, not simulated)</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input type="file" accept=".csv,.json" onChange={e=>setResultsFile(e.target.files?.[0] || null)} className="block text-xs text-slate-400 file:mr-3 file:rounded file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-slate-200" />
                        <button onClick={uploadResults} disabled={busy} className="rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-xs font-semibold text-cyan-300">Upload results</button>
                      </div>
                      <textarea value={resultsJson} onChange={e=>setResultsJson(e.target.value)} placeholder='Or paste JSON rows: [{"method":"GCN","dataset":"Cora","accuracy":"81.5"}]' className="mt-3 h-20 w-full resize-none rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-xs outline-none focus:border-cyan-400/50" />
                      <div className="mt-3 space-y-2">
                        {(project.measured_results || []).map((r) => (
                          <div key={r.id} className="flex items-start justify-between gap-3 rounded-lg border border-white/7 bg-[#090e1a] p-3 text-xs">
                            <div><div className="text-slate-300">{r.source} · row {r.row}</div><div className="mt-1 text-slate-400">{Object.entries(r.fields).map(([k,v]) => `${k}=${v}`).join(" · ")}</div></div>
                            <button onClick={() => deleteResult(r.id)} className="text-[11px] text-slate-500 hover:text-rose-300">Remove</button>
                          </div>
                        ))}
                        {(project.measured_results || []).length === 0 && <div className="text-xs text-slate-500">No measured results uploaded. Uploaded rows are inserted into the draft and evidence inspector.</div>}
                      </div>
                    </div>
                    {demoResult && <div className="rounded-xl border border-cyan-400/20 bg-[#090e1a] p-5"><div className="mb-2 text-sm font-semibold text-cyan-200">Real demo experiment result (Cora GCN)</div><pre className="overflow-auto text-xs leading-6 text-cyan-100">{demoResult}</pre></div>}
                  </>
                )}

                {tab === "Exports & Sharing" && (
                  <>
                    <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                      <div className="mb-3 text-sm font-semibold">Research paper package</div>
                      <p className="text-xs text-slate-400">Markdown, LaTeX, BibTeX, DOCX and a ZIP bundle (draft.md, draft.tex, references.bib, evidence_and_analysis.json). TODOs mark missing measured results.</p>
                      <div className="mt-4 flex flex-wrap gap-2">
                        {(["md", "tex", "bib", "docx", "zip"] as const).map((fmt) => (
                          <button key={fmt} onClick={() => downloadExport(fmt)} disabled={busy} className={`rounded-lg px-4 py-2 text-xs font-bold ${fmt === "zip" ? "bg-cyan-400 text-slate-950" : "border border-white/10 bg-white/5 text-slate-200"}`}>Download .{fmt}</button>
                        ))}
                      </div>
                      {bibTxt && <pre className="mt-4 max-h-[260px] overflow-auto rounded-lg border border-white/8 bg-[#090e1a] p-3 text-xs text-slate-300 whitespace-pre-wrap">{bibTxt}</pre>}
                    </div>
                    <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                      <div className="mb-3 text-sm font-semibold">Read-only share link</div>
                      <div className="flex flex-wrap gap-2">
                        <button onClick={createShare} disabled={busy} className="rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-xs font-semibold text-cyan-300">Create / copy share link</button>
                        {shareUrl && <button onClick={deleteShare} disabled={busy} className="rounded-lg border border-rose-400/25 bg-rose-400/10 px-4 py-2 text-xs font-semibold text-rose-200">Revoke</button>}
                      </div>
                      {shareUrl && <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/8 bg-[#090e1a] p-3 text-xs"><a href={shareUrl} target="_blank" rel="noreferrer" className="break-all text-cyan-300 hover:underline">{shareUrl}</a><button onClick={() => navigator.clipboard?.writeText(shareUrl)} className="ml-auto shrink-0 rounded border border-white/10 px-2 py-1 text-slate-300">Copy</button></div>}
                    </div>
                    {caps && <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                      <div className="mb-3 text-sm font-semibold">Platform capabilities</div>
                      <div className="flex flex-wrap gap-2 text-[11px]">{caps.features.map(f => <span key={f} className="rounded border border-white/10 bg-[#090e1a] px-2 py-1 text-slate-300">{f}</span>)}</div>
                    </div>}
                  </>
                )}

                {tab === "Agent API" && (
                  <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                    <div className="mb-3 text-sm font-semibold">Agent interoperability (discovery + invoke)</div>
                    <p className="text-xs text-slate-400">External agents can discover ATLAS via <code className="text-cyan-300">/.well-known/agent-card.json</code> and <code className="text-cyan-300">/agent-manifest.json</code>, then invoke tasks through <code className="text-cyan-300">POST /api/v1/agent/invoke</code>.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <a href={`${API}/.well-known/agent-card.json`} target="_blank" rel="noreferrer" className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-cyan-200">Agent card ↗</a>
                      <a href={`${API}/agent-manifest.json`} target="_blank" rel="noreferrer" className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-cyan-200">Manifest ↗</a>
                      <a href={`${API}/docs`} target="_blank" rel="noreferrer" className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-cyan-200">OpenAPI docs ↗</a>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <select value={agentTask} onChange={e=>setAgentTask(e.target.value)} className="rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-xs text-slate-200">
                        {["status", "summarize", "analyze", "literature-check", "evidence", "draft"].map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                      <button onClick={invokeAgent} disabled={busy} className="rounded-lg bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950">Invoke agent</button>
                    </div>
                    {agentOutput && <pre className="mt-4 max-h-[460px] overflow-auto rounded-lg border border-white/8 bg-[#090e1a] p-4 text-xs text-slate-200 whitespace-pre-wrap">{agentOutput}</pre>}
                  </div>
                )}

                {tab === "Research Chat" && (
                  <div className="rounded-xl border border-white/8 bg-white/[0.02] p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold">ATLAS research assistant</div>
                        <p className="mt-1 text-xs text-slate-400">Ask about this project’s evidence, implementation status, research gaps, potential contributions, experiments, or paper draft.</p>
                      </div>
                      <span className={`rounded border px-2 py-1 text-[11px] ${geminiEnabled ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-200" : "border-amber-400/20 bg-amber-400/10 text-amber-200"}`}>{geminiEnabled ? "Gemini connected" : "Local fallback · add GEMINI_API_KEY to .env and restart backend"}</span>
                    </div>
                    {!analysis && <div className="mt-4 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-xs text-amber-100">Run project analysis first so chat answers can use the paper and repository evidence.</div>}
                    <div className="mt-4 max-h-[460px] min-h-40 space-y-3 overflow-y-auto rounded-lg border border-white/8 bg-[#090e1a] p-4">
                      {chatMessages.length === 0 && <p className="text-xs text-slate-500">Your project conversation will appear here.</p>}
                      {chatMessages.map((message, index) => <div key={`${message.created_at || "message"}-${index}`} className={`max-w-[90%] rounded-lg px-3 py-2 text-sm ${message.role === "user" ? "ml-auto bg-cyan-400/10 text-cyan-50" : "bg-white/5 text-slate-200"}`}>
                        <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">{message.role === "user" ? "You" : message.provider || "ATLAS"}</div>
                        <div className="whitespace-pre-wrap">{message.content}</div>
                      </div>)}
                    </div>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <textarea value={chatInput} onChange={e => setChatInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } }} placeholder="Ask a question about your project… (Enter to send, Shift+Enter for a new line)" rows={3} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090e1a] px-3 py-2 text-sm outline-none focus:border-cyan-400/50" />
                      <div className="flex gap-2 sm:flex-col">
                        <button onClick={sendChat} disabled={busy || !analysis || !chatInput.trim()} className="rounded-lg bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">Send</button>
                        <button onClick={clearChat} disabled={busy || chatMessages.length === 0} title="Permanently delete this project's saved chat history" className="rounded-lg border border-rose-400/20 bg-rose-400/5 px-4 py-2 text-xs text-rose-200 disabled:opacity-50">Delete chat history</button>
                      </div>
                    </div>
                    <p className="mt-2 text-[11px] text-slate-500">Gemini replies are grounded in the selected project context. Verify citations and claims before including them in a submission.</p>
                  </div>
                )}

                {analysis?.limitations?.length ? (
                  <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-5">
                    <div className="text-sm font-semibold text-amber-200">Limitations / honesty notes</div>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-100/90">{analysis.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
