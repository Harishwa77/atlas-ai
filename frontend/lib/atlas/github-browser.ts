import type { GithubRepoMetadata, GithubRepoSnapshot } from "./github-shared";

const FILE_LIMIT = 40;
const FILE_BYTES_LIMIT = 120_000;
const TOTAL_BYTES_LIMIT = 8 * 1024 * 1024;
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "__pycache__", "dist", "build", ".venv", "venv", "target", "coverage"]);
const TEXT_EXTS = new Set([
  ".py", ".md", ".txt", ".json", ".yaml", ".yml", ".toml", ".cfg", ".ini", ".ipynb",
  ".ts", ".tsx", ".js", ".jsx", ".rs", ".go", ".java", ".cpp", ".c", ".h", ".sql", ".sh",
]);
const snapshots = new Map<string, { at: number; value: GithubRepoSnapshot }>();

type GithubTreeEntry = { path: string; type: string; sha?: string; size?: number };

function priority(path: string): number {
  const lower = path.toLowerCase();
  const name = lower.split("/").pop() || lower;
  if (/^readme(?:\.|$)/.test(name)) return 0;
  if (/^(pyproject\.toml|package\.json|requirements\.txt|cargo\.toml|go\.mod|dockerfile)$/.test(name)) return 1;
  if (/^(main|app|index|server|cli|__main__)(\.[^.]+)?$/.test(name)) return 2;
  if (/^(train|training|evaluate|eval|benchmark)(\.[^.]+)?$/.test(name)) return 3;
  if (/^(src|app|lib|backend|frontend)\//.test(lower)) return 4;
  if (/^(test|tests|spec|specs)\//.test(lower)) return 5;
  if (lower.includes("\.github/workflows/")) return 6;
  return 10;
}

async function githubJson<T>(url: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/vnd.github+json" },
      credentials: "omit",
      cache: "no-store",
    });
  } catch {
    throw new Error("Your browser could not reach GitHub's API. Check browser/network access to api.github.com, then retry.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string } | null;
    if (response.status === 404) throw new Error("GitHub says this repository was not found or is not public. Check the owner and repository name.");
    if (response.status === 403 && (response.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(body?.message || ""))) {
      throw new Error("GitHub's unauthenticated API rate limit is reached. Wait for the reset, then retry.");
    }
    throw new Error(`GitHub API returned HTTP ${response.status}${body?.message ? `: ${body.message}` : "."}`);
  }
  return await response.json() as T;
}

function decodeBase64Utf8(value: string): string {
  const binary = atob(value.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await task(items[index]);
    }
  }));
  return results;
}

export async function fetchGithubSnapshot(repoUrl: string): Promise<GithubRepoSnapshot> {
  let parsed: URL;
  try {
    parsed = new URL(repoUrl.trim());
  } catch {
    throw new Error("Enter a valid public GitHub repository URL.");
  }
  if (parsed.hostname.toLowerCase() !== "github.com" || !["https:", "http:"].includes(parsed.protocol)) {
    throw new Error("Only public GitHub URLs are supported.");
  }
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length < 2) throw new Error("Enter a full GitHub URL such as https://github.com/owner/repository.");
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  const key = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
  const cached = snapshots.get(key);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.value;

  const api = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const meta = await githubJson<GithubRepoMetadata>(api);
  const branch = meta.default_branch || "main";
  const tree = await githubJson<{ sha?: string; truncated?: boolean; tree?: GithubTreeEntry[] }>(
    `${api}/git/trees/${encodeURIComponent(branch)}?recursive=1`
  );
  if (!tree.tree) throw new Error("GitHub returned no repository tree. Check that the repository is public and retry.");

  const paths = tree.tree
    .filter((entry) => entry.type === "blob" && !entry.path.split("/").some((part) => SKIP_DIRS.has(part)))
    .map((entry) => entry.path);
  const textEntries = tree.tree
    .filter((entry) => {
      if (entry.type !== "blob" || !entry.sha || (entry.size ?? 0) > FILE_BYTES_LIMIT) return false;
      if (entry.path.split("/").some((part) => SKIP_DIRS.has(part))) return false;
      const ext = `.${(entry.path.split(".").pop() || "").toLowerCase()}`;
      const name = (entry.path.split("/").pop() || "").toLowerCase();
      return TEXT_EXTS.has(ext) || name === "readme" || name === "dockerfile";
    })
    .sort((a, b) => priority(a.path) - priority(b.path) || a.path.length - b.path.length);

  const chosen: GithubTreeEntry[] = [];
  let reservedBytes = 0;
  for (const entry of textEntries) {
    const size = entry.size || 0;
    if (chosen.length >= FILE_LIMIT) break;
    if (reservedBytes + size > TOTAL_BYTES_LIMIT) continue;
    chosen.push(entry);
    reservedBytes += size;
  }

  const files = await mapWithConcurrency(chosen, 5, async (entry): Promise<[string, string] | null> => {
    const blob = await githubJson<{ content?: string; encoding?: string }>(`${api}/git/blobs/${entry.sha}`);
    if (blob.encoding !== "base64" || !blob.content) return null;
    const text = decodeBase64Utf8(blob.content);
    return [entry.path, text.slice(0, FILE_BYTES_LIMIT)];
  });
  const commit = await githubJson<{ sha?: string }>(`${api}/commits/${encodeURIComponent(branch)}`);
  const snapshot: GithubRepoSnapshot = {
    repo_url: meta.html_url || `https://github.com/${owner}/${repo}`,
    meta: { ...meta, default_branch: branch },
    paths,
    tree_sha: tree.sha || null,
    commit_sha: commit.sha || null,
    tree_complete: tree.truncated !== true,
    text_candidate_count: textEntries.length,
    files: files.filter((file): file is [string, string] => file !== null),
  };
  snapshots.set(key, { at: Date.now(), value: snapshot });
  return snapshot;
}
