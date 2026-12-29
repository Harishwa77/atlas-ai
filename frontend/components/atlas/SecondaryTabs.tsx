"use client";

import type {
  Analysis,
  Capabilities,
  ChatMessage,
  EvidenceItem,
  JobItem,
  LatexTemplate,
  Project,
} from "@/lib/atlas/client-types";
import { DraftWorkspace } from "./DraftWorkspace";
import { MarkdownContent } from "./MarkdownContent";
import { ResultsChart } from "./ResultsChart";

/* ---------------- Evidence & Reviews ---------------- */

type EvidenceTabProps = {
  project: Project;
  busy: boolean;
  evidenceQuery: string;
  evidenceKind: string;
  evidenceItems: EvidenceItem[];
  setEvidenceQuery: (v: string) => void;
  setEvidenceKind: (v: string) => void;
  onInspectEvidence: () => void;
  onDeleteReview: (reviewId: string) => void;
};

export function EvidenceReviewsTab({
  project,
  busy,
  evidenceQuery,
  evidenceKind,
  evidenceItems,
  setEvidenceQuery,
  setEvidenceKind,
  onInspectEvidence,
  onDeleteReview,
}: EvidenceTabProps) {
  return (
    <div className="space-y-8">
      <section className="atlas-surface rounded-xl p-6">
        <div className="border-b border-[var(--atlas-border)] pb-3">
          <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">Evidence inspector</h2>
          <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
            Search and filter every page-level paper quote, code reference, and measured result citation.
          </p>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <input
            value={evidenceQuery}
            onChange={(e) => setEvidenceQuery(e.target.value)}
            placeholder="Search snippets, labels, or locators..."
            className="atlas-input min-w-[220px] flex-1"
            onKeyDown={(e) => {
              if (e.key === "Enter") onInspectEvidence();
            }}
          />
          <input
            value={evidenceKind}
            onChange={(e) => setEvidenceKind(e.target.value)}
            placeholder="Kind (paper_quote, code_ref...)"
            className="atlas-input font-mono-data min-w-[200px] flex-1 text-xs"
          />
          <button type="button" onClick={onInspectEvidence} disabled={busy} className="atlas-btn-primary">
            Inspect evidence
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--atlas-border)] text-[var(--atlas-ink-muted)]">
                <th className="py-2.5 pr-4 font-medium">Source</th>
                <th className="py-2.5 pr-4 font-medium">Kind</th>
                <th className="py-2.5 pr-4 font-medium">Locator</th>
                <th className="py-2.5 pr-4 font-medium">Label</th>
                <th className="py-2.5 font-medium">Snippet</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--atlas-border)]">
              {evidenceItems.map((e, i) => (
                <tr key={`${e.source_id}-${e.locator}-${i}`} className="align-top hover:bg-[var(--atlas-surface-subtle)]/50">
                  <td className="py-3 pr-4 text-[var(--atlas-ink)]">{e.source_title || e.source_type}</td>
                  <td className="py-3 pr-4 font-mono-data text-[var(--atlas-ink-muted)]">{e.kind}</td>
                  <td className="py-3 pr-4 font-mono-data text-[var(--atlas-accent)]">{e.locator}</td>
                  <td className="py-3 pr-4 font-mono-data text-[var(--atlas-ink-secondary)]">{e.label}</td>
                  <td className="max-w-[340px] py-3 leading-relaxed text-[var(--atlas-ink-secondary)]">
                    {e.snippet?.slice(0, 260)}
                  </td>
                </tr>
              ))}
              {evidenceItems.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-sm text-[var(--atlas-ink-muted)]">
                    Select “Inspect evidence” to load citations for this workspace.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="atlas-surface rounded-xl p-6">
        <div className="border-b border-[var(--atlas-border)] pb-3">
          <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">Review decisions</h2>
          <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
            Decisions recorded from gap and novelty reviews in the Overview tab.
          </p>
        </div>

        <div className="mt-2 divide-y divide-[var(--atlas-border)]">
          {(project.reviews || []).map((rev) => (
            <div key={rev.id} className="flex items-start justify-between gap-4 py-3.5 last:pb-0">
              <div className="min-w-0">
                <p className="text-xs text-[var(--atlas-ink-muted)]">
                  <span className="font-semibold capitalize text-[var(--atlas-accent)]">
                    {rev.decision.replace(/_/g, " ")}
                  </span>
                  <span className="mx-1.5 text-[var(--atlas-border-strong)]">·</span>
                  <span className="capitalize">{rev.item_type}</span>
                  <span className="mx-1.5 text-[var(--atlas-border-strong)]">·</span>
                  <span className="font-mono-data">{new Date(rev.created_at).toLocaleString()}</span>
                </p>
                <p className="mt-1 text-sm font-medium text-[var(--atlas-ink)]">{rev.item_key}</p>
              </div>
              <button
                type="button"
                onClick={() => onDeleteReview(rev.id)}
                disabled={busy}
                className="shrink-0 text-xs text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-danger)]"
              >
                Remove
              </button>
            </div>
          ))}
          {(project.reviews || []).length === 0 && (
            <p className="py-6 text-sm text-[var(--atlas-ink-muted)]">
              No review decisions recorded yet.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

/* ---------------- Literature & Results ---------------- */

type LiteratureTabProps = {
  project: Project;
  busy: boolean;
  literatureQuery: string;
  literatureAsync: boolean;
  resultsFile: File | null;
  resultsJson: string;
  demoResult: string;
  setLiteratureQuery: (v: string) => void;
  setLiteratureAsync: (v: boolean) => void;
  setResultsFile: (f: File | null) => void;
  setResultsJson: (v: string) => void;
  onRunLiteratureCheck: () => void;
  onUploadResults: () => void;
  onDeleteResult: (id: string) => void;
};

export function LiteratureResultsTab({
  project,
  busy,
  literatureQuery,
  literatureAsync,
  resultsFile,
  resultsJson,
  demoResult,
  setLiteratureQuery,
  setLiteratureAsync,
  setResultsFile,
  setResultsJson,
  onRunLiteratureCheck,
  onUploadResults,
  onDeleteResult,
}: LiteratureTabProps) {
  const lc = project.literature_check;
  const works = lc?.ranked_works || lc?.works || [];

  return (
    <div className="space-y-8">
      <section className="atlas-surface rounded-xl p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--atlas-border)] pb-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
              Broader literature check
            </h2>
            <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
              Searches OpenAlex open-access works, arXiv, Crossref metadata, and 30-day GDELT news.
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            value={literatureQuery}
            onChange={(e) => setLiteratureQuery(e.target.value)}
            placeholder={project.research_question || "Leave blank to infer query from project and repo"}
            className="atlas-input min-w-[240px] flex-1"
            onKeyDown={(e) => {
              if (e.key === "Enter") onRunLiteratureCheck();
            }}
          />
          <label className="flex items-center gap-1.5 px-2 text-xs text-[var(--atlas-ink-secondary)]">
            <input
              type="checkbox"
              checked={literatureAsync}
              onChange={(e) => setLiteratureAsync(e.target.checked)}
              className="accent-[var(--atlas-accent)]"
            />
            Async job
          </label>
          <button type="button" onClick={onRunLiteratureCheck} disabled={busy} className="atlas-btn-primary">
            Run check
          </button>
        </div>

        {lc && (
          <div className="mt-5 space-y-5">
            <p className="text-xs text-[var(--atlas-ink-muted)]">
              Query: <span className="font-medium text-[var(--atlas-ink)]">{lc.query}</span>
              <span className="mx-1.5">·</span>
              <span className="font-mono-data">{lc.works?.length ?? 0}</span> works
              <span className="mx-1.5">·</span>
              <span className="font-mono-data">{lc.news?.length ?? 0}</span> recent news
              <span className="mx-1.5">·</span>
              Ranking: <span className="font-medium text-[var(--atlas-ink-secondary)]">{lc.overlap_method === "semantic" ? "semantic embeddings" : "lexical overlap"}</span>
              <span className="mx-1.5">·</span>
              {lc.checked_at ? new Date(lc.checked_at).toLocaleString() : "—"}
            </p>

            <div className="divide-y divide-[var(--atlas-border)]">
              {works.map((w, i) => (
                <article key={`${w.title}-${i}`} className="py-3.5 first:pt-1 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--atlas-ink)]">{w.title}</h3>
                    <span className="font-mono-data text-xs">
                      {typeof w.overlap === "number" && (
                        <span
                          className={
                            w.overlap >= 0.35
                              ? "text-[var(--atlas-danger)]"
                              : "text-[var(--atlas-accent)]"
                          }
                        >
                          overlap {w.overlap}
                        </span>
                      )}
                      {typeof w.overlap === "number" && w.source && (
                        <span className="mx-1.5 text-[var(--atlas-border-strong)]">·</span>
                      )}
                      <span className="text-[var(--atlas-ink-muted)]">{w.source}</span>
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--atlas-ink-muted)]">
                    {(w.authors || []).slice(0, 4).join(", ") || "Authors n/a"} · {w.year ?? "?"} · {w.venue || "Venue n/a"}
                  </p>
                  {w.matching_terms && w.matching_terms.length > 0 && (
                    <p className="mt-1 text-xs text-[var(--atlas-ink-secondary)]">
                      Matching terms: {w.matching_terms.join(", ")}
                    </p>
                  )}
                  {(w.open_access_url || w.url) && (
                    <a
                      href={w.open_access_url || w.url || "#"}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-block text-xs font-medium text-[var(--atlas-accent)] hover:underline"
                    >
                      {w.open_access_url ? "Open access copy ↗" : w.doi || w.url}
                    </a>
                  )}
                </article>
              ))}
            </div>

            {(lc.news || []).length > 0 && (
              <div className="border-t border-[var(--atlas-border)] pt-5">
                <h3 className="text-xs font-semibold text-[var(--atlas-ink-secondary)]">
                  Recent research and technology news (30 days)
                </h3>
                <div className="mt-2 divide-y divide-[var(--atlas-border)]">
                  {(lc.news || []).map((item, i) => (
                    <article key={`${item.url}-${i}`} className="py-3 last:pb-0">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm font-medium text-[var(--atlas-accent)] hover:underline"
                      >
                        {item.title}
                      </a>
                      <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
                        {item.domain || item.source || "News"}
                        {item.published_at ? ` · ${item.published_at}` : ""}
                        {item.language ? ` · ${item.language}` : ""}
                      </p>
                    </article>
                  ))}
                </div>
              </div>
            )}

            {!lc.works?.length && !lc.news?.length && (
              <p className="text-sm text-[var(--atlas-ink-muted)]">
                No external results returned. Try a shorter, focused query.
              </p>
            )}
            {(lc.errors || []).length > 0 && (
              <p className="text-xs text-[var(--atlas-warning)]">
                Source notices: {(lc.errors || []).join(" · ")}
              </p>
            )}
          </div>
        )}
      </section>

      <section className="atlas-surface rounded-xl p-6">
        <div className="border-b border-[var(--atlas-border)] pb-3">
          <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
            Measured experiment results
          </h2>
          <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
            Upload CSV or JSON rows from real runs. ATLAS never fabricates experimental metrics.
          </p>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <input
            type="file"
            accept=".csv,.json"
            onChange={(e) => setResultsFile(e.target.files?.[0] || null)}
            className="text-xs text-[var(--atlas-ink-muted)] file:mr-2 file:rounded file:border file:border-[var(--atlas-border)] file:bg-[var(--atlas-surface-subtle)] file:px-2.5 file:py-1.5 file:text-xs file:font-medium file:text-[var(--atlas-ink)]"
          />
          <button type="button" onClick={onUploadResults} disabled={busy} className="atlas-btn-primary">
            Add results{resultsFile ? ` (${resultsFile.name})` : ""}
          </button>
        </div>

        <textarea
          value={resultsJson}
          onChange={(e) => setResultsJson(e.target.value)}
          placeholder='Or paste JSON rows: [{"method":"GCN","dataset":"Cora","accuracy":"81.5"}]'
          className="atlas-input font-mono-data mt-3 h-20 resize-none text-xs"
        />

        <div className="mt-4 divide-y divide-[var(--atlas-border)]">
          {(project.measured_results || []).map((r) => (
            <div key={r.id} className="flex items-start justify-between gap-3 py-3 text-xs last:pb-0">
              <div>
                <p className="font-medium text-[var(--atlas-ink)]">
                  {r.source} <span className="font-mono-data text-[var(--atlas-ink-muted)]">· row {r.row}</span>
                </p>
                <p className="font-mono-data mt-1 text-[var(--atlas-ink-secondary)]">
                  {Object.entries(r.fields)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(" · ")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onDeleteResult(r.id)}
                disabled={busy}
                className="shrink-0 text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-danger)]"
              >
                Remove
              </button>
            </div>
          ))}
          {(project.measured_results || []).length === 0 && (
            <p className="py-5 text-sm text-[var(--atlas-ink-muted)]">
              No measured results uploaded yet.
            </p>
          )}
        </div>
      </section>

      <section className="atlas-surface rounded-xl p-6">
        <div className="border-b border-[var(--atlas-border)] pb-3">
          <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
            Paper-reported vs. measured metrics
          </h2>
          <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
            Grouped bar comparison of numeric values extracted from uploaded papers and your real measured CSV/JSON rows.
          </p>
        </div>
        <div className="mt-4">
          <ResultsChart papers={project.papers || []} measuredResults={project.measured_results || []} />
        </div>
      </section>

      {demoResult && (
        <section className="atlas-surface rounded-xl p-6">
          <h2 className="font-display text-base font-semibold text-[var(--atlas-ink)]">
            Demo experiment status
          </h2>
          <pre className="font-mono-data mt-3 overflow-auto rounded-lg bg-[var(--atlas-surface-subtle)] p-4 text-xs leading-6 text-[var(--atlas-ink)]">
            {demoResult}
          </pre>
        </section>
      )}
    </div>
  );
}

/* ---------------- Exports & Sharing ---------------- */

type ExportsTabProps = {
  caps: Capabilities | null;
  busy: boolean;
  draftMd: string;
  bibTxt: string;
  latexTemplate: LatexTemplate;
  setLatexTemplate: (t: LatexTemplate) => void;
  setDraftMd: (v: string) => void;
  shareUrl: string;
  shareJsonUrl: string;
  onGenerateDraft: () => void;
  onSaveDraft: (markdown: string, template: LatexTemplate) => Promise<void>;
  onResetDraft: () => Promise<void>;
  onRewriteSection: (sectionName: string, content: string, instruction: string) => Promise<string>;
  onDownloadExport: (fmt: string, template?: LatexTemplate) => void;
  onCreateShare: () => void;
  onDeleteShare: () => void;
};

export function ExportsSharingTab({
  caps,
  busy,
  draftMd,
  bibTxt,
  latexTemplate,
  setLatexTemplate,
  setDraftMd,
  shareUrl,
  shareJsonUrl,
  onGenerateDraft,
  onSaveDraft,
  onResetDraft,
  onRewriteSection,
  onDownloadExport,
  onCreateShare,
  onDeleteShare,
}: ExportsTabProps) {
  return (
    <div className="space-y-8">
      <DraftWorkspace
        busy={busy}
        draftMd={draftMd}
        latexTemplate={latexTemplate}
        setLatexTemplate={setLatexTemplate}
        setDraftMd={setDraftMd}
        onGenerateDraft={onGenerateDraft}
        onSaveDraft={onSaveDraft}
        onResetDraft={onResetDraft}
        onRewriteSection={onRewriteSection}
        onDownloadExport={onDownloadExport}
      />

      {bibTxt && (
        <section className="atlas-surface rounded-xl p-6">
          <div className="border-b border-[var(--atlas-border)] pb-3">
            <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
              BibTeX references
            </h2>
            <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
              Collision-safe citation keys matched directly to inline references in your Markdown and LaTeX exports.
            </p>
          </div>
          <pre className="font-mono-data mt-4 max-h-[280px] overflow-auto rounded-lg bg-[var(--atlas-surface-subtle)] p-4 text-xs leading-6 text-[var(--atlas-ink)] whitespace-pre-wrap">
            {bibTxt}
          </pre>
        </section>
      )}

      <section className="atlas-surface rounded-xl p-6">
        <div className="border-b border-[var(--atlas-border)] pb-3">
          <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
            Public read-only report link
          </h2>
          <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
            Generate a clean shareable web report for collaborators plus a raw JSON endpoint for automated reviewers.
          </p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={onCreateShare} disabled={busy} className="atlas-btn-primary">
            {shareUrl ? "Refresh share link" : "Create share link"}
          </button>
          {shareUrl && (
            <button
              type="button"
              onClick={onDeleteShare}
              disabled={busy}
              className="atlas-btn-secondary text-[var(--atlas-danger)]"
            >
              Revoke link
            </button>
          )}
        </div>
        {shareUrl && (
          <div className="mt-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--atlas-surface-subtle)] px-4 py-3 text-xs">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[var(--atlas-ink-muted)]">Web report</div>
                <a
                  href={shareUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all font-mono-data text-[var(--atlas-accent)] hover:underline"
                >
                  {shareUrl}
                </a>
              </div>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(shareUrl)}
                className="atlas-btn-secondary py-1 text-xs"
              >
                Copy link
              </button>
            </div>
            {shareJsonUrl && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--atlas-border)] px-4 py-2.5 text-xs">
                <div className="min-w-0">
                  <span className="text-[11px] text-[var(--atlas-ink-muted)]">JSON API: </span>
                  <a
                    href={shareJsonUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all font-mono-data text-[var(--atlas-ink-secondary)] hover:underline"
                  >
                    {shareJsonUrl}
                  </a>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {caps && (
        <section className="border-t border-[var(--atlas-border)] pt-6">
          <h2 className="text-xs font-semibold text-[var(--atlas-ink-muted)]">
            Active platform capabilities
          </h2>
          <p className="mt-2 text-xs leading-6 text-[var(--atlas-ink-secondary)]">
            {caps.features.map((f) => f.replace(/-/g, " ")).join(" · ")}
          </p>
        </section>
      )}
    </div>
  );
}

/* ---------------- Research Chat ---------------- */

type ChatTabProps = {
  analysis: Analysis | null;
  busy: boolean;
  geminiEnabled: boolean;
  chatMessages: ChatMessage[];
  chatInput: string;
  setChatInput: (v: string) => void;
  onSendChat: (overrideMessage?: string) => void;
  onClearChat: () => void;
};

const STARTER_PROMPTS = [
  "What is already implemented?",
  "What are the most critical missing gaps?",
  "List candidate innovations and how to validate them",
  "How should I structure this for publication?",
];

export function ResearchChatTab({
  analysis,
  busy,
  geminiEnabled,
  chatMessages,
  chatInput,
  setChatInput,
  onSendChat,
  onClearChat,
}: ChatTabProps) {
  return (
    <section className="atlas-surface rounded-xl p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--atlas-border)] pb-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
            Research assistant
          </h2>
          <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
            Grounded strictly in your workspace evidence, papers, repository scan, and roadmap.
          </p>
        </div>
        <span className="text-xs text-[var(--atlas-ink-muted)]">
          {geminiEnabled ? "Gemini connected" : "Local evidence mode"}
        </span>
      </div>

      {!analysis && (
        <p className="mt-4 rounded-lg bg-[var(--atlas-surface-subtle)] px-4 py-3 text-xs text-[var(--atlas-warning)]">
          Run project analysis first so answers are anchored to verified paper and repository evidence.
        </p>
      )}

      {analysis && chatMessages.length === 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onSendChat(prompt)}
              disabled={busy}
              className="rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-3 py-1.5 text-left text-xs text-[var(--atlas-ink-secondary)] transition hover:border-[var(--atlas-border-strong)] hover:text-[var(--atlas-ink)]"
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 max-h-[460px] min-h-[200px] space-y-4 overflow-y-auto rounded-lg bg-[var(--atlas-surface-subtle)] p-4">
        {chatMessages.length === 0 && (
          <p className="text-sm text-[var(--atlas-ink-muted)]">
            Ask a question about implementation status, gaps, novelty candidates, or next experiments.
          </p>
        )}
        {chatMessages.map((message, index) => (
          <div
            key={`${message.created_at || "msg"}-${index}`}
            className={`max-w-[88%] rounded-lg px-4 py-3 text-sm leading-relaxed ${
              message.role === "user"
                ? "ml-auto bg-[var(--atlas-accent)] text-[var(--atlas-accent-ink)]"
                : "border border-[var(--atlas-border)] bg-[var(--atlas-surface)] text-[var(--atlas-ink)]"
            }`}
          >
            <div
              className={`mb-1 text-[11px] font-medium ${
                message.role === "user"
                  ? "opacity-80"
                  : "text-[var(--atlas-ink-muted)]"
              }`}
            >
              {message.role === "user" ? "You" : message.provider || "ATLAS"}
            </div>
            {message.role === "assistant" ? (
              <>
                <MarkdownContent content={message.content} />
                {message.sources && message.sources.length > 0 && (
                  <div className="mt-2.5 border-t border-[var(--atlas-border)] pt-2">
                    <div className="mb-1 text-[11px] font-medium text-[var(--atlas-ink-muted)]">
                      Sources
                    </div>
                    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                      {message.sources.map((src) => (
                        <li key={src.url}>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[var(--atlas-accent)] hover:underline"
                          >
                            {src.title || src.url} ↗
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            ) : (
              <div className="whitespace-pre-wrap">{message.content}</div>
            )}
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <textarea
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSendChat();
            }
          }}
          placeholder="Ask about this project… (Enter to send, Shift+Enter for newline)"
          rows={2}
          className="atlas-input min-w-0 flex-1 resize-none"
        />
        <div className="flex gap-2 sm:flex-col">
          <button
            type="button"
            onClick={() => onSendChat()}
            disabled={busy || !analysis || !chatInput.trim()}
            className="atlas-btn-primary"
          >
            Send
          </button>
          <button
            type="button"
            onClick={onClearChat}
            disabled={busy || chatMessages.length === 0}
            className="atlas-btn-ghost text-xs text-[var(--atlas-danger)]"
          >
            Clear history
          </button>
        </div>
      </div>
    </section>
  );
}

/* ---------------- Agent API ---------------- */

type AgentTabProps = {
  apiBase: string;
  busy: boolean;
  agentTask: string;
  agentOutput: string;
  jobs: JobItem[];
  setAgentTask: (v: string) => void;
  onInvokeAgent: () => void;
  onRefreshJobs: () => void;
  onDeleteJob: (jobId: string) => void;
};

export function AgentApiTab({
  apiBase,
  busy,
  agentTask,
  agentOutput,
  jobs,
  setAgentTask,
  onInvokeAgent,
  onRefreshJobs,
  onDeleteJob,
}: AgentTabProps) {
  return (
    <div className="space-y-8">
      <section className="atlas-surface rounded-xl p-6">
        <div className="border-b border-[var(--atlas-border)] pb-3">
          <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
            Agent interoperability
          </h2>
          <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
            Discover ATLAS via standard A2A metadata endpoints or invoke structured tasks programmatically.
          </p>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <a href={`${apiBase}/.well-known/agent-card.json`} target="_blank" rel="noreferrer" className="atlas-btn-secondary text-xs">
            Agent card ↗
          </a>
          <a href={`${apiBase}/agent-manifest.json`} target="_blank" rel="noreferrer" className="atlas-btn-secondary text-xs">
            Manifest ↗
          </a>
          <a href={`${apiBase}/api/v1/capabilities`} target="_blank" rel="noreferrer" className="atlas-btn-secondary text-xs">
            Capabilities JSON ↗
          </a>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[var(--atlas-border)] pt-5">
          <select
            value={agentTask}
            onChange={(e) => setAgentTask(e.target.value)}
            aria-label="Agent task"
            className="atlas-input w-48 font-mono-data text-xs"
          >
            {["status", "summarize", "analyze", "literature-check", "evidence", "draft"].map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <button type="button" onClick={onInvokeAgent} disabled={busy} className="atlas-btn-primary">
            Invoke task
          </button>
        </div>

        {agentOutput && (
          <pre className="font-mono-data mt-4 max-h-[460px] overflow-auto rounded-lg bg-[var(--atlas-surface-subtle)] p-4 text-xs leading-6 text-[var(--atlas-ink)] whitespace-pre-wrap">
            {agentOutput}
          </pre>
        )}
      </section>

      <section className="atlas-surface rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--atlas-border)] pb-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
              Background jobs ({jobs.length})
            </h2>
            <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
              Recent asynchronous analysis and literature check runs.
            </p>
          </div>
          <button type="button" onClick={onRefreshJobs} disabled={busy} className="atlas-btn-secondary py-1.5 text-xs">
            Refresh
          </button>
        </div>

        <div className="mt-2 divide-y divide-[var(--atlas-border)]">
          {jobs.map((job) => (
            <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono-data font-medium text-[var(--atlas-ink)]">{job.id}</span>
                  <span className="text-[var(--atlas-ink-muted)]">{job.kind}</span>
                  <span
                    className={`font-medium ${
                      job.status === "completed"
                        ? "text-[var(--atlas-positive)]"
                        : job.status === "failed"
                        ? "text-[var(--atlas-danger)]"
                        : "text-[var(--atlas-warning)]"
                    }`}
                  >
                    {job.status}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--atlas-ink-muted)]">
                  Updated {new Date(job.updated_at).toLocaleString()}
                  {job.error ? ` · ${job.error}` : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDeleteJob(job.id)}
                disabled={busy}
                className="text-xs text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-danger)]"
              >
                Delete
              </button>
            </div>
          ))}
          {jobs.length === 0 && (
            <p className="py-5 text-sm text-[var(--atlas-ink-muted)]">No background jobs queued yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
