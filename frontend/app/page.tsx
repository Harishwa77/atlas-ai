"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { KnowledgeChatbot } from "@/components/atlas/KnowledgeChatbot";
import { OverviewTab } from "@/components/atlas/OverviewTab";
import { fetchGithubSnapshot } from "@/lib/atlas/github-browser";
import {
  AgentApiTab,
  EvidenceReviewsTab,
  ExportsSharingTab,
  LiteratureResultsTab,
} from "@/components/atlas/SecondaryTabs";
import {
  ApiKeyModal,
  ConfirmModal,
  EditProjectModal,
  NewProjectModal,
} from "@/components/atlas/WorkspaceModals";
import {
  TABS,
  type Capabilities,
  type DemoExperimentResponse,
  type EvidenceItem,
  type JobItem,
  type JobResponse,
  type LatexTemplate,
  type LiteratureCheckResponse,
  type Project,
  type Tab,
} from "@/lib/atlas/client-types";

const API = (process.env.NEXT_PUBLIC_ATLAS_API ?? "").replace(/\/$/, "");
let API_KEY = "";

function authHeaders(extra?: HeadersInit): HeadersInit {
  const h = new Headers(extra || {});
  if (API_KEY) h.set("x-api-key", API_KEY);
  return h;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: authHeaders(init?.headers),
  });
  if (!res.ok) {
    const body = await res.text();
    let detail = body;
    try {
      const parsed = JSON.parse(body) as { detail?: string };
      detail = parsed.detail || body;
    } catch {
      // Keep original text
    }
    throw new Error(`${method} ${path} failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
  const ct = res.headers.get("content-type") || "";
  return (ct.includes("application/json") ? await res.json() : await res.text()) as T;
}

async function connectGithubRepo(projectId: string, repoUrl: string) {
  const path = `/api/v1/projects/${projectId}/repo/connect`;
  try {
    return await api(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo_url: repoUrl }),
    });
  } catch (error) {
    const message = getInitialErrorMessage(error);
    if (!/outbound HTTPS requests to GitHub|network EACCES|could not reach api\.github\.com/i.test(message)) throw error;
    const snapshot = await fetchGithubSnapshot(repoUrl);
    return api(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo_url: repoUrl, snapshot }),
    });
  }
}

function getInitialErrorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export default function Home() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [project, setProject] = useState<Project | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [tab, setTab] = useState<Tab>("Overview");
  const [status, setStatus] = useState("Ready");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [darkMode, setDarkMode] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [editProjectOpen, setEditProjectOpen] = useState(false);
  const [apiKeyOpen, setApiKeyOpen] = useState(false);
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => void;
  } | null>(null);
  const [quickRepoUrl, setQuickRepoUrl] = useState("");

  const [useOcr, setUseOcr] = useState(false);
  const [useLlm, setUseLlm] = useState(true);
  const [draftMd, setDraftMd] = useState("");
  const [bibTxt, setBibTxt] = useState("");
  const [latexTemplate, setLatexTemplate] = useState<LatexTemplate>("article");
  const [demoResult, setDemoResult] = useState("");
  const [literatureQuery, setLiteratureQuery] = useState("");
  const [literatureAsync, setLiteratureAsync] = useState(false);
  const [evidenceQuery, setEvidenceQuery] = useState("");
  const [evidenceKind, setEvidenceKind] = useState("");
  const [evidenceItems, setEvidenceItems] = useState<EvidenceItem[]>([]);
  const [resultsFile, setResultsFile] = useState<File | null>(null);
  const [resultsJson, setResultsJson] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [shareJsonUrl, setShareJsonUrl] = useState("");
  const [agentTask, setAgentTask] = useState("summarize");
  const [agentOutput, setAgentOutput] = useState("");
  const [jobInfo, setJobInfo] = useState("");
  const [jobs, setJobs] = useState<JobItem[]>([]);

  const loadJobs = useCallback(async () => {
    try {
      const list = await api<JobItem[]>("/api/v1/jobs");
      setJobs(Array.isArray(list) ? list : []);
    } catch {
      // ignore jobs fetch failures on boot or auth lock
    }
  }, []);

  const loadProject = useCallback(async (id: string) => {
    const p = await api<Project>(`/api/v1/projects/${id}`);
    setProject(p);
    const origin = API || window.location.origin;
    setShareUrl(p.share_url ? `${origin}${p.share_url}` : "");
    setShareJsonUrl(p.share_json_url ? `${origin}${p.share_json_url}` : "");
    if (p.paper_draft?.latex_template) {
      setLatexTemplate(p.paper_draft.latex_template);
    }
    if (p.paper_draft?.custom_markdown) {
      setDraftMd(p.paper_draft.custom_markdown);
    } else if (p.paper_draft) {
      try {
        setDraftMd(await api<string>(`/api/v1/projects/${id}/paper/export.md`));
      } catch {
        setDraftMd("");
      }
    } else {
      setDraftMd("");
    }
    if (p.papers && p.papers.length > 0) {
      try {
        setBibTxt(await api<string>(`/api/v1/projects/${id}/paper/export.bib`));
      } catch {
        setBibTxt("");
      }
    } else {
      setBibTxt("");
    }
  }, []);

  const refreshProjects = useCallback(
    async (select?: string) => {
      const list = await api<Project[]>("/api/v1/projects");
      setProjects(list);
      const id = select || selectedId || list[0]?.id || "";
      if (id) {
        setSelectedId(id);
        await loadProject(id);
      } else {
        setProject(null);
      }
    },
    [loadProject, selectedId]
  );

  // Restore theme & API key on mount and fetch initial workspace data
  useEffect(() => {
    let active = true;
    const savedTheme = window.localStorage.getItem("atlas_theme");
    const prefersDark =
      savedTheme === "dark" ||
      (!savedTheme && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", Boolean(prefersDark));

    const savedKey = window.localStorage.getItem("atlas_api_key") || "";
    API_KEY = savedKey;

    void (async () => {
      if (active) {
        setDarkMode(Boolean(prefersDark));
        setApiKey(savedKey);
      }
      try {
        const c = await api<Capabilities>("/api/v1/capabilities");
        if (active) setCaps(c);
      } catch {
        // Capabilities are optional on boot
      }
      try {
        const list = await api<Project[]>("/api/v1/projects");
        if (!active) return;
        setProjects(list);
        if (list[0]?.id) {
          setSelectedId(list[0].id);
          await loadProject(list[0].id);
        }
        await loadJobs();
      } catch (e) {
        if (active) setError(getInitialErrorMessage(e));
      }
    })();

    return () => {
      active = false;
    };
  }, [loadJobs, loadProject]);

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle("dark", next);
    window.localStorage.setItem("atlas_theme", next ? "dark" : "light");
  };

  const saveApiKey = (nextKey: string) => {
    setApiKey(nextKey);
    API_KEY = nextKey;
    window.localStorage.setItem("atlas_api_key", nextKey);
    setError("");
    void refreshProjects().catch((e) => setError(getInitialErrorMessage(e)));
  };

  const analysis = project?.analysis || null;
  const readiness = analysis?.readiness;
  const summary = analysis?.summary;

  const stats = useMemo(
    () => [
      ["Papers", project?.papers?.length ?? 0],
      ["Repository files", project?.repo_analysis?.file_count ?? 0],
      ["Open gaps", analysis?.gaps?.length ?? 0],
      ["Novelty candidates", analysis?.novelty_candidates?.length ?? 0],
    ],
    [project, analysis]
  );

  const run = async (action: () => Promise<void>, okLabel: string) => {
    setBusy(true);
    setError("");
    setStatus("Working…");
    try {
      await action();
      setStatus(okLabel);
    } catch (e) {
      setError(getInitialErrorMessage(e));
      setStatus("Needs attention");
    } finally {
      setBusy(false);
    }
  };

  const selectProject = (id: string) => {
    setSelectedId(id);
    setSidebarOpen(false);
    setDraftMd("");
    setBibTxt("");
    setEvidenceItems([]);
    void run(async () => {
      await loadProject(id);
    }, "Project loaded");
  };

  const createProject = async (input: {
    name: string;
    domain: string;
    venue: string;
    question: string;
    repoUrl?: string;
  }) => {
    await run(async () => {
      const repoUrl = (input.repoUrl || "").trim();
      const repoName = repoUrl
        ? repoUrl.replace(/\/+$/, "").split("/").pop()?.replace(/\.git$/i, "") || input.name
        : input.name;
      const p = await api<Project>("/api/v1/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: input.name === "My Research Project" && repoUrl ? repoName : input.name,
          domain: input.domain,
          target_venue: input.venue || null,
          research_question: input.question || null,
        }),
      });
      if (repoUrl) {
        await connectGithubRepo(p.id, repoUrl);
        await api(`/api/v1/projects/${p.id}/analyze`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ use_llm: useLlm }),
        });
      }
      await refreshProjects(p.id);
      setTab("Overview");
    }, input.repoUrl ? "Repository analyzed" : "Workspace created");
  };

  const quickAnalyzeRepo = () => {
    const url = quickRepoUrl.trim();
    if (!url) return;
    void createProject({
      name: "My Research Project",
      domain: "AI/ML",
      venue: "",
      question: "",
      repoUrl: url,
    }).then(() => setQuickRepoUrl(""));
  };

  const updateProject = async (input: {
    name: string;
    domain: string;
    target_venue: string;
    research_question: string;
  }) => {
    if (!selectedId) return;
    await run(async () => {
      await api(`/api/v1/projects/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: input.name,
          domain: input.domain,
          target_venue: input.target_venue || null,
          research_question: input.research_question || null,
        }),
      });
      await refreshProjects(selectedId);
    }, "Workspace updated");
  };

  const deleteProject = (p: Project) => {
    setConfirmState({
      title: "Delete workspace",
      message: `Delete project “${p.name}” and its saved history? This cannot be undone.`,
      confirmLabel: "Delete project",
      destructive: true,
      onConfirm: () => {
        setConfirmState(null);
        void run(async () => {
          await api(`/api/v1/projects/${p.id}`, { method: "DELETE" });
          const remaining = await api<Project[]>("/api/v1/projects");
          setProjects(remaining);
          if (selectedId === p.id) {
            const nextId = remaining[0]?.id || "";
            setSelectedId(nextId);
            if (nextId) await loadProject(nextId);
            else {
              setProject(null);
              setShareUrl("");
              setShareJsonUrl("");
              setDraftMd("");
              setBibTxt("");
            }
          }
        }, "Project deleted");
      },
    });
  };

  const loadDemo = () => {
    void run(async () => {
      const p = await api<Project>("/api/v1/projects/seed-demo", { method: "POST" });
      await refreshProjects(p.id);
      setTab("Overview");
      setSidebarOpen(false);
    }, "Demo project loaded");
  };

  const addPaperText = async (input: {
    title: string;
    url: string;
    text: string;
    file: File | null;
  }) => {
    if (!selectedId) return;
    await run(async () => {
      if (input.file) {
        const fd = new FormData();
        fd.append("file", input.file);
        if (input.title) fd.append("title", input.title);
        fd.append("use_ocr", String(useOcr));
        fd.append("use_llm", String(useLlm));
        await api(
          `/api/v1/projects/${selectedId}/papers/upload${
            input.title ? `?title=${encodeURIComponent(input.title)}` : ""
          }`,
          { method: "POST", body: fd }
        );
      } else {
        await api(`/api/v1/projects/${selectedId}/papers/import`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: input.title || null,
            url: input.url || null,
            text: input.text,
            use_llm: useLlm,
          }),
        });
      }
      await loadProject(selectedId);
    }, "Paper added");
  };

  const uploadPdfs = async (files: File[]) => {
    if (!selectedId || files.length === 0) return;
    await run(async () => {
      const fd = new FormData();
      files.forEach((f) => fd.append("files", f));
      fd.append("use_ocr", String(useOcr));
      fd.append("use_llm", String(useLlm));
      const result = await api<{ uploaded: number }>(
        `/api/v1/projects/${selectedId}/papers/upload-many`,
        { method: "POST", body: fd }
      );
      await loadProject(selectedId);
      setStatus(`Uploaded ${result.uploaded} PDF(s)`);
    }, "PDFs analyzed");
  };

  const connectRepo = async (url: string) => {
    if (!selectedId || !url.trim()) return;
    await run(async () => {
      await connectGithubRepo(selectedId, url);
      await api(`/api/v1/projects/${selectedId}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ use_llm: useLlm }),
      });
      await loadProject(selectedId);
    }, "Repository analyzed");
  };

  const uploadZip = async (file: File) => {
    if (!selectedId) return;
    await run(async () => {
      const fd = new FormData();
      fd.append("file", file);
      await api(`/api/v1/projects/${selectedId}/repo/upload-zip`, { method: "POST", body: fd });
      await api(`/api/v1/projects/${selectedId}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ use_llm: useLlm }),
      });
      await loadProject(selectedId);
    }, "ZIP archive analyzed");
  };

  const analyze = () => {
    if (!selectedId) return;
    void run(async () => {
      await api(`/api/v1/projects/${selectedId}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ use_llm: useLlm }),
      });
      await loadProject(selectedId);
    }, "Analysis complete");
  };

  const analyzeAsync = () => {
    if (!selectedId) return;
    void run(async () => {
      const job = await api<JobResponse>(`/api/v1/projects/${selectedId}/analyze/async`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ use_llm: useLlm }),
      });
      setJobInfo(`Queued job ${job.id} (${job.status})`);
      await loadJobs();
    }, "Analysis queued");
  };

  const makeDraft = () => {
    if (!selectedId) return;
    void run(async () => {
      await api(`/api/v1/projects/${selectedId}/paper/draft`, { method: "POST" });
      setDraftMd(await api<string>(`/api/v1/projects/${selectedId}/paper/export.md`));
      setBibTxt(await api<string>(`/api/v1/projects/${selectedId}/paper/export.bib`));
      await loadProject(selectedId);
    }, "Draft generated");
  };

  const saveDraft = async (markdown: string, template: LatexTemplate) => {
    if (!selectedId) return;
    await run(async () => {
      await api(`/api/v1/projects/${selectedId}/paper/draft`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ custom_markdown: markdown, latex_template: template }),
      });
      setDraftMd(markdown);
      setLatexTemplate(template);
      await loadProject(selectedId);
    }, "Draft saved");
  };

  const resetDraft = async () => {
    if (!selectedId) return;
    await run(async () => {
      await api(`/api/v1/projects/${selectedId}/paper/draft`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reset_custom: true }),
      });
      setDraftMd(await api<string>(`/api/v1/projects/${selectedId}/paper/export.md`));
      await loadProject(selectedId);
    }, "Draft reset to auto-generated");
  };

  const rewriteDraftSection = async (
    sectionName: string,
    content: string,
    instruction: string
  ): Promise<string> => {
    const res = await api<{ rewritten: string }>("/api/draft/rewrite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: selectedId || null,
        sectionName,
        content,
        instruction,
      }),
    });
    return res.rewritten;
  };

  const downloadExport = (fmt: string, tpl?: LatexTemplate) => {
    if (!selectedId) return;
    const chosenTemplate = tpl || latexTemplate;
    const suffix =
      fmt === "tex" || fmt === "zip" ? `?template=${encodeURIComponent(chosenTemplate)}` : "";
    void run(async () => {
      const res = await fetch(
        `${API}/api/v1/projects/${selectedId}/paper/export.${fmt}${suffix}`,
        { headers: authHeaders() }
      );
      if (!res.ok) throw new Error((await res.text()) || `Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `atlas-${selectedId}.${fmt}`;
      a.click();
      URL.revokeObjectURL(url);
    }, `Exported .${fmt}`);
  };

  const deletePaper = (paperId: string) => {
    if (!selectedId) return;
    void run(async () => {
      await api(`/api/v1/projects/${selectedId}/papers/${paperId}`, { method: "DELETE" });
      await loadProject(selectedId);
    }, "Paper removed");
  };

  const runDemo = () => {
    void run(async () => {
      const r = await api<DemoExperimentResponse>("/api/v1/experiments/run-demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ benchmark: "Cora", seeds: [41, 42, 43], execute_real: true }),
      });
      setDemoResult(JSON.stringify(r.metrics ?? r, null, 2));
      setTab("Literature & Results");
    }, "Demo check complete");
  };

  const inspectEvidence = () => {
    if (!selectedId) return;
    void run(async () => {
      const qs = new URLSearchParams();
      if (evidenceQuery.trim()) qs.set("q", evidenceQuery.trim());
      if (evidenceKind.trim()) qs.set("kind", evidenceKind.trim());
      const res = await api<{ items: EvidenceItem[] }>(
        `/api/v1/projects/${selectedId}/evidence?${qs.toString()}`
      );
      setEvidenceItems(res.items);
    }, "Evidence loaded");
  };

  const addReview = (item_type: string, item_key: string, decision: string) => {
    if (!selectedId) return;
    void run(async () => {
      await api(`/api/v1/projects/${selectedId}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_type, item_key, decision }),
      });
      await loadProject(selectedId);
    }, `Recorded: ${decision.replace(/_/g, " ")}`);
  };

  const deleteReview = (reviewId: string) => {
    if (!selectedId) return;
    void run(async () => {
      await api(`/api/v1/projects/${selectedId}/reviews/${reviewId}`, { method: "DELETE" });
      await loadProject(selectedId);
    }, "Review removed");
  };

  const runLiteratureCheck = () => {
    if (!selectedId) return;
    void run(async () => {
      const res = await api<LiteratureCheckResponse>(
        `/api/v1/projects/${selectedId}/literature-check`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: literatureQuery.trim() || null,
            async_mode: literatureAsync,
          }),
        }
      );
      if (literatureAsync && res.id) {
        setJobInfo(`Queued job ${res.id} (${res.status || "queued"})`);
        await loadJobs();
      }
      await loadProject(selectedId);
    }, "Literature check complete");
  };

  const uploadResults = () => {
    if (!selectedId) return;
    void run(async () => {
      if (resultsFile) {
        const fd = new FormData();
        fd.append("file", resultsFile);
        await api(`/api/v1/projects/${selectedId}/results/upload`, { method: "POST", body: fd });
        setResultsFile(null);
      } else if (resultsJson.trim()) {
        await api(`/api/v1/projects/${selectedId}/results`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source: "pasted JSON", results: JSON.parse(resultsJson) }),
        });
        setResultsJson("");
      } else {
        throw new Error("Choose a CSV/JSON file or paste a JSON array of result rows");
      }
      await loadProject(selectedId);
    }, "Results recorded");
  };

  const deleteResult = (resultId: string) => {
    if (!selectedId) return;
    void run(async () => {
      await api(`/api/v1/projects/${selectedId}/results/${resultId}`, { method: "DELETE" });
      await loadProject(selectedId);
    }, "Result removed");
  };

  const createShare = () => {
    if (!selectedId) return;
    void run(async () => {
      const res = await api<{ url: string; json_url?: string }>(
        `/api/v1/projects/${selectedId}/share`,
        { method: "POST" }
      );
      const origin = API || window.location.origin;
      setShareUrl(`${origin}${res.url}`);
      setShareJsonUrl(res.json_url ? `${origin}${res.json_url}` : "");
    }, "Share link ready");
  };

  const deleteShare = () => {
    if (!selectedId) return;
    void run(async () => {
      await api(`/api/v1/projects/${selectedId}/share`, { method: "DELETE" });
      setShareUrl("");
      setShareJsonUrl("");
      await loadProject(selectedId);
    }, "Share link revoked");
  };

  const invokeAgent = () => {
    void run(async () => {
      const res = await api<Record<string, unknown>>("/api/v1/agent/invoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: agentTask,
          project_id: selectedId || null,
          use_llm: useLlm,
        }),
      });
      setAgentOutput(JSON.stringify(res, null, 2));
    }, `Completed '${agentTask}'`);
  };

  const refreshJobs = () => {
    void run(async () => {
      await loadJobs();
    }, "Jobs refreshed");
  };

  const deleteJob = (jobId: string) => {
    void run(async () => {
      await api(`/api/v1/jobs/${jobId}`, { method: "DELETE" });
      await loadJobs();
    }, "Job removed");
  };

  const isAuthError = error.includes("(401)") || error.toLowerCase().includes("api key");

  return (
    <div className="min-h-screen bg-[var(--atlas-canvas)] text-[var(--atlas-ink)]">
      {/* Mobile sidebar backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Fixed Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[264px] flex-col border-r border-[var(--atlas-border)] bg-[var(--atlas-surface)] transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Brand */}
        <div className="flex h-14 items-center justify-between border-b border-[var(--atlas-border)] px-5">
          <span className="font-display text-lg font-semibold tracking-tight text-[var(--atlas-ink)] whitespace-nowrap">
            ATLAS
          </span>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
            className="atlas-btn-ghost h-8 w-8 p-0 lg:hidden"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        {/* Create Action */}
        <div className="p-4">
          <button
            type="button"
            onClick={() => {
              setSidebarOpen(false);
              setNewProjectOpen(true);
            }}
            disabled={busy}
            className="atlas-btn-primary w-full"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M8 3v10M3 8h10" />
            </svg>
            New project
          </button>
        </div>

        {/* Scrollable Navigation + Projects */}
        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <div className="px-2 pb-1.5 text-[11px] font-medium text-[var(--atlas-ink-muted)]">
            Workspace views
          </div>
          <nav aria-label="Workspace sections" className="space-y-0.5">
            {TABS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setTab(t);
                  setSidebarOpen(false);
                  if (t === "Agent API") void loadJobs();
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-[13px] font-medium whitespace-nowrap transition ${
                  tab === t
                    ? "bg-[var(--atlas-accent-soft)] text-[var(--atlas-accent)]"
                    : "text-[var(--atlas-ink-secondary)] hover:bg-[var(--atlas-surface-subtle)] hover:text-[var(--atlas-ink)]"
                }`}
              >
                <span>{t}</span>
              </button>
            ))}
          </nav>

          <div className="mt-6 flex items-center justify-between px-2 pb-1.5">
            <span className="text-[11px] font-medium text-[var(--atlas-ink-muted)]">Projects</span>
            <span className="font-mono-data text-[11px] text-[var(--atlas-ink-muted)]">
              {projects.length}
            </span>
          </div>

          <div className="space-y-0.5">
            {projects.length === 0 && (
              <p className="px-2 py-2 text-xs leading-relaxed text-[var(--atlas-ink-muted)]">
                No workspaces yet. Load the demo to explore immediately.
              </p>
            )}
            {projects.map((p) => (
              <div
                key={p.id}
                className={`group flex items-center gap-1 rounded-md px-1.5 py-1 transition ${
                  selectedId === p.id
                    ? "bg-[var(--atlas-surface-subtle)] text-[var(--atlas-ink)]"
                    : "text-[var(--atlas-ink-secondary)] hover:bg-[var(--atlas-surface-subtle)]/70"
                }`}
              >
                <button
                  type="button"
                  onClick={() => selectProject(p.id)}
                  className="min-w-0 flex-1 rounded px-1.5 py-1 text-left"
                >
                  <div className="truncate text-[13px] font-medium">{p.name}</div>
                  <div className="truncate text-[11px] text-[var(--atlas-ink-muted)]">{p.domain}</div>
                </button>
                <button
                  type="button"
                  onClick={() => deleteProject(p)}
                  disabled={busy}
                  aria-label={`Delete project ${p.name}`}
                  title="Delete project"
                  className="rounded p-1.5 text-[var(--atlas-ink-muted)] opacity-0 transition hover:text-[var(--atlas-danger)] focus:opacity-100 group-hover:opacity-100"
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.8 9.5h6.4L12 4" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Footer Controls */}
        <div className="border-t border-[var(--atlas-border)] px-3 py-2.5">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={toggleTheme}
              className="atlas-btn-ghost flex-1 justify-start text-xs"
            >
              {darkMode ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                  <circle cx="8" cy="8" r="3" />
                  <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13.5 9.8A5.8 5.8 0 0 1 6.2 2.5a5.8 5.8 0 1 0 7.3 7.3Z" />
                </svg>
              )}
              {darkMode ? "Light mode" : "Dark mode"}
            </button>
            <button
              type="button"
              onClick={() => setApiKeyOpen(true)}
              aria-label="Access key settings"
              title={apiKey ? "Access key configured" : "Configure access key"}
              className="atlas-btn-ghost h-8 w-8 p-0"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="5.5" cy="8" r="2.75" />
                <path d="M8.25 8H14M12 8v2.2M14 8v1.8" />
              </svg>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="lg:pl-[264px]">
        {/* Top Bar (3-zone, single-row, calm) */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-[var(--atlas-border)] bg-[var(--atlas-canvas)]/90 px-4 backdrop-blur-md sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              className="atlas-btn-ghost h-8 w-8 p-0 lg:hidden"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
              </svg>
            </button>
            <div className="flex min-w-0 items-center gap-2 text-xs text-[var(--atlas-ink-muted)]">
              <span className="shrink-0">Projects</span>
              <span aria-hidden="true">/</span>
              <span className="truncate font-medium text-[var(--atlas-ink)]">
                {project ? project.name : "Welcome"}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {project ? (
              <>
                <button type="button" onClick={analyze} disabled={busy} className="atlas-btn-secondary hidden sm:inline-flex">
                  Run analysis
                </button>
                <button type="button" onClick={makeDraft} disabled={busy} className="atlas-btn-primary">
                  Generate draft
                </button>
              </>
            ) : (
              <button type="button" onClick={loadDemo} disabled={busy} className="atlas-btn-secondary">
                Load demo
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto max-w-[1160px] px-4 py-8 sm:px-8 lg:py-10">
          {/* Status / Error Feedback */}
          {error && (
            <div
              role="alert"
              className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--atlas-danger)]/30 bg-[var(--atlas-danger-soft)] px-4 py-3 text-xs text-[var(--atlas-danger)]"
            >
              <span className="min-w-0 break-words whitespace-pre-wrap">{error}</span>
              {isAuthError && (
                <button
                  type="button"
                  onClick={() => setApiKeyOpen(true)}
                  className="atlas-btn-secondary border-[var(--atlas-danger)]/40 py-1 text-xs text-[var(--atlas-danger)]"
                >
                  Enter access key
                </button>
              )}
            </div>
          )}

          {jobInfo && (
            <div className="mb-6 flex items-center justify-between gap-3 rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface)] px-4 py-2.5 text-xs text-[var(--atlas-ink-secondary)]">
              <span className="font-mono-data">{jobInfo}</span>
              <button type="button" onClick={() => setJobInfo("")} className="text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-ink)]">
                Dismiss
              </button>
            </div>
          )}

          {/* Dedicated Full-Page Knowledge Chat (accessible with or without a project) */}
          {tab === "Knowledge Chat" ? (
            <KnowledgeChatbot
              mode="page"
              activeProject={project}
              apiKey={apiKey}
              onOpenApiKey={() => setApiKeyOpen(true)}
            />
          ) : !project ? (
            <div className="space-y-12 py-4">
              <section className="max-w-2xl">
                <p className="text-xs font-medium text-[var(--atlas-accent)]">
                  Research intelligence workspace
                </p>
                <h1 className="font-display mt-3 text-4xl font-semibold tracking-tight text-[var(--atlas-ink)] [text-wrap:balance] sm:text-5xl sm:leading-[1.1]">
                  From code repository to defensible paper draft
                </h1>
                <p className="mt-4 max-w-xl text-base leading-7 text-[var(--atlas-ink-secondary)]">
                  Compare research papers against your implementation, surface evidence-backed gaps, check open literature overlap, and export a publication package without fabricated results.
                </p>

                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <button type="button" onClick={() => setNewProjectOpen(true)} disabled={busy} className="atlas-btn-primary px-5 py-2.5 text-sm">
                    Create workspace
                  </button>
                  <button type="button" onClick={() => setTab("Knowledge Chat")} className="atlas-btn-secondary px-5 py-2.5 text-sm">
                    Open knowledge chat
                  </button>
                  <button type="button" onClick={loadDemo} disabled={busy} className="atlas-btn-ghost px-3 py-2.5 text-sm">
                    Load demo project
                  </button>
                  <button type="button" onClick={runDemo} disabled={busy} className="atlas-btn-ghost px-3 py-2.5 text-sm">
                    Inspect Cora demo
                  </button>
                </div>
              </section>

              <section className="atlas-surface rounded-xl p-6 sm:p-7">
                <label htmlFor="quick-repo-input" className="block text-sm font-semibold text-[var(--atlas-ink)]">
                  Start directly from a public GitHub repository
                </label>
                <p className="mt-1 text-xs text-[var(--atlas-ink-muted)]">
                  ATLAS reads repository structure and code statically, infers a research query, and checks OpenAlex, arXiv, Crossref, and recent news.
                </p>
                <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                  <input
                    id="quick-repo-input"
                    value={quickRepoUrl}
                    onChange={(e) => setQuickRepoUrl(e.target.value)}
                    placeholder="https://github.com/owner/repo"
                    className="atlas-input font-mono-data flex-1 text-xs"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") quickAnalyzeRepo();
                    }}
                  />
                  <button
                    type="button"
                    onClick={quickAnalyzeRepo}
                    disabled={busy || !quickRepoUrl.trim()}
                    className="atlas-btn-primary px-5"
                  >
                    Analyze repository
                  </button>
                </div>
              </section>

              <section className="grid gap-8 border-t border-[var(--atlas-border)] pt-8 md:grid-cols-3">
                {[
                  [
                    "01.",
                    "Ground in primary sources",
                    "Upload PDFs, import arXiv or DOI references, and inspect a public GitHub repository or ZIP archive.",
                  ],
                  [
                    "02.",
                    "Audit alignment and novelty",
                    "Map claims to code locators, prioritize missing experiments, and check lexical overlap against open literature.",
                  ],
                  [
                    "03.",
                    "Export an honest draft",
                    "Record review decisions, attach measured CSV/JSON results, and export Markdown, LaTeX, BibTeX, DOCX, or ZIP.",
                  ],
                ].map(([num, title, desc]) => (
                  <div key={num}>
                    <span className="font-mono-data text-xs text-[var(--atlas-ink-muted)]">{num}</span>
                    <h2 className="font-display mt-2 text-lg font-semibold text-[var(--atlas-ink)]">{title}</h2>
                    <p className="mt-2 text-sm leading-relaxed text-[var(--atlas-ink-secondary)]">{desc}</p>
                  </div>
                ))}
              </section>
            </div>
          ) : (
            <div className="space-y-8">
              {/* Project Header Masthead */}
              <header className="border-b border-[var(--atlas-border)] pb-7">
                <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs text-[var(--atlas-ink-muted)]">
                      {project.domain}
                      {project.target_venue ? ` · ${project.target_venue}` : ""}
                      {analysis?.analysis_engine ? ` · ${analysis.analysis_engine} engine` : ""}
                      {status !== "Ready" ? ` · ${status}` : ""}
                    </p>
                    <h1 className="font-display mt-1.5 text-3xl font-semibold tracking-tight text-[var(--atlas-ink)] [text-wrap:balance]">
                      {project.name}
                    </h1>
                    {project.research_question && (
                      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--atlas-ink-secondary)]">
                        {project.research_question}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditProjectOpen(true)}
                      disabled={busy}
                      className="atlas-btn-ghost text-xs"
                    >
                      Edit details
                    </button>
                    <button type="button" onClick={analyze} disabled={busy} className="atlas-btn-secondary sm:hidden">
                      Run analysis
                    </button>
                    <button type="button" onClick={analyzeAsync} disabled={busy} className="atlas-btn-ghost text-xs">
                      Queue async job
                    </button>
                  </div>
                </div>

                {/* Flat 4-metric KPI strip with hairline dividers */}
                <dl className="mt-7 grid grid-cols-2 gap-y-5 border-t border-[var(--atlas-border)] pt-5 sm:grid-cols-4 sm:divide-x sm:divide-[var(--atlas-border)]">
                  {stats.map(([label, value], i) => (
                    <div key={String(label)} className={i > 0 ? "sm:pl-6" : ""}>
                      <dt className="text-xs text-[var(--atlas-ink-muted)]">{label}</dt>
                      <dd className="font-mono-data mt-1 text-2xl font-semibold text-[var(--atlas-ink)]">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>

                {/* Readiness Line */}
                {readiness && (
                  <div className="mt-6 flex flex-col gap-2.5 border-t border-[var(--atlas-border)] pt-5 md:flex-row md:items-center md:justify-between">
                    <div className="text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">
                      <span className="font-semibold text-[var(--atlas-ink)]">
                        Publication readiness: {readiness.label}
                      </span>{" "}
                      <span className="font-mono-data text-[var(--atlas-accent)]">
                        {readiness.score}/100
                      </span>
                      <span className="mx-2 text-[var(--atlas-border-strong)]">·</span>
                      <span>
                        Alignment <span className="font-mono-data">{readiness.breakdown.paper_alignment}%</span>
                        {" · "}Repo maturity <span className="font-mono-data">{readiness.breakdown.repo_maturity}%</span>
                        {" · "}Evidence <span className="font-mono-data">{readiness.breakdown.evidence_density}%</span>
                      </span>
                      {summary && (
                        <span className="block pt-1 text-[var(--atlas-ink-muted)]">
                          Implemented {summary.implemented} · Partial {summary.partial} · Missing {summary.missing} · Different {summary.different ?? 0} · Unclear {summary.unclear} · {summary.evidence_count} evidence items
                        </span>
                      )}
                      <span className="block pt-0.5 text-[11px] text-[var(--atlas-ink-muted)]">
                        {readiness.note}
                      </span>
                    </div>
                    <div
                      className="h-1.5 w-full shrink-0 overflow-hidden rounded-full bg-[var(--atlas-surface-subtle)] md:w-48"
                      role="progressbar"
                      aria-valuenow={readiness.score}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="Publication readiness score"
                    >
                      <div
                        className="h-full rounded-full bg-[var(--atlas-accent)] transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(0, readiness.score))}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* 4-Step Research Workflow Strip */}
                <nav
                  aria-label="Research workflow"
                  className="mt-6 grid grid-cols-2 gap-3 border-t border-[var(--atlas-border)] pt-5 lg:grid-cols-4"
                >
                  {(
                    [
                      {
                        num: "01",
                        label: "Connect repository",
                        done: Boolean(project.repo_analysis),
                        meta: project.repo_analysis ? `${project.repo_analysis.file_count} files scanned` : "GitHub URL or ZIP",
                        action: () => {
                          setTab("Overview");
                          window.setTimeout(() => document.getElementById("sources-heading")?.scrollIntoView({ behavior: "smooth" }), 30);
                        },
                      },
                      {
                        num: "02",
                        label: "Add papers",
                        done: (project.papers?.length ?? 0) > 0,
                        meta: (project.papers?.length ?? 0) > 0 ? `${project.papers.length} paper(s) loaded` : "PDF, arXiv, DOI, or text",
                        action: () => {
                          setTab("Overview");
                          window.setTimeout(() => document.getElementById("sources-heading")?.scrollIntoView({ behavior: "smooth" }), 30);
                        },
                      },
                      {
                        num: "03",
                        label: "Review evidence",
                        done: Boolean(analysis),
                        meta: analysis ? `${summary?.evidence_count ?? 0} citations traced` : "Run analysis to compare",
                        action: () => {
                          if (analysis) {
                            setTab("Overview");
                            window.setTimeout(() => document.getElementById("alignment-heading")?.scrollIntoView({ behavior: "smooth" }), 30);
                          } else {
                            analyze();
                          }
                        },
                      },
                      {
                        num: "04",
                        label: "Plan publication",
                        done: Boolean(project.paper_draft || (project.measured_results?.length ?? 0) > 0),
                        meta: project.paper_draft ? "Draft ready for edits" : "Results & export package",
                        action: () => setTab("Exports & Sharing"),
                      },
                    ] as const
                  ).map((step) => (
                    <button
                      key={step.num}
                      type="button"
                      onClick={step.action}
                      className="rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface)] px-3.5 py-2.5 text-left transition hover:border-[var(--atlas-border-strong)] hover:bg-[var(--atlas-surface-subtle)]"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono-data text-[var(--atlas-ink-muted)]">{step.num}</span>
                        <span className={step.done ? "font-medium text-[var(--atlas-positive)]" : "text-[var(--atlas-ink-muted)]"}>
                          {step.done ? "Done" : "Pending"}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-[var(--atlas-ink)]">{step.label}</div>
                      <div className="mt-0.5 truncate text-[11px] text-[var(--atlas-ink-muted)]">{step.meta}</div>
                    </button>
                  ))}
                </nav>
              </header>

              {/* Active View */}
              {tab === "Overview" && (
                <OverviewTab
                  project={project}
                  analysis={analysis}
                  caps={caps}
                  busy={busy}
                  draftMd={draftMd}
                  useOcr={useOcr}
                  useLlm={useLlm}
                  setUseOcr={setUseOcr}
                  setUseLlm={setUseLlm}
                  onAddPaperText={addPaperText}
                  onUploadPdfs={uploadPdfs}
                  onDeletePaper={deletePaper}
                  onConnectRepo={connectRepo}
                  onUploadZip={uploadZip}
                  onAddReview={addReview}
                  onDownloadExport={downloadExport}
                  onGenerateDraft={makeDraft}
                  onOpenDraftEditor={() => {
                    if (!draftMd) makeDraft();
                    setTab("Exports & Sharing");
                  }}
                  onOpenLiterature={() => setTab("Literature & Results")}
                />
              )}

              {tab === "Evidence & Reviews" && (
                <EvidenceReviewsTab
                  project={project}
                  busy={busy}
                  evidenceQuery={evidenceQuery}
                  evidenceKind={evidenceKind}
                  evidenceItems={evidenceItems}
                  setEvidenceQuery={setEvidenceQuery}
                  setEvidenceKind={setEvidenceKind}
                  onInspectEvidence={inspectEvidence}
                  onDeleteReview={deleteReview}
                />
              )}

              {tab === "Literature & Results" && (
                <LiteratureResultsTab
                  project={project}
                  busy={busy}
                  literatureQuery={literatureQuery}
                  literatureAsync={literatureAsync}
                  resultsFile={resultsFile}
                  resultsJson={resultsJson}
                  demoResult={demoResult}
                  setLiteratureQuery={setLiteratureQuery}
                  setLiteratureAsync={setLiteratureAsync}
                  setResultsFile={setResultsFile}
                  setResultsJson={setResultsJson}
                  onRunLiteratureCheck={runLiteratureCheck}
                  onUploadResults={uploadResults}
                  onDeleteResult={deleteResult}
                />
              )}

              {tab === "Exports & Sharing" && (
                <ExportsSharingTab
                  caps={caps}
                  busy={busy}
                  draftMd={draftMd}
                  bibTxt={bibTxt}
                  latexTemplate={latexTemplate}
                  setLatexTemplate={setLatexTemplate}
                  setDraftMd={setDraftMd}
                  shareUrl={shareUrl}
                  shareJsonUrl={shareJsonUrl}
                  onGenerateDraft={makeDraft}
                  onSaveDraft={saveDraft}
                  onResetDraft={resetDraft}
                  onRewriteSection={rewriteDraftSection}
                  onDownloadExport={downloadExport}
                  onCreateShare={createShare}
                  onDeleteShare={deleteShare}
                />
              )}

              {tab === "Agent API" && (
                <AgentApiTab
                  apiBase={API}
                  busy={busy}
                  agentTask={agentTask}
                  agentOutput={agentOutput}
                  jobs={jobs}
                  setAgentTask={setAgentTask}
                  onInvokeAgent={invokeAgent}
                  onRefreshJobs={refreshJobs}
                  onDeleteJob={deleteJob}
                />
              )}

              {/* Limitations */}
              {analysis?.limitations && analysis.limitations.length > 0 && (
                <footer className="border-t border-[var(--atlas-border)] pt-6">
                  <h2 className="text-xs font-semibold text-[var(--atlas-ink-muted)]">
                    Methodological notes and limitations
                  </h2>
                  <ul className="mt-2 space-y-1 text-xs leading-relaxed text-[var(--atlas-ink-muted)]">
                    {analysis.limitations.map((l, i) => (
                      <li key={i}>— {l}</li>
                    ))}
                  </ul>
                </footer>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Floating Ask ATLAS trigger (hidden when full-page chat or drawer is open) */}
      {tab !== "Knowledge Chat" && !chatDrawerOpen && (
        <button
          type="button"
          onClick={() => setChatDrawerOpen(true)}
          aria-label="Open ATLAS Knowledge Chatbot"
          className="atlas-btn-primary fixed right-5 bottom-5 z-30 rounded-full px-4 py-2.5 text-sm shadow-lg"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 3.5h11a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H6.5l-3.5 2.5V11.5h-.5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z" />
          </svg>
          Ask ATLAS
        </button>
      )}

      {/* Slide-over All-Knowledge Chatbot Drawer */}
      {chatDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="absolute inset-0 bg-black/35"
            onClick={() => setChatDrawerOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full w-full max-w-[460px] border-l border-[var(--atlas-border)] bg-[var(--atlas-surface)] shadow-2xl">
            <KnowledgeChatbot
              mode="drawer"
              activeProject={project}
              apiKey={apiKey}
              onOpenApiKey={() => setApiKeyOpen(true)}
              onClose={() => setChatDrawerOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Modals */}
      <NewProjectModal
        open={newProjectOpen}
        busy={busy}
        onClose={() => setNewProjectOpen(false)}
        onCreate={createProject}
      />
      {project && (
        <EditProjectModal
          key={`${project.id}-${String(editProjectOpen)}`}
          open={editProjectOpen}
          busy={busy}
          initial={{
            name: project.name,
            domain: project.domain,
            target_venue: project.target_venue,
            research_question: project.research_question,
          }}
          onClose={() => setEditProjectOpen(false)}
          onSave={updateProject}
        />
      )}
      <ApiKeyModal
        key={String(apiKeyOpen)}
        open={apiKeyOpen}
        value={apiKey}
        authRequired={Boolean(caps?.auth_required)}
        onClose={() => setApiKeyOpen(false)}
        onSave={saveApiKey}
      />
      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ""}
        message={confirmState?.message || ""}
        confirmLabel={confirmState?.confirmLabel}
        destructive={confirmState?.destructive}
        busy={busy}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
