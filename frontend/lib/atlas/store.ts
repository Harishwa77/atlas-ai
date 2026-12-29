import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AtlasState, JobRecord, ProjectRecord } from "./types";

export const ATLAS_VERSION = "0.7.0";
const STATE_FILE = path.join("/tmp", "atlas_state.json");

const globalForAtlas = globalThis as unknown as {
  __atlasState?: AtlasState;
};

function emptyState(): AtlasState {
  return {
    projects: {},
    papers: {},
    experiments: {},
    evidence: {},
    shares: {},
    jobs: {},
    reviews: {},
    chats: {},
    global_chat: [],
  };
}

export function getState(): AtlasState {
  if (!globalForAtlas.__atlasState) {
    try {
      if (fs.existsSync(STATE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) as Partial<AtlasState>;
        globalForAtlas.__atlasState = {
          ...emptyState(),
          ...parsed,
        };
      } else {
        globalForAtlas.__atlasState = emptyState();
      }
    } catch {
      globalForAtlas.__atlasState = emptyState();
    }
  }
  return globalForAtlas.__atlasState;
}

export function persistState(): void {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(getState()), "utf8");
  } catch {
    // Ephemeral in-memory fallback if /tmp is not writable
  }
}

export function utcNow(): string {
  return new Date().toISOString();
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString("hex")}`;
}

export function newShareId(): string {
  return "shr_" + crypto.randomBytes(9).toString("base64url");
}

export function apiToken(): string | null {
  const token = (process.env.ATLAS_API_TOKEN || "").trim();
  return token || null;
}

export function isAuthorized(req: Request): boolean {
  const token = apiToken();
  if (!token) return true;
  const xKey = req.headers.get("x-api-key") || "";
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const supplied = xKey || bearer;
  if (!supplied || supplied.length !== token.length) return false;
  return crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(token));
}

export function projectView(project: ProjectRecord) {
  const state = getState();
  const papers = (project.paper_ids || [])
    .map((pid) => state.papers[pid])
    .filter(Boolean);
  return {
    ...project,
    papers,
    reviews: [...(state.reviews[project.id] || [])],
    share_url: project.share_id ? `/share/${project.share_id}` : null,
    share_json_url: project.share_id ? `/api/v1/shares/${project.share_id}` : null,
  };
}

export function submitJob(
  kind: string,
  fn: () => Promise<unknown> | unknown
): JobRecord {
  const state = getState();
  const id = newId("job");
  const now = utcNow();
  const job: JobRecord = {
    id,
    kind,
    status: "queued",
    created_at: now,
    updated_at: now,
    result: null,
    error: null,
  };
  state.jobs[id] = job;
  persistState();

  Promise.resolve()
    .then(async () => {
      job.status = "running";
      job.updated_at = utcNow();
      persistState();
      const result = await fn();
      job.status = "completed";
      job.result = result;
      job.updated_at = utcNow();
      persistState();
    })
    .catch((err: unknown) => {
      job.status = "failed";
      job.error = err instanceof Error ? err.message : String(err);
      job.updated_at = utcNow();
      persistState();
    });

  return job;
}
