"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessage, ChatSource, KnowledgeSummary, Project } from "@/lib/atlas/client-types";
import { MarkdownContent } from "./MarkdownContent";

type Scope = "all" | "project" | "general";
type ThinkingLevel = "minimal" | "medium" | "high";

type ChatThread = {
  id: string;
  title: string;
  updatedAt: string;
  messages: ChatMessage[];
};

type KnowledgeChatbotProps = {
  mode: "page" | "drawer";
  activeProject: Project | null;
  apiKey: string;
  onOpenApiKey: () => void;
  onClose?: () => void;
};

const LEGACY_STORAGE_KEY = "atlas_knowledge_chat_v1";
const THREADS_STORAGE_KEY = "atlas_knowledge_threads_v1";
const MAX_THREADS = 25;
const MAX_MESSAGES_PER_THREAD = 40;

function makeThreadId(): string {
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function makeThreadTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New conversation";
  return cleaned.length > 42 ? `${cleaned.slice(0, 42).trim()}…` : cleaned;
}

function createEmptyThread(initialMessages: ChatMessage[] = []): ChatThread {
  const firstUser = initialMessages.find((m) => m.role === "user");
  return {
    id: makeThreadId(),
    title: firstUser ? makeThreadTitle(firstUser.content) : "New conversation",
    updatedAt: new Date().toISOString(),
    messages: initialMessages,
  };
}

function readStoredThreads(): ChatThread[] {
  try {
    const raw = window.localStorage.getItem(THREADS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ChatThread[];
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (t) =>
            t &&
            typeof t.id === "string" &&
            typeof t.title === "string" &&
            Array.isArray(t.messages)
        );
      }
    }
    // Migrate legacy single-thread chat if present
    const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw) as ChatMessage[];
      if (Array.isArray(legacyParsed) && legacyParsed.length > 0) {
        const migrated = [createEmptyThread(legacyParsed.slice(-MAX_MESSAGES_PER_THREAD))];
        window.localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(migrated));
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
        return migrated;
      }
    }
  } catch {
    // ignore corrupted local storage
  }
  return [];
}

function writeStoredThreads(threads: ChatThread[]) {
  try {
    const trimmed = threads.slice(0, MAX_THREADS).map((t) => ({
      ...t,
      messages: t.messages.slice(-MAX_MESSAGES_PER_THREAD),
    }));
    window.localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

const GENERAL_STARTERS = [
  "Summarize the latest breakthroughs in graph neural networks",
  "Compare Transformer attention variants for long-context research",
  "Help me design a reproducible ablation study for an ML paper",
  "Explain anything about my workspace or ATLAS workflows",
];

const PROJECT_STARTERS = [
  "Summarize everything in my workspace and highlight key gaps",
  "Compare my uploaded papers against my codebase with citations",
  "Propose high-impact novelty candidates and validation experiments",
  "Check recent external research relevant to my active project",
];

function formatHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function KnowledgeChatbot({
  mode,
  activeProject,
  apiKey,
  onOpenApiKey,
  onClose,
}: KnowledgeChatbotProps) {
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>("");
  const [threadMenuOpen, setThreadMenuOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [webSearch, setWebSearch] = useState(true);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>("medium");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [modelName, setModelName] = useState("openai/gpt-oss-20b");
  const [chatEnabled, setChatEnabled] = useState(true);
  const [workspaceAuthorized, setWorkspaceAuthorized] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [knowledgeSummary, setKnowledgeSummary] = useState<KnowledgeSummary | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const initializedRef = useRef(false);
  const activeThreadIdRef = useRef("");

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  const headersWithAuth = useCallback(
    (extra?: Record<string, string>) => {
      const h: Record<string, string> = { ...(extra || {}) };
      if (apiKey) h["x-api-key"] = apiKey;
      return h;
    },
    [apiKey]
  );

  // Load saved threads & live capabilities
  useEffect(() => {
    let active = true;
    void (async () => {
      const localThreads = readStoredThreads();

      const applyInitial = (serverMessages: ChatMessage[]) => {
        if (!active || initializedRef.current) return;
        initializedRef.current = true;
        if (localThreads.length > 0) {
          setThreads(localThreads);
          setActiveThreadId(localThreads[0].id);
          setMessages(localThreads[0].messages);
        } else if (serverMessages.length > 0) {
          const seeded = createEmptyThread(serverMessages);
          setThreads([seeded]);
          setActiveThreadId(seeded.id);
          setMessages(seeded.messages);
          writeStoredThreads([seeded]);
        }
      };

      try {
        const res = await fetch("/api/chat", { headers: headersWithAuth() });
        if (!res.ok) {
          applyInitial([]);
          return;
        }
        const data = (await res.json()) as {
          enabled?: boolean;
          model?: string;
          authRequired?: boolean;
          workspaceAuthorized?: boolean;
          knowledgeSummary?: KnowledgeSummary | null;
          messages?: ChatMessage[];
        };
        if (!active) return;
        setChatEnabled(Boolean(data.enabled));
        if (data.model) setModelName(data.model);
        setAuthRequired(Boolean(data.authRequired));
        setWorkspaceAuthorized(Boolean(data.workspaceAuthorized));
        setKnowledgeSummary(data.knowledgeSummary ?? null);
        const serverMessages =
          data.workspaceAuthorized && Array.isArray(data.messages) ? data.messages : [];
        applyInitial(serverMessages);
      } catch {
        applyInitial([]);
      }
    })();

    return () => {
      active = false;
    };
  }, [headersWithAuth]);

  // Persist active thread messages into threads array + localStorage
  useEffect(() => {
    if (!initializedRef.current || messages.length === 0) return;
    const targetId = activeThreadIdRef.current || makeThreadId();
    const now = new Date().toISOString();
    const firstUser = messages.find((m) => m.role === "user");
    const derivedTitle = firstUser ? makeThreadTitle(firstUser.content) : "New conversation";

    setThreads((prev) => {
      const idx = prev.findIndex((t) => t.id === targetId);
      let next: ChatThread[];
      if (idx >= 0) {
        const existing = prev[idx];
        const nextTitle =
          existing.title === "New conversation" && firstUser ? derivedTitle : existing.title;
        const updated: ChatThread = {
          ...existing,
          title: nextTitle,
          updatedAt: now,
          messages: messages.slice(-MAX_MESSAGES_PER_THREAD),
        };
        next = [updated, ...prev.filter((t) => t.id !== targetId)];
      } else {
        const created: ChatThread = {
          id: targetId,
          title: derivedTitle,
          updatedAt: now,
          messages: messages.slice(-MAX_MESSAGES_PER_THREAD),
        };
        next = [created, ...prev];
      }
      writeStoredThreads(next);
      return next.slice(0, MAX_THREADS);
    });
    if (!activeThreadIdRef.current) {
      activeThreadIdRef.current = targetId;
      setActiveThreadId(targetId);
    }
  }, [messages]);

  // Auto-scroll when new deltas arrive
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, streaming]);

  // Reset scope away from "project" if no active project
  const effectiveScope: Scope = scope === "project" && !activeProject ? "all" : scope;

  const sendMessage = async (overrideText?: string) => {
    const prompt = (overrideText ?? input).trim();
    if (!prompt || streaming) return;

    setError("");
    if (!overrideText) setInput("");

    const requestThreadId = activeThreadIdRef.current || makeThreadId();
    if (!activeThreadIdRef.current) {
      activeThreadIdRef.current = requestThreadId;
      setActiveThreadId(requestThreadId);
    }

    const now = new Date().toISOString();
    const historySnapshot = messages.slice(-14).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMsg: ChatMessage = {
      role: "user",
      content: prompt,
      scope: effectiveScope,
      created_at: now,
    };
    const assistantPlaceholder: ChatMessage = {
      role: "assistant",
      content: "",
      provider: `ATLAS Knowledge (${modelName})`,
      sources: [],
      scope: effectiveScope,
      created_at: now,
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: headersWithAuth({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          message: prompt,
          history: historySnapshot,
          scope: effectiveScope,
          projectId: activeProject?.id || null,
          webSearch,
          thinkingLevel,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const txt = await res.text();
        let detail = txt;
        try {
          detail = (JSON.parse(txt) as { detail?: string }).detail || txt;
        } catch {
          // keep text
        }
        throw new Error(detail || `Chat request failed (${res.status})`);
      }

      if (!res.body) {
        throw new Error("Streaming response body was empty.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError = "";

      const updateLastAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
        if (activeThreadIdRef.current !== requestThreadId) return;
        setMessages((prev) => {
          if (prev.length === 0) return prev;
          const copy = [...prev];
          const last = copy[copy.length - 1];
          if (last.role === "assistant") {
            copy[copy.length - 1] = updater(last);
          }
          return copy;
        });
      };

      const processFrame = (frame: string) => {
        let eventName = "message";
        const dataLines: string[] = [];
        for (const line of frame.split("\n")) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0 || activeThreadIdRef.current !== requestThreadId) return;
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
        } catch {
          return;
        }

        if (eventName === "meta") {
          if (typeof payload.model === "string") setModelName(payload.model);
          if (typeof payload.workspaceIncluded === "boolean" && !payload.workspaceIncluded && effectiveScope !== "general" && authRequired) {
            setWorkspaceAuthorized(false);
          }
          if (payload.knowledgeSummary && typeof payload.knowledgeSummary === "object") {
            setKnowledgeSummary(payload.knowledgeSummary as KnowledgeSummary);
          }
        } else if (eventName === "delta" && typeof payload.text === "string") {
          updateLastAssistant((m) => ({ ...m, content: m.content + payload.text as string }));
        } else if (eventName === "sources" && Array.isArray(payload.sources)) {
          updateLastAssistant((m) => ({ ...m, sources: payload.sources as ChatSource[] }));
        } else if (eventName === "done") {
          const doneModel = typeof payload.model === "string" ? payload.model : modelName;
          const doneSources = Array.isArray(payload.sources) ? (payload.sources as ChatSource[]) : undefined;
          updateLastAssistant((m) => ({
            ...m,
            provider: `ATLAS Knowledge (${doneModel})`,
            sources: doneSources && doneSources.length > 0 ? doneSources : m.sources,
          }));
        } else if (eventName === "error" && typeof payload.error === "string") {
          streamError = payload.error;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, "\n");

        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";
        for (const frame of frames) processFrame(frame);
        if (done) {
          if (buffer.trim()) processFrame(buffer);
          break;
        }
      }

      if (streamError && activeThreadIdRef.current === requestThreadId) {
        setError(streamError);
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.role === "assistant" && !last.content.trim()) {
            return prev.slice(0, -1);
          }
          return prev;
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // user stopped generation; preserve partial reply
      } else if (activeThreadIdRef.current === requestThreadId) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.role === "assistant" && !last.content.trim()) {
            return prev.slice(0, -1);
          }
          return prev;
        });
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreaming(false);
      }
    }
  };

  const stopGeneration = () => {
    abortRef.current?.abort();
  };

  const startNewThread = () => {
    abortRef.current?.abort();
    const freshId = makeThreadId();
    activeThreadIdRef.current = freshId;
    setActiveThreadId(freshId);
    setMessages([]);
    setError("");
    setThreadMenuOpen(false);
    setRenamingId(null);
  };

  const selectThread = (thread: ChatThread) => {
    if (streaming) abortRef.current?.abort();
    activeThreadIdRef.current = thread.id;
    setActiveThreadId(thread.id);
    setMessages(thread.messages);
    setError("");
    setThreadMenuOpen(false);
    setRenamingId(null);
  };

  const commitRename = (threadId: string) => {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    setThreads((prev) => {
      const next = prev.map((t) =>
        t.id === threadId ? { ...t, title: makeThreadTitle(trimmed) } : t
      );
      writeStoredThreads(next);
      return next;
    });
    setRenamingId(null);
  };

  const deleteThread = (threadId: string) => {
    if (threadId === activeThreadIdRef.current) {
      abortRef.current?.abort();
    }
    setThreads((prev) => {
      const next = prev.filter((t) => t.id !== threadId);
      writeStoredThreads(next);
      if (threadId === activeThreadIdRef.current) {
        if (next.length > 0) {
          activeThreadIdRef.current = next[0].id;
          setActiveThreadId(next[0].id);
          setMessages(next[0].messages);
        } else {
          const freshId = makeThreadId();
          activeThreadIdRef.current = freshId;
          setActiveThreadId(freshId);
          setMessages([]);
        }
      }
      return next;
    });
    setRenamingId(null);
  };

  const clearAllThreads = async () => {
    abortRef.current?.abort();
    const freshId = makeThreadId();
    activeThreadIdRef.current = freshId;
    setActiveThreadId(freshId);
    setThreads([]);
    setMessages([]);
    setError("");
    setThreadMenuOpen(false);
    window.localStorage.removeItem(THREADS_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    if (workspaceAuthorized) {
      try {
        await fetch("/api/chat", { method: "DELETE", headers: headersWithAuth() });
      } catch {
        // ignore clear error if unauthorized
      }
    }
  };

  const activeThreadTitle =
    threads.find((t) => t.id === activeThreadId)?.title || "New conversation";

  const copyMessage = (content: string, index: number) => {
    void navigator.clipboard?.writeText(content).then(() => {
      setCopiedIdx(index);
      window.setTimeout(() => setCopiedIdx(null), 1500);
    });
  };

  const starters = activeProject && workspaceAuthorized ? PROJECT_STARTERS : GENERAL_STARTERS;

  const knowledgeLine = (() => {
    if (effectiveScope === "general") {
      return webSearch ? "General knowledge · Live web search" : "General model knowledge";
    }
    if (!workspaceAuthorized && authRequired) {
      return webSearch
        ? "General knowledge · Live web search (workspace locked)"
        : "General knowledge (workspace locked)";
    }
    if (knowledgeSummary) {
      const parts = [
        `${knowledgeSummary.projectsCount} ${knowledgeSummary.projectsCount === 1 ? "project" : "projects"}`,
        `${knowledgeSummary.papersCount} ${knowledgeSummary.papersCount === 1 ? "paper" : "papers"}`,
        `${knowledgeSummary.evidenceCount} citations`,
      ];
      if (webSearch) parts.push("Live web search");
      return parts.join(" · ");
    }
    return webSearch ? "All workspace knowledge · Live web search" : "All workspace knowledge";
  })();

  const containerClass =
    mode === "drawer"
      ? "flex h-full flex-col bg-[var(--atlas-surface)]"
      : "atlas-surface flex min-h-[640px] h-[calc(100vh-11rem)] max-h-[820px] flex-col rounded-xl";

  return (
    <section className={containerClass} aria-label="ATLAS Knowledge Chatbot">
      {/* Header */}
      <div className="shrink-0 border-b border-[var(--atlas-border)] px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold leading-tight text-[var(--atlas-ink)]">
              ATLAS Knowledge Assistant
            </h2>
            <p className="mt-1 truncate text-xs text-[var(--atlas-ink-muted)]">{knowledgeLine}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => setThreadMenuOpen((v) => !v)}
                aria-expanded={threadMenuOpen}
                aria-label="Conversation threads"
                className="atlas-btn-ghost max-w-[140px] gap-1 px-2 py-1 text-xs"
                title={activeThreadTitle}
              >
                <span className="truncate">
                  {threads.length > 0 ? `Chats (${threads.length})` : "Chats"}
                </span>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </button>

              {threadMenuOpen && (
                <div className="absolute right-0 top-full z-40 mt-1.5 w-72 rounded-xl border border-[var(--atlas-border)] bg-[var(--atlas-surface)] p-2 shadow-xl">
                  <div className="flex items-center justify-between border-b border-[var(--atlas-border)] px-2 pb-2">
                    <span className="text-[11px] font-semibold text-[var(--atlas-ink-muted)]">
                      Saved conversations
                    </span>
                    {threads.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void clearAllThreads()}
                        className="text-[11px] text-[var(--atlas-danger)] hover:underline"
                      >
                        Clear all
                      </button>
                    )}
                  </div>
                  <div className="mt-1.5 max-h-64 space-y-0.5 overflow-y-auto">
                    {threads.length === 0 ? (
                      <p className="px-2 py-3 text-center text-xs text-[var(--atlas-ink-muted)]">
                        No saved threads yet.
                      </p>
                    ) : (
                      threads.map((t) => {
                        const isActive = t.id === activeThreadId;
                        const isRenaming = renamingId === t.id;
                        return (
                          <div
                            key={t.id}
                            className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs ${
                              isActive
                                ? "bg-[var(--atlas-accent-soft)] text-[var(--atlas-accent)]"
                                : "text-[var(--atlas-ink-secondary)] hover:bg-[var(--atlas-surface-subtle)]"
                            }`}
                          >
                            {isRenaming ? (
                              <input
                                autoFocus
                                value={renameValue}
                                onChange={(e) => setRenameValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") commitRename(t.id);
                                  if (e.key === "Escape") setRenamingId(null);
                                }}
                                onBlur={() => commitRename(t.id)}
                                className="atlas-input min-w-0 flex-1 py-0.5 text-xs"
                              />
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => selectThread(t)}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <div className="truncate font-medium">{t.title}</div>
                                  <div className="text-[10px] text-[var(--atlas-ink-muted)]">
                                    {t.messages.length} msgs ·{" "}
                                    {new Date(t.updatedAt).toLocaleDateString()}
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingId(t.id);
                                    setRenameValue(t.title);
                                  }}
                                  aria-label={`Rename ${t.title}`}
                                  title="Rename"
                                  className="rounded p-1 text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-ink)]"
                                >
                                  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5Z" />
                                  </svg>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteThread(t.id)}
                                  aria-label={`Delete ${t.title}`}
                                  title="Delete"
                                  className="rounded p-1 text-[var(--atlas-ink-muted)] hover:text-[var(--atlas-danger)]"
                                >
                                  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.8 9.5h6.4L12 4" />
                                  </svg>
                                </button>
                              </>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={startNewThread}
              disabled={streaming && messages.length === 0}
              className="atlas-btn-ghost px-2.5 py-1 text-xs"
            >
              New chat
            </button>
            {mode === "drawer" && onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close chatbot"
                className="atlas-btn-ghost h-8 w-8 p-0"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Scope & Controls Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] p-0.5">
            {(
              [
                ["all", "All knowledge"],
                ...(activeProject ? [["project", "Active project"]] : []),
                ["general", "General & web"],
              ] as [Scope, string][]
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setScope(val)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                  effectiveScope === val
                    ? "bg-[var(--atlas-surface)] text-[var(--atlas-ink)] shadow-xs"
                    : "text-[var(--atlas-ink-secondary)] hover:text-[var(--atlas-ink)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[var(--atlas-ink-secondary)]">
              <input
                type="checkbox"
                checked={webSearch}
                onChange={(e) => setWebSearch(e.target.checked)}
                className="accent-[var(--atlas-accent)]"
              />
              Web search
            </label>

            <select
              value={thinkingLevel}
              onChange={(e) => setThinkingLevel(e.target.value as ThinkingLevel)}
              aria-label="Reasoning depth"
              className="rounded-md border border-[var(--atlas-border)] bg-[var(--atlas-surface)] px-2 py-1 text-xs text-[var(--atlas-ink)] focus:border-[var(--atlas-accent)] focus:outline-none"
            >
              <option value="minimal">Fast</option>
              <option value="medium">Balanced</option>
              <option value="high">Deep reasoning</option>
            </select>
          </div>
        </div>

        {/* Access key notice if workspace is locked */}
        {authRequired && !workspaceAuthorized && effectiveScope !== "general" && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-3 py-2 text-xs text-[var(--atlas-ink-secondary)]">
            <span>
              General &amp; live web knowledge are active. Enter your access key to include private workspace projects.
            </span>
            <button
              type="button"
              onClick={onOpenApiKey}
              className="font-semibold whitespace-nowrap text-[var(--atlas-accent)] hover:underline"
            >
              Enter access key
            </button>
          </div>
        )}

        {!chatEnabled && (
          <div className="mt-3 rounded-lg border border-[var(--atlas-danger)]/30 bg-[var(--atlas-danger-soft)] px-3 py-2 text-xs text-[var(--atlas-danger)]">
            Server Groq configuration is missing. Set GROQ_API_KEY in the server environment to enable chat.
          </div>
        )}
      </div>

      {/* Message Feed */}
      <div className="flex-1 overflow-y-auto px-5 py-5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col justify-center">
            <div className="mx-auto w-full max-w-2xl">
              <p className="text-xs font-medium text-[var(--atlas-accent)]">
                Ask anything
              </p>
              <h3 className="font-display mt-1.5 text-2xl font-semibold tracking-tight text-[var(--atlas-ink)]">
                {mode === "drawer"
                  ? "Workspace, research & live web knowledge"
                  : "One assistant across your projects, papers, and the web"}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--atlas-ink-secondary)]">
                Ask questions about uploaded papers, code repositories, research methodology, mathematics, programming, or current events with live Groq web search.
              </p>

              <div className={`mt-6 grid gap-2.5 ${mode === "drawer" ? "grid-cols-1" : "sm:grid-cols-2"}`}>
                {starters.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    disabled={streaming || !chatEnabled}
                    className="rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-canvas)] px-3.5 py-3 text-left text-xs leading-relaxed text-[var(--atlas-ink-secondary)] transition hover:border-[var(--atlas-border-strong)] hover:bg-[var(--atlas-surface-subtle)] hover:text-[var(--atlas-ink)] disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-5">
            {messages.map((msg, idx) => {
              const isUser = msg.role === "user";
              const isLastStreaming = streaming && idx === messages.length - 1 && !isUser;
              return (
                <article
                  key={`${msg.created_at || "m"}-${idx}`}
                  className={isUser ? "flex justify-end" : "flex justify-start"}
                >
                  {isUser ? (
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[var(--atlas-accent)] px-4 py-2.5 text-sm leading-relaxed text-[var(--atlas-accent-ink)]">
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    </div>
                  ) : (
                    <div className="w-full max-w-[95%] border-b border-[var(--atlas-border)] pb-4 last:border-b-0">
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--atlas-ink-muted)]">
                        <span className="font-medium">
                          {msg.provider || `ATLAS Knowledge (${modelName})`}
                          {msg.scope === "project" ? " · Active project" : msg.scope === "general" ? " · General & web" : ""}
                        </span>
                        {msg.content && !isLastStreaming && (
                          <button
                            type="button"
                            onClick={() => copyMessage(msg.content, idx)}
                            className="hover:text-[var(--atlas-ink)]"
                          >
                            {copiedIdx === idx ? "Copied" : "Copy"}
                          </button>
                        )}
                      </div>

                      {msg.content ? (
                        <MarkdownContent content={msg.content} />
                      ) : (
                        <p className="text-sm text-[var(--atlas-ink-muted)]">Thinking…</p>
                      )}

                      {isLastStreaming && msg.content && (
                        <span className="mt-1 inline-block h-3.5 w-1.5 animate-pulse bg-[var(--atlas-accent)] align-middle" />
                      )}

                      {msg.sources && msg.sources.length > 0 && (
                        <div className="mt-3 border-t border-[var(--atlas-border)] pt-2.5">
                          <div className="mb-1.5 text-[11px] font-medium text-[var(--atlas-ink-muted)]">
                            Sources
                          </div>
                          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                            {msg.sources.map((src) => (
                              <li key={src.url} className="min-w-0 max-w-full">
                                <a
                                  href={src.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex max-w-[280px] items-center gap-1 truncate text-[var(--atlas-accent)] hover:underline"
                                  title={src.title || src.url}
                                >
                                  <span className="truncate">{src.title || formatHost(src.url)}</span>
                                  <span aria-hidden="true" className="shrink-0 text-[10px]">↗</span>
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Inline error */}
      {error && (
        <div
          role="alert"
          className="mx-5 mb-2 rounded-lg border border-[var(--atlas-danger)]/30 bg-[var(--atlas-danger-soft)] px-3.5 py-2 text-xs text-[var(--atlas-danger)]"
        >
          {error}
        </div>
      )}

      {/* Composer */}
      <div className="shrink-0 border-t border-[var(--atlas-border)] bg-[var(--atlas-surface)] p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="mx-auto flex max-w-3xl items-end gap-2"
        >
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            placeholder={
              effectiveScope === "general"
                ? "Ask anything across science, code, writing, or live web…"
                : "Ask anything about your workspace, papers, code, or the web…"
            }
            rows={2}
            disabled={!chatEnabled}
            className="atlas-input min-h-[48px] max-h-[140px] flex-1 resize-none leading-snug"
          />
          {streaming ? (
            <button
              type="button"
              onClick={stopGeneration}
              className="atlas-btn-secondary h-[48px] px-4"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!chatEnabled || !input.trim()}
              className="atlas-btn-primary h-[48px] px-5"
            >
              Send
            </button>
          )}
        </form>
        <p className="mx-auto mt-2 max-w-3xl text-[11px] text-[var(--atlas-ink-muted)]">
          Enter to send · Shift+Enter for new line · Answers distinguish workspace evidence from web &amp; general knowledge.
        </p>
      </div>
    </section>
  );
}
