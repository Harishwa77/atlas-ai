"use client";

import { useMemo, useState } from "react";
import type { Analysis, Capabilities, Project } from "@/lib/atlas/client-types";

type OverviewTabProps = {
  project: Project;
  analysis: Analysis | null;
  caps: Capabilities | null;
  busy: boolean;
  draftMd: string;
  useOcr: boolean;
  useLlm: boolean;
  setUseOcr: (v: boolean) => void;
  setUseLlm: (v: boolean) => void;
  onAddPaperText: (input: {
    title: string;
    url: string;
    text: string;
    file: File | null;
  }) => Promise<void>;
  onUploadPdfs: (files: File[]) => Promise<void>;
  onDeletePaper: (paperId: string) => void;
  onConnectRepo: (url: string) => Promise<void>;
  onUploadZip: (file: File) => Promise<void>;
  onAddReview: (itemType: string, itemKey: string, decision: string) => void;
  onDownloadExport: (fmt: string) => void;
  onGenerateDraft: () => void;
  onOpenDraftEditor?: () => void;
  onOpenLiterature?: () => void;
};

function statusTextColor(status: string): string {
  const s = status.toLowerCase();
  if (s.includes("implement") || s === "done") return "text-[var(--atlas-positive)]";
  if (s.includes("partial") || s.includes("different")) return "text-[var(--atlas-warning)]";
  if (s.includes("missing") || s.includes("overlap")) return "text-[var(--atlas-danger)]";
  return "text-[var(--atlas-ink-muted)]";
}

function statusSymbol(status: string): string {
  const s = status.toLowerCase();
  if (s.includes("implement") || s === "done") return "●";
  if (s.includes("partial")) return "◐";
  if (s.includes("different")) return "≠";
  if (s.includes("missing") || s.includes("overlap")) return "○";
  return "–";
}

function priorityColor(p: string): string {
  if (p === "P0") return "text-[var(--atlas-danger)] font-semibold";
  if (p === "P1") return "text-[var(--atlas-warning)] font-semibold";
  return "text-[var(--atlas-ink-muted)] font-medium";
}

export function OverviewTab({
  project,
  analysis,
  caps,
  busy,
  draftMd,
  useOcr,
  useLlm,
  setUseOcr,
  setUseLlm,
  onAddPaperText,
  onUploadPdfs,
  onDeletePaper,
  onConnectRepo,
  onUploadZip,
  onAddReview,
  onDownloadExport,
  onGenerateDraft,
  onOpenDraftEditor,
  onOpenLiterature,
}: OverviewTabProps) {
  const [showTextForm, setShowTextForm] = useState(false);
  const [paperTitle, setPaperTitle] = useState("");
  const [paperUrl, setPaperUrl] = useState("");
  const [paperText, setPaperText] = useState("");
  const [paperFile, setPaperFile] = useState<File | null>(null);
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [repoUrl, setRepoUrl] = useState("");
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [alignFilter, setAlignFilter] = useState<string>("All");
  const [alignQuery, setAlignQuery] = useState("");

  const filteredAlignment = useMemo(() => {
    const rows = analysis?.alignment || [];
    const q = alignQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (alignFilter !== "All" && row.status.toLowerCase() !== alignFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return `${row.paper} ${row.category} ${row.item} ${row.status}`.toLowerCase().includes(q);
    });
  }, [analysis, alignFilter, alignQuery]);

  const submitPaperText = async () => {
    await onAddPaperText({ title: paperTitle, url: paperUrl, text: paperText, file: paperFile });
    setPaperTitle("");
    setPaperUrl("");
    setPaperText("");
    setPaperFile(null);
    setShowTextForm(false);
  };

  const submitPdfs = async () => {
    if (pdfFiles.length === 0) return;
    await onUploadPdfs(pdfFiles);
    setPdfFiles([]);
  };

  const submitRepo = async () => {
    if (!repoUrl.trim()) return;
    await onConnectRepo(repoUrl.trim());
    setRepoUrl("");
  };

  const submitZip = async () => {
    if (!zipFile) return;
    await onUploadZip(zipFile);
    setZipFile(null);
  };

  const renderReviewControls = (itemType: string, key: string) => (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      {(
        [
          ["accept", "Accept"],
          ["needs_evidence", "Needs evidence"],
          ["defer", "Defer"],
          ["reject", "Reject"],
        ] as const
      ).map(([val, label]) => (
        <button
          key={val}
          type="button"
          onClick={() => onAddReview(itemType, key, val)}
          disabled={busy}
          className="rounded border border-[var(--atlas-border)] px-2.5 py-1 text-xs text-[var(--atlas-ink-secondary)] transition hover:border-[var(--atlas-border-strong)] hover:bg-[var(--atlas-surface-subtle)] hover:text-[var(--atlas-ink)] disabled:opacity-45"
        >
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-10">
      {/* Section 1: Sources (Papers & Repository) */}
      <section aria-labelledby="sources-heading" className="grid gap-8 lg:grid-cols-2">
        {/* Papers */}
        <div className="atlas-surface rounded-xl p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--atlas-border)] pb-3">
            <div>
              <h2 id="sources-heading" className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
                Research papers
              </h2>
              <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
                Multi-PDF upload, arXiv URLs, DOIs, or pasted abstracts
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowTextForm((prev) => !prev)}
              className="atlas-btn-ghost text-xs text-[var(--atlas-accent)]"
            >
              {showTextForm ? "Hide text input" : "Add by URL or text"}
            </button>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const picked = Array.from(e.dataTransfer.files || []).filter((f) =>
                f.name.toLowerCase().endsWith(".pdf")
              );
              if (picked.length) setPdfFiles((prev) => [...prev, ...picked]);
            }}
            className={`mt-4 rounded-lg border border-dashed p-5 text-center transition ${
              dragOver
                ? "border-[var(--atlas-accent)] bg-[var(--atlas-accent-soft)]"
                : "border-[var(--atlas-border-strong)] bg-[var(--atlas-surface-subtle)]"
            }`}
          >
            <p className="text-sm font-medium text-[var(--atlas-ink)]">Drop PDF papers here</p>
            <p className="mt-1 text-xs text-[var(--atlas-ink-muted)]">
              Up to 25 MB per file · page-level citations and arXiv/DOI detection
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-4">
              <label className="atlas-btn-secondary cursor-pointer">
                Choose PDF files
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => setPdfFiles(Array.from(e.target.files || []))}
                />
              </label>
              <label className="flex items-center gap-1.5 text-xs text-[var(--atlas-ink-secondary)]">
                <input
                  type="checkbox"
                  checked={useLlm}
                  onChange={(e) => setUseLlm(e.target.checked)}
                  className="accent-[var(--atlas-accent)]"
                />
                LLM extraction
              </label>
              <label className="flex items-center gap-1.5 text-xs text-[var(--atlas-ink-secondary)]">
                <input
                  type="checkbox"
                  checked={useOcr}
                  onChange={(e) => setUseOcr(e.target.checked)}
                  disabled={!caps?.ocr.available}
                  className="accent-[var(--atlas-accent)]"
                />
                {caps?.ocr.available ? "Scanned PDF OCR" : "Scanned PDF OCR (API key needed)"}
              </label>
            </div>

            {!caps?.ocr.available && (
              <p className="mx-auto mt-3 max-w-xl text-xs text-[var(--atlas-ink-muted)]">
                {caps?.ocr.setup_hint || "Add GEMINI_API_KEY to frontend/.env.local and restart the app. Then enable scanned PDF OCR before uploading."}
              </p>
            )}

            {pdfFiles.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-[var(--atlas-border)] pt-3 text-left">
                {pdfFiles.map((f, i) => (
                  <div
                    key={`${f.name}-${i}`}
                    className="flex items-center justify-between gap-2 text-xs text-[var(--atlas-ink-secondary)]"
                  >
                    <span className="truncate font-mono-data">
                      {f.name} · {(f.size / 1024).toFixed(0)} KB
                    </span>
                    <button
                      type="button"
                      onClick={() => setPdfFiles((prev) => prev.filter((_, j) => j !== i))}
                      className="text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-danger)]"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => void submitPdfs()}
                  disabled={busy}
                  className="atlas-btn-primary mt-2 w-full"
                >
                  Upload and analyze {pdfFiles.length} PDF{pdfFiles.length === 1 ? "" : "s"}
                </button>
              </div>
            )}
          </div>

          {showTextForm && (
            <div className="mt-4 space-y-3 border-t border-[var(--atlas-border)] pt-4">
              <input
                value={paperTitle}
                onChange={(e) => setPaperTitle(e.target.value)}
                placeholder="Paper title (optional)"
                className="atlas-input"
              />
              <input
                value={paperUrl}
                onChange={(e) => setPaperUrl(e.target.value)}
                placeholder="arXiv URL, DOI, or link"
                className="atlas-input font-mono-data text-xs"
              />
              <textarea
                value={paperText}
                onChange={(e) => setPaperText(e.target.value)}
                placeholder="Paste abstract, key claims, methods, or results..."
                className="atlas-input h-24 resize-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="file"
                  accept=".txt,.md"
                  onChange={(e) => setPaperFile(e.target.files?.[0] || null)}
                  className="max-w-[240px] text-xs text-[var(--atlas-ink-muted)] file:mr-2 file:rounded file:border file:border-[var(--atlas-border)] file:bg-[var(--atlas-surface-subtle)] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[var(--atlas-ink)]"
                />
                <button
                  type="button"
                  onClick={() => void submitPaperText()}
                  disabled={busy}
                  className="atlas-btn-primary"
                >
                  Add paper
                </button>
              </div>
            </div>
          )}

          <div className="mt-5 divide-y divide-[var(--atlas-border)]">
            {(project.papers || []).map((p) => (
              <article key={p.id} className="py-3.5 first:pt-1 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[var(--atlas-ink)]">{p.title}</h3>
                    <p className="mt-0.5 truncate font-mono-data text-xs text-[var(--atlas-ink-muted)]">
                      {p.url || p.doi || "Uploaded or pasted text"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeletePaper(p.id)}
                    disabled={busy}
                    className="shrink-0 text-xs text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-danger)]"
                  >
                    Remove
                  </button>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">
                  Methods: {(p.summary?.methods || []).join(", ") || "—"}
                  <span className="mx-1.5 text-[var(--atlas-border-strong)]">·</span>
                  Datasets: {(p.summary?.datasets || []).join(", ") || "—"}
                  <span className="mx-1.5 text-[var(--atlas-border-strong)]">·</span>
                  Metrics: {(p.summary?.metrics || []).join(", ") || "—"}
                </p>
                {p.pdf && (
                  <p className="mt-1 font-mono-data text-[11px] text-[var(--atlas-ink-muted)]">
                    PDF {p.pdf.extracted_pages}/{p.pdf.total_pages} pages · {p.pdf.char_count ?? 0} chars · {p.summary?.sections?.length ?? 0} sections · {p.pdf.engine}
                    {p.pdf.ocr_used ? " (OCR)" : ""}
                  </p>
                )}
                {(p.summary?.reported_results?.length ?? 0) > 0 && (
                  <p className="mt-1 font-mono-data text-[11px] text-[var(--atlas-ink-secondary)]">
                    Reported: {p.summary?.reported_results?.slice(0, 4).map((r) => `${r.metric} ${r.value}`).join(" · ")}
                  </p>
                )}
                {p.analysis_note && (
                  <p className="mt-1.5 text-xs text-[var(--atlas-warning)]">{p.analysis_note}</p>
                )}
              </article>
            ))}
            {(!project.papers || project.papers.length === 0) && (
              <p className="py-5 text-sm text-[var(--atlas-ink-muted)]">
                No papers added yet. Drop PDFs above or add one by URL or abstract.
              </p>
            )}
          </div>
        </div>

        {/* Code Repository */}
        <div className="atlas-surface rounded-xl p-6">
          <div className="border-b border-[var(--atlas-border)] pb-3">
            <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">Code repository</h2>
            <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
              Public GitHub URL or project ZIP · Static analysis only, repository code is never executed
            </p>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/owner/repo"
              className="atlas-input font-mono-data text-xs"
            />
            <button
              type="button"
              onClick={() => void submitRepo()}
              disabled={busy || !repoUrl.trim()}
              className="atlas-btn-primary"
            >
              Analyze repo
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--atlas-border)] pb-4">
            <input
              type="file"
              accept=".zip,application/zip"
              onChange={(e) => setZipFile(e.target.files?.[0] || null)}
              className="max-w-[260px] text-xs text-[var(--atlas-ink-muted)] file:mr-2 file:rounded file:border file:border-[var(--atlas-border)] file:bg-[var(--atlas-surface-subtle)] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[var(--atlas-ink)]"
            />
            {zipFile && (
              <button
                type="button"
                onClick={() => void submitZip()}
                disabled={busy}
                className="atlas-btn-secondary"
              >
                Analyze ZIP archive
              </button>
            )}
          </div>

          {project.repo_analysis ? (
            <div className="mt-4 space-y-4">
              <div>
                <p className="break-all font-mono-data text-xs font-medium text-[var(--atlas-ink)]">
                  {project.repo_analysis.repo_url}
                </p>
                <p className="mt-1 font-mono-data text-xs text-[var(--atlas-ink-muted)]">
                  Commit {project.repo_analysis.commit_hash || "—"} · {project.repo_analysis.file_count} files ·{" "}
                  {project.repo_analysis.languages.slice(0, 6).join(", ") || "No languages detected"}
                </p>
              </div>

              {project.repo_analysis.research_summary && (
                <p className="text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">
                  {project.repo_analysis.research_summary}
                </p>
              )}

              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-3 py-2">
                  <dt className="text-[10px] uppercase tracking-wide text-[var(--atlas-ink-muted)]">Branch</dt>
                  <dd className="mt-0.5 truncate text-sm font-semibold text-[var(--atlas-ink)]">{project.repo_analysis.default_branch || "Unknown"}</dd>
                </div>
                <div className="rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-3 py-2">
                  <dt className="text-[10px] uppercase tracking-wide text-[var(--atlas-ink-muted)]">Stars</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-[var(--atlas-ink)]">{project.repo_analysis.stars?.toLocaleString() ?? "Unknown"}</dd>
                </div>
                <div className="rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-3 py-2">
                  <dt className="text-[10px] uppercase tracking-wide text-[var(--atlas-ink-muted)]">License</dt>
                  <dd className="mt-0.5 truncate text-sm font-semibold text-[var(--atlas-ink)]">{project.repo_analysis.license || "Not detected"}</dd>
                </div>
                <div className="rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-3 py-2">
                  <dt className="text-[10px] uppercase tracking-wide text-[var(--atlas-ink-muted)]">Files reviewed</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-[var(--atlas-ink)]">{project.repo_analysis.scan?.files_read ?? "Unknown"} / {project.repo_analysis.scan?.text_candidate_count ?? "Unknown"}</dd>
                </div>
              </dl>

              {project.repo_analysis.technology_stack?.length ? (
                <div>
                  <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--atlas-ink-muted)]">Detected stack and dependencies</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {project.repo_analysis.technology_stack.map((item) => (
                      <span key={item} className="rounded-md border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-2 py-1 text-[10px] text-[var(--atlas-ink-secondary)]">{item}</span>
                    ))}
                  </div>
                </div>
              ) : null}

              {project.repo_analysis.topics?.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {project.repo_analysis.topics.map((topic) => (
                    <span key={topic} className="rounded-full border border-[var(--atlas-border)] px-2 py-0.5 text-[10px] text-[var(--atlas-ink-muted)]">#{topic}</span>
                  ))}
                </div>
              ) : null}

              {project.repo_analysis.readme_sections?.length ? (
                <p className="text-[11px] leading-relaxed text-[var(--atlas-ink-muted)]">
                  README sections: {project.repo_analysis.readme_sections.slice(0, 8).join(" · ")}
                </p>
              ) : null}

              {project.repo_analysis.files_by_extension && Object.keys(project.repo_analysis.files_by_extension).length > 0 ? (
                <div className="text-[11px] text-[var(--atlas-ink-muted)]">
                  File types: {Object.entries(project.repo_analysis.files_by_extension).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([ext, count]) => `${ext} ${count}`).join(" · ")}
                </div>
              ) : null}

              {project.repo_analysis.top_level_structure?.length ? (
                <div className="border-t border-[var(--atlas-border)] pt-3">
                  <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--atlas-ink-muted)]">Repository structure</h4>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {project.repo_analysis.top_level_structure.map((item) => (
                      <div key={item.name} className="flex items-center justify-between gap-3 rounded-md bg-[var(--atlas-surface-subtle)] px-2.5 py-2 text-xs">
                        <span className="min-w-0 truncate font-mono-data text-[var(--atlas-ink)]">{item.name}</span>
                        <span className="shrink-0 text-[var(--atlas-ink-muted)]">{item.role} · {item.file_count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {project.repo_analysis.entrypoints?.length ? (
                <div className="border-t border-[var(--atlas-border)] pt-3">
                  <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--atlas-ink-muted)]">Likely entry points</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {project.repo_analysis.entrypoints.slice(0, 12).map((file) => (
                      <code key={file} className="rounded-md border border-[var(--atlas-border)] px-2 py-1 text-[10px] text-[var(--atlas-ink-secondary)]">{file}</code>
                    ))}
                  </div>
                </div>
              ) : null}

              {project.repo_analysis.key_files?.length ? (
                <div className="border-t border-[var(--atlas-border)] pt-3">
                  <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--atlas-ink-muted)]">Important project files</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {project.repo_analysis.key_files.slice(0, 16).map((file) => (
                      <code key={file} className="rounded-md border border-[var(--atlas-border)] px-2 py-1 text-[10px] text-[var(--atlas-ink-secondary)]">{file}</code>
                    ))}
                  </div>
                </div>
              ) : null}

              {project.repo_analysis.inferred_capabilities?.length ? (
                <div className="border-t border-[var(--atlas-border)] pt-3">
                  <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--atlas-ink-muted)]">What the scan found</h4>
                  <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">
                    {project.repo_analysis.inferred_capabilities.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </div>
              ) : null}

              <dl className="grid grid-cols-1 gap-2 border-t border-[var(--atlas-border)] pt-3 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-[var(--atlas-ink-muted)]">Models</dt>
                  <dd className="mt-0.5 font-medium text-[var(--atlas-ink)]">
                    {(project.repo_analysis.detected?.models || []).join(", ") || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--atlas-ink-muted)]">Datasets</dt>
                  <dd className="mt-0.5 font-medium text-[var(--atlas-ink)]">
                    {(project.repo_analysis.detected?.datasets || []).join(", ") || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--atlas-ink-muted)]">Metrics</dt>
                  <dd className="mt-0.5 font-medium text-[var(--atlas-ink)]">
                    {(project.repo_analysis.detected?.metrics || []).join(", ") || "—"}
                  </dd>
                </div>
              </dl>

              <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 border-t border-[var(--atlas-border)] pt-3 text-xs sm:grid-cols-3">
                {Object.entries(project.repo_analysis.signals || {}).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-2 py-0.5">
                    <span className="truncate text-[var(--atlas-ink-secondary)]">
                      {k.replace(/^has_/, "").replace(/_/g, " ")}
                    </span>
                    <span className={`font-mono-data font-medium ${v ? "text-[var(--atlas-positive)]" : "text-[var(--atlas-ink-muted)]"}`}>
                      {v ? "Yes" : "No"}
                    </span>
                  </div>
                ))}
              </div>

              {project.repo_analysis.analysis_note && (
                <p className="text-xs text-[var(--atlas-ink-muted)]">{project.repo_analysis.analysis_note}</p>
              )}
              {project.repo_analysis.scan?.note && (
                <p className="rounded-md bg-[var(--atlas-surface-subtle)] px-3 py-2 text-[11px] leading-relaxed text-[var(--atlas-ink-muted)]">
                  Coverage: {project.repo_analysis.scan.note} The recursive file tree {project.repo_analysis.scan.tree_complete ? "was complete." : "was truncated by GitHub."}
                </p>
              )}
            </div>
          ) : (
            <p className="mt-5 text-sm text-[var(--atlas-ink-muted)]">
              No repository connected yet. ATLAS inspects repository structure and code statically without executing code.
            </p>
          )}
        </div>
      </section>

      {analysis && (
        <>
          {/* Section 2: Repository research assessment */}
          {analysis.project_review && (
            <section aria-labelledby="assessment-heading" className="atlas-surface rounded-xl p-6">
              <div className="border-b border-[var(--atlas-border)] pb-3">
                <h2 id="assessment-heading" className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
                  Repository research assessment
                </h2>
                <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
                  First-pass synthesis from repository evidence and related literature. Contribution ideas are hypotheses to validate.
                </p>
              </div>
              <div className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-2">
                {(
                  [
                    ["Strengths found", analysis.project_review.pros, "text-[var(--atlas-positive)]"],
                    ["Risks to address", analysis.project_review.cons, "text-[var(--atlas-warning)]"],
                    ["Possible innovations", analysis.project_review.possible_innovations, "text-[var(--atlas-accent)]"],
                    ["Publication guidance", analysis.project_review.publication_guidance, "text-[var(--atlas-ink)]"],
                  ] as const
                ).map(([title, items, headingColor]) => (
                  <div key={title}>
                    <h3 className={`text-xs font-semibold ${headingColor}`}>{title}</h3>
                    <ul className="mt-2.5 space-y-2 text-sm leading-relaxed text-[var(--atlas-ink-secondary)]">
                      {items.map((item, i) => (
                        <li key={i} className="flex gap-2.5">
                          <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[var(--atlas-border-strong)]" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              {analysis.project_review.evidence_note && (
                <p className="mt-5 border-t border-[var(--atlas-border)] pt-3 text-xs text-[var(--atlas-ink-muted)]">
                  {analysis.project_review.evidence_note}
                </p>
              )}
            </section>
          )}

          {/* Section 3: Alignment Matrix */}
          <section aria-labelledby="alignment-heading" className="atlas-surface rounded-xl p-6">
            <div className="flex flex-col gap-4 border-b border-[var(--atlas-border)] pb-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h2 id="alignment-heading" className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
                  Paper vs. project alignment
                </h2>
                <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
                  Direct comparison backed by paper quotes and source-file locators.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-[var(--atlas-surface-subtle)] p-1" role="tablist" aria-label="Filter alignment status">
                  {["All", "Implemented", "Partial", "Missing", "Different", "Unclear"].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setAlignFilter(st)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                        alignFilter === st
                          ? "bg-[var(--atlas-surface)] text-[var(--atlas-ink)] shadow-sm"
                          : "text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-ink)]"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                <input
                  value={alignQuery}
                  onChange={(e) => setAlignQuery(e.target.value)}
                  placeholder="Filter items..."
                  aria-label="Filter alignment items"
                  className="atlas-input w-44 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[880px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--atlas-border)] text-[var(--atlas-ink-muted)]">
                    <th className="py-2.5 pr-4 font-medium">Paper</th>
                    <th className="py-2.5 pr-4 font-medium">Category</th>
                    <th className="py-2.5 pr-4 font-medium">Item</th>
                    <th className="py-2.5 pr-4 font-medium">Status</th>
                    <th className="py-2.5 pr-4 font-medium">Paper claim</th>
                    <th className="py-2.5 font-medium">Repository evidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--atlas-border)]">
                  {filteredAlignment.map((row, i) => (
                    <tr key={`${row.paper}-${row.item}-${i}`} className="align-top transition hover:bg-[var(--atlas-surface-subtle)]/55">
                      <td className="max-w-[200px] py-3 pr-4 text-[var(--atlas-ink-secondary)]">{row.paper}</td>
                      <td className="py-3 pr-4 capitalize text-[var(--atlas-ink-muted)]">{row.category}</td>
                      <td className="py-3 pr-4">
                        <div className="font-semibold text-[var(--atlas-ink)]">{row.item}</div>
                        {row.status === "Different" && row.note && (
                          <div className="mt-0.5 max-w-[220px] text-[11px] font-normal leading-snug text-[var(--atlas-warning)]">
                            {row.note}
                          </div>
                        )}
                      </td>
                      <td className={`py-3 pr-4 font-medium whitespace-nowrap ${statusTextColor(row.status)}`}>
                        <span aria-hidden="true" className="mr-1.5">{statusSymbol(row.status)}</span>
                        {row.status}
                      </td>
                      <td className="max-w-[260px] py-3 pr-4 leading-relaxed text-[var(--atlas-ink-secondary)]">
                        {row.paper_evidence?.snippet ? (
                          <>
                            <span className="font-mono-data text-[11px] text-[var(--atlas-ink-muted)]">
                              {row.paper_evidence.locator}
                            </span>
                            {" — "}
                            {row.paper_evidence.snippet.slice(0, 140)}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="max-w-[260px] py-3 leading-relaxed text-[var(--atlas-ink-secondary)]">
                        {row.code_evidence?.locator ? (
                          <>
                            <span className="font-mono-data text-[11px] text-[var(--atlas-accent)]">
                              {row.code_evidence.locator}
                            </span>
                            {" — "}
                            {row.code_evidence.snippet?.slice(0, 120)}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredAlignment.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-sm text-[var(--atlas-ink-muted)]">
                        No alignment rows match the current filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 4: Gaps and Potential Novelty */}
          <section className="grid gap-8 lg:grid-cols-2">
            <div className="atlas-surface rounded-xl p-6">
              <div className="border-b border-[var(--atlas-border)] pb-3">
                <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">Missing gaps</h2>
                <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
                  Prioritized discrepancies to close before submission
                </p>
              </div>
              <div className="mt-2 divide-y divide-[var(--atlas-border)]">
                {analysis.gaps.map((g, i) => (
                  <div key={`${g.title}-${i}`} className="py-4 last:pb-0">
                    <div className="flex items-baseline gap-2.5">
                      <span className={`font-mono-data text-xs ${priorityColor(g.priority)}`}>{g.priority}</span>
                      <h3 className="text-sm font-semibold text-[var(--atlas-ink)]">{g.title}</h3>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">{g.why_it_matters}</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--atlas-accent)]">
                      Next action: {g.suggested_action}
                    </p>
                    {g.evidence && g.evidence.length > 0 && (
                      <p className="mt-1.5 font-mono-data text-[11px] text-[var(--atlas-ink-muted)]">
                        Evidence: {g.evidence.map((e) => e.locator || e.label || e.kind).filter(Boolean).slice(0, 3).join(" · ")}
                      </p>
                    )}
                    {renderReviewControls("gap", g.title)}
                  </div>
                ))}
                {analysis.gaps.length === 0 && (
                  <p className="py-6 text-sm text-[var(--atlas-ink-muted)]">No major gaps detected by heuristics.</p>
                )}
              </div>
            </div>

            <div className="atlas-surface rounded-xl p-6">
              <div className="border-b border-[var(--atlas-border)] pb-3">
                <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
                  Preliminary novelty candidates
                </h2>
                <p className="mt-0.5 text-xs text-[var(--atlas-warning)]">
                  Preliminary &amp; corpus-relative only — requires human review against broader literature and measured experiments.
                </p>
              </div>
              <div className="mt-2 divide-y divide-[var(--atlas-border)]">
                {analysis.novelty_candidates.map((n, i) => (
                  <div key={`${n.title}-${i}`} className="py-4 last:pb-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--atlas-ink)]">{n.title}</h3>
                      <span className="font-mono-data text-[11px] capitalize text-[var(--atlas-ink-muted)]">
                        Preliminary · {n.type}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">{n.description}</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--atlas-ink-muted)]">
                      Validation: {n.validation_needed}
                    </p>
                    {n.evidence && n.evidence.length > 0 && (
                      <p className="mt-1 font-mono-data text-[11px] text-[var(--atlas-ink-muted)]">
                        Evidence: {n.evidence.map((e) => e.locator || e.label || e.kind).filter(Boolean).slice(0, 3).join(" · ")}
                      </p>
                    )}
                    {n.external_literature_checked && (
                      <p
                        className={`mt-1.5 font-mono-data text-[11px] ${
                          (n.external_overlap ?? 0) >= 0.35
                            ? "text-[var(--atlas-danger)]"
                            : "text-[var(--atlas-positive)]"
                        }`}
                      >
                        External overlap {n.external_overlap}
                        {n.closest_external_work ? ` · Closest: ${n.closest_external_work}` : ""}
                      </p>
                    )}
                    {renderReviewControls("novelty", n.title)}
                  </div>
                ))}
                {analysis.novelty_candidates.length === 0 && (
                  <p className="py-6 text-sm text-[var(--atlas-ink-muted)]">No novelty candidates detected yet.</p>
                )}
              </div>
            </div>
          </section>

          {/* Section 5: Research Roadmap */}
          <section aria-labelledby="roadmap-heading" className="atlas-surface rounded-xl p-6">
            <div className="border-b border-[var(--atlas-border)] pb-3">
              <h2 id="roadmap-heading" className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
                Research roadmap
              </h2>
              <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
                Ordered next steps with measurable completion criteria
              </p>
            </div>
            <ol className="mt-2 divide-y divide-[var(--atlas-border)]">
              {analysis.roadmap.map((r) => (
                <li key={r.id} className="grid gap-2 py-3.5 md:grid-cols-[88px_1fr_1fr] md:gap-6">
                  <div className="font-mono-data text-xs">
                    <span className="text-[var(--atlas-ink-muted)]">{r.id}</span>
                    <span className="mx-1.5 text-[var(--atlas-border-strong)]">·</span>
                    <span className={priorityColor(r.priority)}>{r.priority}</span>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-[var(--atlas-ink)]">{r.goal}</p>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">{r.action}</p>
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--atlas-ink-muted)]">
                    <span className="font-medium text-[var(--atlas-ink-secondary)]">Criteria: </span>
                    {r.success_criteria}
                  </p>
                </li>
              ))}
            </ol>
          </section>

          {/* Section 5b: Suggested experiments & Related literature snapshot */}
          <section className="grid gap-8 lg:grid-cols-2">
            <div className="atlas-surface rounded-xl p-6">
              <div className="border-b border-[var(--atlas-border)] pb-3">
                <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
                  Suggested experiments
                </h2>
                <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
                  Evidence-driven experiments to validate claims — no results are invented or simulated.
                </p>
              </div>
              <div className="mt-2 divide-y divide-[var(--atlas-border)]">
                {(analysis.suggested_experiments || []).map((exp, i) => (
                  <article key={`${exp.title}-${i}`} className="py-4 last:pb-0">
                    <div className="flex items-baseline gap-2.5">
                      <span className={`font-mono-data text-xs ${priorityColor(exp.priority)}`}>{exp.priority}</span>
                      <h3 className="text-sm font-semibold text-[var(--atlas-ink)]">{exp.title}</h3>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">
                      {exp.hypothesis}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--atlas-ink-muted)]">
                      <span className="font-medium text-[var(--atlas-ink-secondary)]">Protocol: </span>
                      {exp.setup}
                    </p>
                    <p className="mt-1 font-mono-data text-[11px] text-[var(--atlas-ink-muted)]">
                      Metrics: {exp.metrics.join(", ")} · Basis: {exp.basis}
                    </p>
                  </article>
                ))}
                {(!analysis.suggested_experiments || analysis.suggested_experiments.length === 0) && (
                  <p className="py-6 text-sm text-[var(--atlas-ink-muted)]">
                    Run analysis after connecting a repository or paper to generate experiment plans.
                  </p>
                )}
              </div>
            </div>

            <div className="atlas-surface rounded-xl p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--atlas-border)] pb-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
                    Related literature
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
                    External works checked via OpenAlex, arXiv, and Crossref
                  </p>
                </div>
                {onOpenLiterature && (
                  <button
                    type="button"
                    onClick={onOpenLiterature}
                    className="atlas-btn-ghost text-xs text-[var(--atlas-accent)]"
                  >
                    Open full view
                  </button>
                )}
              </div>
              {project.literature_check && (project.literature_check.ranked_works || project.literature_check.works || []).length > 0 ? (
                <div className="mt-2 divide-y divide-[var(--atlas-border)]">
                  {(project.literature_check.ranked_works || project.literature_check.works || []).slice(0, 5).map((w, i) => (
                    <article key={`${w.title}-${i}`} className="py-3 last:pb-0">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-sm font-medium text-[var(--atlas-ink)]">{w.title}</h3>
                        {typeof w.overlap === "number" && (
                          <span className="font-mono-data shrink-0 text-[11px] text-[var(--atlas-ink-muted)]">
                            {w.overlap} overlap
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
                        {w.year ?? "?"} · {w.source || "literature"}
                        {w.venue ? ` · ${w.venue}` : ""}
                      </p>
                      {(w.open_access_url || w.url) && (
                        <a
                          href={w.open_access_url || w.url || "#"}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-block text-xs font-medium text-[var(--atlas-accent)] hover:underline"
                        >
                          View work ↗
                        </a>
                      )}
                    </article>
                  ))}
                </div>
              ) : (
                <div className="py-6">
                  <p className="text-sm text-[var(--atlas-ink-muted)]">
                    No broader literature check recorded yet. Run one in Literature &amp; Results to compare novelty candidates against published work.
                  </p>
                  {onOpenLiterature && (
                    <button type="button" onClick={onOpenLiterature} className="atlas-btn-secondary mt-3 text-xs">
                      Run literature check
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Section 6: Agent trace (compact ledger) */}
          {analysis.agent_trace && analysis.agent_trace.length > 0 && (
            <section aria-labelledby="trace-heading" className="border-t border-[var(--atlas-border)] pt-6">
              <h2 id="trace-heading" className="text-xs font-semibold text-[var(--atlas-ink-muted)]">
                Analysis pipeline record
              </h2>
              <div className="mt-3 grid gap-x-8 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {analysis.agent_trace.map((s, i) => (
                  <div key={`${s.agent}-${i}`} className="border-b border-[var(--atlas-border)] pb-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--atlas-ink)]">{s.agent}</span>
                      <span className={`font-mono-data text-[11px] ${statusTextColor(s.status)}`}>{s.status}</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--atlas-ink-muted)]">{s.message}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {/* Section 7: Paper draft preview */}
      <section aria-labelledby="draft-heading" className="atlas-surface rounded-xl p-6">
        <div className="flex flex-col gap-4 border-b border-[var(--atlas-border)] pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="draft-heading" className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
              Paper draft package
            </h2>
            <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
              Evidence-grounded draft with explicit TODOs where measured results are missing.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenDraftEditor && (
              <button
                type="button"
                onClick={onOpenDraftEditor}
                className="atlas-btn-secondary px-3 py-1.5 text-xs text-[var(--atlas-accent)]"
              >
                Open editor
              </button>
            )}
            {(["md", "tex", "bib", "docx"] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => onDownloadExport(fmt)}
                disabled={busy}
                className="atlas-btn-secondary font-mono-data px-3 py-1.5 text-xs"
              >
                .{fmt}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onDownloadExport("zip")}
              disabled={busy}
              className="atlas-btn-primary px-3.5 py-1.5 text-xs"
            >
              Download ZIP
            </button>
          </div>
        </div>
        {draftMd ? (
          <pre className="font-mono-data mt-4 max-h-[380px] overflow-auto rounded-lg bg-[var(--atlas-surface-subtle)] p-4 text-xs leading-6 text-[var(--atlas-ink)] whitespace-pre-wrap">
            {draftMd}
          </pre>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4 py-6">
            <p className="text-sm text-[var(--atlas-ink-muted)]">
              Generate a structured draft to preview the Markdown output and BibTeX references here.
            </p>
            <button type="button" onClick={onGenerateDraft} disabled={busy} className="atlas-btn-secondary">
              Generate draft
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
