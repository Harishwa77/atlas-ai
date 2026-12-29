"use client";

import { useState } from "react";

type NewProjectModalProps = {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onCreate: (input: {
    name: string;
    domain: string;
    venue: string;
    question: string;
    repoUrl?: string;
  }) => Promise<void>;
};

export function NewProjectModal({ open, busy, onClose, onCreate }: NewProjectModalProps) {
  const [name, setName] = useState("My Research Project");
  const [domain, setDomain] = useState("AI/ML");
  const [venue, setVenue] = useState("");
  const [question, setQuestion] = useState("");
  const [repoUrl, setRepoUrl] = useState("");

  if (!open) return null;

  const submit = async (analyzeRepo: boolean) => {
    await onCreate({
      name: name.trim() || "Untitled Research Project",
      domain: domain.trim() || "AI/ML",
      venue: venue.trim(),
      question: question.trim(),
      repoUrl: analyzeRepo ? repoUrl.trim() : "",
    });
    setName("My Research Project");
    setVenue("");
    setQuestion("");
    setRepoUrl("");
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-project-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="atlas-surface w-full max-w-lg rounded-xl p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--atlas-border)] pb-4">
          <div>
            <h2 id="new-project-title" className="font-display text-xl font-semibold text-[var(--atlas-ink)]">
              Create research workspace
            </h2>
            <p className="mt-1 text-sm text-[var(--atlas-ink-muted)]">
              Set the scope for your literature comparison and optionally connect a public repository immediately.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close modal"
            className="atlas-btn-ghost h-8 w-8 p-0"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">Project name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Sparse Graph Attention"
                className="atlas-input"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">Domain</span>
              <input
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="AI/ML"
                className="atlas-input"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">
              Target venue <span className="font-normal text-[var(--atlas-ink-muted)]">(optional)</span>
            </span>
            <input
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="NeurIPS workshop, ACL, arXiv preprint"
              className="atlas-input"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">
              Research question <span className="font-normal text-[var(--atlas-ink-muted)]">(optional)</span>
            </span>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="What claim or improvement are you evaluating?"
              className="atlas-input h-20 resize-none"
            />
          </label>

          <div className="border-t border-[var(--atlas-border)] pt-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">
                Public GitHub repository <span className="font-normal text-[var(--atlas-ink-muted)]">(optional)</span>
              </span>
              <input
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                className="atlas-input font-mono-data text-xs"
              />
            </label>
            <p className="mt-1.5 text-xs text-[var(--atlas-ink-muted)]">
              Static inspection only. ATLAS does not execute repository code.
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--atlas-border)] pt-4">
          <button type="button" onClick={onClose} disabled={busy} className="atlas-btn-ghost">
            Cancel
          </button>
          <button type="button" onClick={() => void submit(false)} disabled={busy} className="atlas-btn-secondary">
            Create empty workspace
          </button>
          <button
            type="button"
            onClick={() => void submit(true)}
            disabled={busy || !repoUrl.trim()}
            className="atlas-btn-primary"
          >
            Create and analyze repo
          </button>
        </div>
      </div>
    </div>
  );
}

type ApiKeyModalProps = {
  open: boolean;
  value: string;
  authRequired: boolean;
  onClose: () => void;
  onSave: (nextKey: string) => void;
};

export function ApiKeyModal({ open, value, authRequired, onClose, onSave }: ApiKeyModalProps) {
  const [draft, setDraft] = useState(value);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-key-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="atlas-surface w-full max-w-md rounded-xl p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--atlas-border)] pb-4">
          <div>
            <h2 id="api-key-title" className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
              Workspace access key
            </h2>
            <p className="mt-1 text-sm text-[var(--atlas-ink-muted)]">
              {authRequired
                ? "This server requires an access token for workspace actions. Your key stays in local browser storage."
                : "No access token is currently required. You can store one here if your deployment enables auth."}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className="atlas-btn-ghost h-8 w-8 p-0">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        <label className="mt-5 block">
          <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">API token</span>
          <input
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Paste your ATLAS_API_TOKEN"
            className="atlas-input font-mono-data text-xs"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                onSave(draft.trim());
                onClose();
              }
            }}
          />
        </label>

        <div className="mt-6 flex items-center justify-between gap-2 border-t border-[var(--atlas-border)] pt-4">
          <button
            type="button"
            onClick={() => {
              setDraft("");
              onSave("");
              onClose();
            }}
            className="atlas-btn-ghost text-[var(--atlas-danger)]"
          >
            Clear key
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="atlas-btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(draft.trim());
                onClose();
              }}
              className="atlas-btn-primary"
            >
              Save key
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

type EditProjectModalProps = {
  open: boolean;
  busy: boolean;
  initial: {
    name: string;
    domain: string;
    target_venue?: string | null;
    research_question?: string | null;
  };
  onClose: () => void;
  onSave: (input: {
    name: string;
    domain: string;
    target_venue: string;
    research_question: string;
  }) => Promise<void>;
};

export function EditProjectModal({ open, busy, initial, onClose, onSave }: EditProjectModalProps) {
  const [name, setName] = useState(initial.name);
  const [domain, setDomain] = useState(initial.domain);
  const [venue, setVenue] = useState(initial.target_venue || "");
  const [question, setQuestion] = useState(initial.research_question || "");

  if (!open) return null;

  const submit = async () => {
    await onSave({
      name: name.trim() || initial.name,
      domain: domain.trim() || initial.domain,
      target_venue: venue.trim(),
      research_question: question.trim(),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-project-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="atlas-surface w-full max-w-lg rounded-xl p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--atlas-border)] pb-4">
          <div>
            <h2 id="edit-project-title" className="font-display text-xl font-semibold text-[var(--atlas-ink)]">
              Edit workspace details
            </h2>
            <p className="mt-1 text-sm text-[var(--atlas-ink-muted)]">
              Update project metadata, target venue, or research question.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close modal"
            className="atlas-btn-ghost h-8 w-8 p-0"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">Project name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} className="atlas-input" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">Domain</span>
              <input value={domain} onChange={(e) => setDomain(e.target.value)} className="atlas-input" />
            </label>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">Target venue</span>
            <input
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="NeurIPS, ACL, IEEE, arXiv preprint"
              className="atlas-input"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-[var(--atlas-ink-secondary)]">Research question</span>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="atlas-input h-24 resize-none"
            />
          </label>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2 border-t border-[var(--atlas-border)] pt-4">
          <button type="button" onClick={onClose} disabled={busy} className="atlas-btn-secondary">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || !name.trim()}
            className="atlas-btn-primary"
          >
            Save changes
          </button>
        </div>
      </div>
    </div>
  );
}

type ConfirmModalProps = {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="atlas-surface w-full max-w-md rounded-xl p-6 shadow-xl">
        <h2 id="confirm-modal-title" className="font-display text-lg font-semibold text-[var(--atlas-ink)]">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--atlas-ink-secondary)]">{message}</p>
        <div className="mt-6 flex items-center justify-end gap-2 border-t border-[var(--atlas-border)] pt-4">
          <button type="button" onClick={onCancel} disabled={busy} className="atlas-btn-secondary">
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={
              destructive
                ? "inline-flex items-center justify-center rounded-lg bg-[var(--atlas-danger)] px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
                : "atlas-btn-primary"
            }
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

