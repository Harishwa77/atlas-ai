"use client";

import { useState } from "react";
import type { LatexTemplate } from "@/lib/atlas/client-types";
import { MarkdownContent } from "./MarkdownContent";

type DraftWorkspaceProps = {
  busy: boolean;
  draftMd: string;
  latexTemplate: LatexTemplate;
  setLatexTemplate: (t: LatexTemplate) => void;
  setDraftMd: (v: string) => void;
  onGenerateDraft: () => void;
  onSaveDraft: (markdown: string, template: LatexTemplate) => Promise<void>;
  onResetDraft: () => Promise<void>;
  onRewriteSection: (sectionName: string, content: string, instruction: string) => Promise<string>;
  onDownloadExport: (fmt: string, template?: LatexTemplate) => void;
};

const TEMPLATE_OPTIONS: { value: LatexTemplate; label: string; hint: string }[] = [
  { value: "article", label: "Standard article", hint: "Clean single-column preprint" },
  { value: "neurips", label: "NeurIPS", hint: "booktabs + unsrtnat + style stub" },
  { value: "acl", label: "ACL", hint: "times + acl_natbib + style stub" },
  { value: "ieee", label: "IEEEtran", hint: "Conference two-column class" },
];

const REWRITE_SECTIONS = [
  "Abstract",
  "Introduction",
  "Related Work",
  "Method / Project Evidence",
  "Limitations",
  "Full Draft",
];

function extractSectionBlock(markdown: string, heading: string): { start: number; end: number; body: string } | null {
  if (heading === "Full Draft") {
    return { start: 0, end: markdown.length, body: markdown };
  }
  const rx = new RegExp(`^##\\s+${heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.*$`, "m");
  const match = rx.exec(markdown);
  if (!match) return null;
  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const nextHeading = rest.match(/^##\s+/m);
  const end = nextHeading && nextHeading.index !== undefined ? start + nextHeading.index : markdown.length;
  return { start, end, body: markdown.slice(start, end).trim() };
}

export function DraftWorkspace({
  busy,
  draftMd,
  latexTemplate,
  setLatexTemplate,
  setDraftMd,
  onGenerateDraft,
  onSaveDraft,
  onResetDraft,
  onRewriteSection,
  onDownloadExport,
}: DraftWorkspaceProps) {
  const [view, setView] = useState<"split" | "edit" | "preview">("split");
  const [rewriteSection, setRewriteSection] = useState<string>("Abstract");
  const [instruction, setInstruction] = useState("Tighten academic clarity and conciseness while preserving all facts and TODOs.");
  const [rewriting, setRewriting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [err, setErr] = useState("");

  const handleSave = async () => {
    setSaving(true);
    setErr("");
    setNotice("");
    try {
      await onSaveDraft(draftMd, latexTemplate);
      setNotice("Draft and LaTeX template saved.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleRewrite = async () => {
    if (!draftMd.trim()) return;
    setRewriting(true);
    setErr("");
    setNotice("");
    try {
      const target = extractSectionBlock(draftMd, rewriteSection);
      const sourceText = target ? target.body : draftMd;
      if (!sourceText.trim()) {
        setErr(`Section "${rewriteSection}" was empty or not found in the draft.`);
        return;
      }
      const rewritten = await onRewriteSection(rewriteSection, sourceText, instruction);
      if (target && rewriteSection !== "Full Draft") {
        const before = draftMd.slice(0, target.start);
        const after = draftMd.slice(target.end);
        setDraftMd(`${before}\n${rewritten.trim()}\n\n${after.replace(/^\n+/, "")}`);
      } else {
        setDraftMd(rewritten.trim());
      }
      setNotice(`Rewrote ${rewriteSection}. Review carefully and save changes.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setRewriting(false);
    }
  };

  return (
    <section className="atlas-surface rounded-xl p-6">
      <div className="flex flex-col gap-4 border-b border-[var(--atlas-border)] pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
            Paper draft editor &amp; exports
          </h2>
          <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">
            Edit Markdown directly, rewrite individual sections with evidence guardrails, pick a LaTeX venue template, and export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-[var(--atlas-ink-secondary)]">
            <span>LaTeX template</span>
            <select
              value={latexTemplate}
              onChange={(e) => setLatexTemplate(e.target.value as LatexTemplate)}
              className="atlas-input w-40 py-1.5 text-xs"
            >
              {TEMPLATE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} title={opt.hint}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={onGenerateDraft}
            disabled={busy || saving}
            className="atlas-btn-secondary py-1.5 text-xs"
          >
            {draftMd ? "Refresh draft" : "Generate draft"}
          </button>
        </div>
      </div>

      {/* Export bar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(["md", "tex", "bib", "docx"] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => onDownloadExport(fmt, latexTemplate)}
              disabled={busy}
              className="atlas-btn-secondary font-mono-data py-1.5 text-xs"
            >
              Download .{fmt}
            </button>
          ))}
          <button
            type="button"
            onClick={() => onDownloadExport("zip", latexTemplate)}
            disabled={busy}
            className="atlas-btn-primary py-1.5 text-xs"
          >
            Download ZIP bundle
          </button>
        </div>

        {draftMd && (
          <div className="flex items-center gap-0.5 rounded-lg bg-[var(--atlas-surface-subtle)] p-1" role="tablist" aria-label="Editor layout">
            {(["edit", "split", "preview"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setView(mode)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${
                  view === mode
                    ? "bg-[var(--atlas-surface)] text-[var(--atlas-ink)] shadow-sm"
                    : "text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-ink)]"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        )}
      </div>

      {!draftMd ? (
        <div className="mt-5 rounded-lg border border-dashed border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-5 py-8 text-center">
          <p className="text-sm text-[var(--atlas-ink-secondary)]">
            Generate your paper draft to open the Markdown editor and section rewrite tools.
          </p>
          <button type="button" onClick={onGenerateDraft} disabled={busy} className="atlas-btn-primary mt-4">
            Generate draft
          </button>
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          {/* AI Section Rewrite Bar */}
          <div className="rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] p-3.5">
            <div className="flex flex-col gap-2 md:flex-row md:items-center">
              <select
                value={rewriteSection}
                onChange={(e) => setRewriteSection(e.target.value)}
                aria-label="Section to rewrite"
                className="atlas-input w-full py-1.5 text-xs md:w-48"
              >
                {REWRITE_SECTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <input
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder="How should this section be revised?"
                className="atlas-input flex-1 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => void handleRewrite()}
                disabled={busy || rewriting || !instruction.trim()}
                className="atlas-btn-secondary whitespace-nowrap py-1.5 text-xs"
              >
                {rewriting ? "Rewriting…" : "Rewrite section"}
              </button>
            </div>
          </div>

          {err && (
            <div className="rounded-lg border border-[var(--atlas-danger)]/30 bg-[var(--atlas-danger-soft)] px-3.5 py-2 text-xs text-[var(--atlas-danger)]">
              {err}
            </div>
          )}
          {notice && (
            <div className="rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-accent-soft)] px-3.5 py-2 text-xs text-[var(--atlas-accent)]">
              {notice}
            </div>
          )}

          {/* Editor / Preview Grid */}
          <div className={view === "split" ? "grid gap-4 lg:grid-cols-2" : "block"}>
            {view !== "preview" && (
              <textarea
                value={draftMd}
                onChange={(e) => setDraftMd(e.target.value)}
                spellCheck={true}
                aria-label="Markdown draft editor"
                className="atlas-input font-mono-data h-[440px] w-full resize-y text-xs leading-6"
              />
            )}
            {view !== "edit" && (
              <div className="h-[440px] overflow-y-auto rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-canvas)] p-4">
                <MarkdownContent content={draftMd} />
              </div>
            )}
          </div>

          {/* Save / Reset Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--atlas-border)] pt-3">
            <span className="font-mono-data text-xs text-[var(--atlas-ink-muted)]">
              {draftMd.trim().split(/\s+/).filter(Boolean).length} words · {TEMPLATE_OPTIONS.find((t) => t.value === latexTemplate)?.hint}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void onResetDraft()}
                disabled={busy || saving}
                className="atlas-btn-ghost text-xs text-[var(--atlas-ink-muted)]"
              >
                Reset to generated
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={busy || saving}
                className="atlas-btn-primary text-xs"
              >
                {saving ? "Saving…" : "Save draft"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
