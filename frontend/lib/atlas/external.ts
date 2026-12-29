import path from "node:path";
import type { ChatEntry, Evidence, LiteratureCheck, LiteratureWork, NewsItem, RepoAnalysis } from "./types";
import { generateKnowledgeReply, getKnowledgeModel, isGeminiEnabled } from "./gemini";
import { readZipBuffer } from "./zip";

const UA = "ATLAS Research Assistant/0.7 (mailto:atlas@example.org)";

const TERM_STOP = new Set([
  "the", "and", "for", "with", "from", "that", "this", "using", "based", "our", "paper", "project",
  "approach", "method", "model", "we", "show", "results", "improve", "improves", "over", "on", "in",
  "of", "to", "a", "an", "is", "are", "new", "novel", "can", "via",
]);

const REPO_QUERY_STOP = new Set([
  ...TERM_STOP,
  "github", "readme", "implementation", "implemented", "repository", "code", "software",
  "system", "use", "data", "research", "tool", "tools",
]);

const REPO_KEYWORDS: Record<string, string[]> = {
  models: [
    "gcn", "graphsage", "gat", "gnn", "transformer", "resnet", "vit", "mlp", "cnn", "rnn", "lstm", "gru",
    "bert", "roberta", "t5", "gpt", "llama", "mistral", "gemini", "diffusion", "vae", "gan", "autoencoder",
    "xgboost", "lightgbm", "catboost", "random forest", "svm", "rag", "bm25", "lora", "qlora", "peft",
    "ppo", "dqn", "sac", "mamba", "pinn", "kalman", "arima", "hnsw", "retriever", "reranker", "agent",
    "llm", "embedding", "encoder", "decoder",
  ],
  datasets: [
    "cora", "citeseer", "pubmed", "ogbn", "ogbl", "mnist", "cifar", "imagenet", "coco", "ade20k",
    "squad", "glue", "superglue", "mmlu", "gsm8k", "humaneval", "swe-bench", "wikitext", "ms marco",
    "beir", "hotpotqa", "natural questions", "librispeech", "mimic", "qm9", "chembl", "pdb",
    "tpc-h", "ycsb", "etth1",
  ],
  metrics: [
    "accuracy", "top-1", "top-5", "f1", "macro-f1", "micro-f1", "precision", "recall",
    "auroc", "auprc", "auc", "map", "mrr", "ndcg", "bleu", "rouge", "perplexity", "wer",
    "pass@1", "exact match", "rmse", "mae", "mse", "mape", "iou", "miou", "dice", "psnr",
    "ssim", "fid", "latency", "throughput", "p99", "qps", "speedup", "reward",
  ],
};

const TEXT_EXTS = new Set([
  ".py", ".md", ".txt", ".json", ".yaml", ".yml", ".toml", ".cfg", ".ini", ".ipynb",
  ".ts", ".tsx", ".js", ".jsx", ".rs", ".go", ".java", ".cpp", ".c", ".h", ".sql", ".sh",
]);
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "__pycache__", "dist", "build", ".venv", "venv", "target", "coverage"]);

const GITHUB_CACHE_TTL_MS = 5 * 60 * 1000;
const globalForGhCache = globalThis as unknown as {
  __atlasGithubCache?: Map<string, { at: number; data: RepoAnalysis }>;
};

function getGithubCache() {
  if (!globalForGhCache.__atlasGithubCache) {
    globalForGhCache.__atlasGithubCache = new Map();
  }
  return globalForGhCache.__atlasGithubCache;
}

function githubHeaders(): HeadersInit {
  const token = (process.env.GITHUB_TOKEN || "").trim();
  const h: Record<string, string> = {
    "User-Agent": UA,
    Accept: "application/vnd.github+json",
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function fetchJson<T>(url: string, timeoutMs = 10000, headers?: HeadersInit): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: headers || { "User-Agent": UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function fetchText(url: string, timeoutMs = 12000, headers?: HeadersInit): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: headers || { "User-Agent": UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? decodeXml(m[1]).replace(/\s+/g, " ").trim() : "";
}

export async function fetchArxiv(arxivUrlOrId: string) {
  const m = arxivUrlOrId.match(/(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7})/i);
  if (!m) return null;
  const arxivId = m[1];
  const xml = await fetchText(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`);
  if (!xml) return null;
  const entry = xml.match(/<entry>([\s\S]*?)<\/entry>/i)?.[1];
  if (!entry) return null;
  const title = parseTag(entry, "title");
  const abstract = parseTag(entry, "summary");
  const published = parseTag(entry, "published");
  const link = parseTag(entry, "id");
  const authors = Array.from(entry.matchAll(/<name>([\s\S]*?)<\/name>/gi)).map((a) =>
    decodeXml(a[1]).trim()
  ).filter(Boolean);
  if (!title && !abstract) return null;
  return { arxiv_id: arxivId, title, abstract, authors, published, url: link || arxivUrlOrId };
}

export async function searchArxiv(query: string, maxResults = 5): Promise<LiteratureWork[]> {
  const xml = await fetchText(
    `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${maxResults}&sortBy=relevance`
  );
  if (!xml) return [];
  const entries = Array.from(xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi));
  const out: LiteratureWork[] = [];
  for (const e of entries) {
    const block = e[1];
    const title = parseTag(block, "title");
    if (!title) continue;
    const idUrl = parseTag(block, "id");
    const arxivId = idUrl.split("/").pop() || "";
    const published = parseTag(block, "published");
    out.push({
      title,
      abstract: parseTag(block, "summary"),
      authors: Array.from(block.matchAll(/<name>([\s\S]*?)<\/name>/gi)).map((a) => decodeXml(a[1]).trim()),
      published,
      year: published ? Number(published.slice(0, 4)) || null : null,
      url: arxivId ? `https://arxiv.org/abs/${arxivId}` : idUrl,
      arxiv_id: arxivId || null,
      source: "arXiv",
    });
  }
  return out;
}

export async function searchOpenAlex(query: string, perPage = 8): Promise<LiteratureWork[]> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&filter=is_oa:true&per-page=${perPage}&sort=relevance_score:desc`;
  const data = await fetchJson<{
    results?: {
      title?: string;
      display_name?: string;
      publication_year?: number;
      doi?: string;
      landing_page_url?: string;
      cited_by_count?: number;
      authorships?: { author?: { display_name?: string } }[];
      primary_location?: { source?: { display_name?: string } };
      best_oa_location?: { landing_page_url?: string; pdf_url?: string };
      abstract_inverted_index?: Record<string, number[]>;
    }[];
  }>(url);
  if (!data?.results) return [];
  return data.results
    .map((w): LiteratureWork => {
      let abstract = "";
      if (w.abstract_inverted_index) {
        const positions: [number, string][] = [];
        for (const [word, idxs] of Object.entries(w.abstract_inverted_index)) {
          for (const i of idxs) positions.push([i, word]);
        }
        positions.sort((a, b) => a[0] - b[0]);
        abstract = positions.map((p) => p[1]).join(" ").slice(0, 1200);
      }
      return {
        title: (w.title || w.display_name || "").trim(),
        authors: (w.authorships || []).slice(0, 6).map((a) => a.author?.display_name || "").filter(Boolean),
        year: w.publication_year ?? null,
        venue: w.primary_location?.source?.display_name ?? null,
        doi: w.doi ? w.doi.replace("https://doi.org/", "") : null,
        url: w.doi || w.landing_page_url || null,
        abstract,
        source: "OpenAlex",
        cited_by: w.cited_by_count || 0,
        open_access: true,
        open_access_url: w.best_oa_location?.landing_page_url || w.best_oa_location?.pdf_url || null,
      };
    })
    .filter((x) => x.title);
}

export async function searchCrossref(query: string, rows = 6): Promise<LiteratureWork[]> {
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${rows}&select=title,author,DOI,published,container-title,abstract,URL`;
  const data = await fetchJson<{
    message?: {
      items?: {
        title?: string[];
        author?: { given?: string; family?: string }[];
        DOI?: string;
        published?: { "date-parts"?: (number | undefined)[][] };
        "container-title"?: string[];
        abstract?: string;
        URL?: string;
      }[];
    };
  }>(url);
  if (!data?.message?.items) return [];
  return data.message.items
    .map((w): LiteratureWork => {
      const year = w.published?.["date-parts"]?.[0]?.[0] ?? null;
      return {
        title: (w.title?.[0] || "").trim(),
        authors: (w.author || []).slice(0, 6).map((a) => `${a.given || ""} ${a.family || ""}`.trim()).filter(Boolean),
        year,
        venue: w["container-title"]?.[0] ?? null,
        doi: w.DOI ?? null,
        url: w.URL || (w.DOI ? `https://doi.org/${w.DOI}` : null),
        abstract: (w.abstract || "").slice(0, 1200),
        source: "Crossref",
      };
    })
    .filter((x) => x.title);
}

export async function crossrefMetadata(doi: string) {
  const data = await fetchJson<{
    message?: {
      title?: string[];
      author?: { given?: string; family?: string }[];
      published?: { "date-parts"?: (number | undefined)[][] };
      "container-title"?: string[];
      DOI?: string;
      URL?: string;
    };
  }>(`https://api.crossref.org/works/${encodeURIComponent(doi.trim())}`);
  const w = data?.message;
  if (!w) return null;
  return {
    title: (w.title?.[0] || "").trim(),
    authors: (w.author || []).slice(0, 8).map((a) => `${a.given || ""} ${a.family || ""}`.trim()).filter(Boolean),
    year: w.published?.["date-parts"]?.[0]?.[0] ?? null,
    venue: w["container-title"]?.[0] ?? null,
    doi: w.DOI ?? null,
    url: w.URL ?? null,
  };
}

export async function searchResearchNews(query: string, maxResults = 8): Promise<NewsItem[]> {
  const params = new URLSearchParams({
    query: query.slice(0, 180),
    mode: "ArtList",
    format: "json",
    sort: "DateDesc",
    timespan: "30d",
    maxrecords: String(Math.max(1, Math.min(maxResults, 20))),
  });
  const data = await fetchJson<{
    articles?: { title?: string; url?: string; seendate?: string; date?: string; domain?: string; sourceCommonName?: string; language?: string }[];
  }>(`https://api.gdeltproject.org/api/v2/doc/doc?${params.toString()}`, 12000);
  if (!data?.articles) return [];
  return data.articles
    .slice(0, maxResults)
    .map((a): NewsItem => ({
      title: String(a.title || "").trim().slice(0, 300),
      url: String(a.url || "").trim(),
      published_at: a.seendate || a.date || null,
      source: "GDELT",
      domain: a.domain || a.sourceCommonName || "",
      language: a.language || "",
    }))
    .filter((x) => x.title && x.url);
}

export function repoResearchQuery(repo: RepoAnalysis | null | undefined): string {
  if (!repo) return "";
  const summary = String(repo.research_summary || "");
  const detected = repo.detected || {};
  const concepts: string[] = [];
  for (const group of ["models", "datasets", "metrics"]) {
    concepts.push(...(detected[group] || []).slice(0, 4));
  }
  const repoName = (repo.repo_url || "")
    .replace(/\/+$/, "")
    .split("/")
    .pop()
    ?.replace(/\.git$/i, "")
    .replace(/[-_]/g, " ") || "";
  const tokens = summary.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) || [];
  const keywords: string[] = [];
  for (const token of tokens) {
    const low = token.toLowerCase();
    if (!REPO_QUERY_STOP.has(low) && !keywords.some((k) => k.toLowerCase() === low)) {
      keywords.push(token);
    }
    if (keywords.length >= 10) break;
  }
  const unique = Array.from(new Set([repoName, ...concepts.slice(0, 6), ...keywords].map((x) => x.trim()).filter(Boolean)));
  return unique.join(" ").slice(0, 240);
}

export function overlapScore<T extends { title: string; abstract?: string }>(
  candidateText: string,
  works: T[]
): (T & { overlap: number; matching_terms: string[] })[] {
  const terms = new Set(
    candidateText
      .split(/\s+/)
      .map((w) => w.toLowerCase().replace(/[^a-z0-9_-]/g, ""))
      .filter((w) => w.length > 3 && !TERM_STOP.has(w))
  );
  const ranked = works.map((w) => {
    const blob = `${w.title || ""} ${w.abstract || ""}`.toLowerCase();
    const hits = Array.from(terms).filter((t) => blob.includes(t)).sort();
    const score = Number((hits.length / Math.max(terms.size, 1)).toFixed(2));
    return { ...w, overlap: score, matching_terms: hits.slice(0, 8) };
  });
  ranked.sort((a, b) => b.overlap - a.overlap);
  return ranked.slice(0, 6);
}

export async function broadLiteratureCheck(query: string, maxResults = 8): Promise<LiteratureCheck> {
  const errors: string[] = [];
  const tasks: [string, Promise<unknown>][] = [
    ["OpenAlex", searchOpenAlex(query, maxResults)],
    ["Crossref", searchCrossref(query, maxResults)],
    ["arXiv", searchArxiv(query, maxResults)],
    ["GDELT news", searchResearchNews(query, Math.min(maxResults, 8))],
  ];
  const results = await Promise.allSettled(tasks.map((t) => t[1]));
  const sources: LiteratureWork[] = [];
  const news: NewsItem[] = [];
  results.forEach((res, idx) => {
    const name = tasks[idx][0];
    if (res.status === "rejected") {
      errors.push(`${name}: ${res.reason}`);
      return;
    }
    if (name === "GDELT news") {
      news.push(...(res.value as NewsItem[]));
    } else {
      sources.push(...(res.value as LiteratureWork[]));
    }
  });

  const seen = new Set<string>();
  const works: LiteratureWork[] = [];
  for (const w of sources) {
    const key = w.title.toLowerCase().replace(/\s+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    works.push(w);
  }
  return {
    query,
    works: works.slice(0, maxResults * 2),
    news: news.slice(0, maxResults),
    sources_queried: ["OpenAlex", "Crossref", "arXiv"],
    news_sources_queried: ["GDELT DOC 2.0"],
    errors,
  };
}

function escapeRx(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function analyzeTextBlobs(relFiles: string[], textBlobs: [string, string][], urlLabel: string, commitHash: string | null): RepoAnalysis {
  const readmeText =
    textBlobs.find(([rel]) => path.basename(rel).toLowerCase().startsWith("readme"))?.[1] || "";
  const summaryLines: string[] = [];
  let inCode = false;
  for (const rawLine of readmeText.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (line.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode || !line || line.startsWith("!") || line.startsWith("<") || line.startsWith("---") || line.startsWith("===") || line.startsWith("|")) {
      continue;
    }
    line = line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_#>]+/g, "").trim();
    if (line.length > 25) summaryLines.push(line);
    if (summaryLines.length >= 8) break;
  }
  const researchSummary = summaryLines.join(" ").slice(0, 1400);

  const joined = textBlobs.map(([, t]) => t.toLowerCase()).join("\n");
  const detected: Record<string, string[]> = {};
  for (const [kind, kws] of Object.entries(REPO_KEYWORDS)) {
    detected[kind] = kws.filter((kw) => new RegExp(`\\b${escapeRx(kw)}\\b`).test(joined)).sort();
  }

  const lowerFiles = relFiles.map((f) => f.toLowerCase());
  const hasName = (...names: string[]) => lowerFiles.some((f) => names.some((n) => f.includes(n)));

  const evidence: Evidence[] = [];
  for (const [rel, text] of textBlobs) {
    const lower = text.toLowerCase();
    for (const [kind, kws] of Object.entries(REPO_KEYWORDS)) {
      for (const kw of kws) {
        const rx = new RegExp(`\\b${escapeRx(kw)}\\b`);
        if (rx.test(lower)) {
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (rx.test(lines[i].toLowerCase())) {
              evidence.push({
                kind: "code_ref",
                locator: `${rel}:${i + 1}`,
                snippet: lines[i].trim().slice(0, 240),
                label: `${kind}:${kw}`,
              });
              break;
            }
          }
          if (evidence.length > 80) break;
        }
      }
      if (evidence.length > 80) break;
    }
    if (evidence.length > 80) break;
  }

  const langs = Array.from(
    new Set(relFiles.map((f) => path.extname(f).replace(/^\./, "")).filter(Boolean))
  ).sort();

  return {
    repo_url: urlLabel,
    commit_hash: commitHash,
    file_count: relFiles.length,
    files_sample: relFiles.slice(0, 120),
    research_summary: researchSummary,
    languages: langs,
    signals: {
      has_readme: hasName("readme"),
      has_tests: hasName("test", "tests/"),
      has_training_script: hasName("train"),
      has_eval_script: hasName("eval", "evaluate", "validation"),
      has_docker: hasName("dockerfile", "docker-compose"),
      has_notebook: relFiles.some((f) => f.endsWith(".ipynb")),
      has_requirements: hasName("requirements.txt", "pyproject.toml", "package.json"),
    },
    detected,
    evidence,
    analysis_note: "Heuristic static analysis (no untrusted code executed).",
  };
}

/** Static analysis of a public GitHub repository via GitHub REST API (no git binary required). */
export async function analyzeGithubRepo(repoUrl: string, options?: { skipCache?: boolean }): Promise<RepoAnalysis> {
  let parsed: URL;
  try {
    parsed = new URL(repoUrl.trim());
  } catch {
    throw new Error("Only public GitHub URLs are supported");
  }
  if (parsed.hostname !== "github.com" || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
    throw new Error("Only public GitHub URLs are supported");
  }
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length < 2) {
    throw new Error("Provide a full GitHub repository URL like https://github.com/owner/repo");
  }
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  const cacheKey = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
  const cache = getGithubCache();
  if (!options?.skipCache) {
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < GITHUB_CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const ghHeaders = githubHeaders();
  const meta = await fetchJson<{ default_branch?: string; description?: string; html_url?: string }>(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    12000,
    ghHeaders
  );
  if (!meta) {
    throw new Error("Could not fetch GitHub repository metadata (ensure the repo is public and rate limits allow access)");
  }
  const branch = meta.default_branch || "main";
  const tree = await fetchJson<{ sha?: string; tree?: { path: string; type: string; size?: number }[] }>(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    15000,
    ghHeaders
  );
  const relFiles = (tree?.tree || [])
    .filter((entry) => entry.type === "blob")
    .map((entry) => entry.path)
    .filter((p) => !p.split("/").some((seg) => SKIP_DIRS.has(seg)));

  const priorityScore = (p: string): number => {
    const base = path.basename(p).toLowerCase();
    const low = p.toLowerCase();
    if (base.startsWith("readme")) return 0;
    if (/(requirements|pyproject\.toml|package\.json|cargo\.toml|go\.mod|dockerfile)/.test(base)) return 1;
    if (/(train|eval|evaluate|benchmark|experiment|metric)/.test(low)) return 2;
    if (/(model|arch|network|agent|pipeline|retrieval|rag)/.test(low)) return 3;
    if (/^(src|app|lib)\//.test(low)) return 4;
    if (/(test|tests\/)/.test(low)) return 5;
    if (low.endsWith(".ipynb")) return 6;
    return 7;
  };

  const candidates = relFiles
    .filter((p) => {
      const ext = path.extname(p).toLowerCase();
      const base = path.basename(p).toLowerCase();
      return TEXT_EXTS.has(ext) || base === "readme" || base === "dockerfile";
    })
    .sort((a, b) => {
      const sa = priorityScore(a);
      const sb = priorityScore(b);
      if (sa !== sb) return sa - sb;
      return a.length - b.length;
    })
    .slice(0, 60);

  const rawHeaders: Record<string, string> = { "User-Agent": UA };
  if (process.env.GITHUB_TOKEN) {
    rawHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN.trim()}`;
  }

  const textBlobs: [string, string][] = [];
  const fetched = await Promise.allSettled(
    candidates.map(async (rel) => {
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${rel
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;
      const txt = await fetchText(rawUrl, 8000, rawHeaders);
      return txt ? ([rel, txt.slice(0, 120000)] as [string, string]) : null;
    })
  );
  for (const r of fetched) {
    if (r.status === "fulfilled" && r.value) textBlobs.push(r.value);
  }
  if (textBlobs.length === 0 && meta.description) {
    textBlobs.push(["README.md", meta.description]);
  }

  const analysis = analyzeTextBlobs(relFiles, textBlobs, meta.html_url || repoUrl, tree?.sha || null);
  cache.set(cacheKey, { at: Date.now(), data: analysis });
  return analysis;
}

/** Static analysis of an uploaded project ZIP archive. */
export function analyzeZipUpload(content: Buffer, filename = "project.zip"): RepoAnalysis {
  const entries = readZipBuffer(content, { maxFiles: 3000, maxTotalBytes: 60 * 1024 * 1024 });
  const relFiles = entries
    .map((e) => e.name)
    .filter((p) => !p.split("/").some((seg) => SKIP_DIRS.has(seg)));
  const relSet = new Set(relFiles);
  const textBlobs: [string, string][] = [];
  for (const e of entries) {
    if (!relSet.has(e.name)) continue;
    const ext = path.extname(e.name).toLowerCase();
    const base = path.basename(e.name).toLowerCase();
    if (TEXT_EXTS.has(ext) || base === "readme" || base === "dockerfile") {
      textBlobs.push([e.name, e.data.subarray(0, 200000).toString("utf8")]);
    }
  }
  return analyzeTextBlobs(relFiles, textBlobs, `zip:${filename}`, null);
}

export function llmConfig() {
  const apiKey = (process.env.ATLAS_LLM_API_KEY || process.env.OPENAI_API_KEY || "").trim();
  const baseUrl = (process.env.ATLAS_LLM_BASE_URL || process.env.OPENAI_BASE_URL || "").replace(/\/+$/, "");
  const model = (process.env.ATLAS_LLM_MODEL || "gpt-4o-mini").trim();
  return { enabled: Boolean(apiKey && baseUrl), base_url: baseUrl, model, api_key: apiKey };
}

async function callOpenAiCompatibleJson<T>(system: string, user: string, timeoutMs = 45000): Promise<T | null> {
  const cfg = llmConfig();
  if (!cfg.enabled) return null;
  try {
    const res = await fetch(`${cfg.base_url}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.api_key}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        response_format: { type: "json_object" },
        temperature: 0.1,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = data.choices?.[0]?.message?.content || "{}";
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function llmExtractPaper(text: string, title?: string | null) {
  return callOpenAiCompatibleJson<{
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
  }>(
    "You are a careful research-paper extraction assistant. Return ONLY JSON with keys: " +
      "title, problem, methods (list), datasets (list), metrics (list), baselines (list), " +
      "reported_results (list of {metric,value}), limitations (list), claims (list of short strings), " +
      "evidence (list of {snippet,label}) quoting the provided text verbatim. " +
      "Never invent facts; omit unknown fields or use empty lists.",
    `Title hint: ${title || "none"}\n\nPaper text:\n${text.slice(0, 16000)}`
  );
}

export async function llmCompareProject(
  paperSummaries: Record<string, unknown>[],
  repoFacts: Record<string, unknown> | null
) {
  return callOpenAiCompatibleJson<{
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
    gaps?: { priority: string; title: string; why_it_matters: string; suggested_action: string }[];
    novelty_candidates?: {
      title: string;
      type: string;
      confidence: number;
      status: string;
      description: string;
      validation_needed: string;
    }[];
    roadmap?: { priority: string; goal: string; action: string; success_criteria: string }[];
  }>(
    "You are a rigorous research-vs-code comparison assistant. Return ONLY JSON with keys: " +
      "alignment (list of {paper,category,item,status,confidence,rationale,paper_quote,code_ref}); " +
      "status must be one of Implemented, Partial, Missing, Different, Unclear and every row must cite " +
      "a paper_quote or code_ref. gaps (list of {priority,title,why_it_matters,suggested_action}); " +
      "novelty_candidates (list of {title,type,confidence,status,description,validation_needed}); " +
      "roadmap (list of {priority,goal,action,success_criteria}). " +
      "Label novelty as potentially_novel_in_provided_corpus. Never fabricate code evidence or results.",
    JSON.stringify({ papers: paperSummaries, repo: repoFacts }).slice(0, 20000)
  );
}

export function geminiConfig() {
  const model = getKnowledgeModel();
  return {
    enabled: isGeminiEnabled(),
    model,
    base_url: "https://generativelanguage.googleapis.com",
  };
}

export async function chatWithGemini(history: ChatEntry[], userMessage: string, context = "") {
  const res = await generateKnowledgeReply({
    history,
    message: userMessage,
    context,
    scope: "project",
    workspaceIncluded: Boolean(context.trim()),
    webSearch: true,
    thinkingLevel: "medium",
  });
  if (res.ok) {
    return { ok: true as const, reply: res.reply, model: res.model, sources: res.sources };
  }
  return { ok: false as const, error: res.error };
}
