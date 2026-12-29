import { buildChatContext, collectEvidence, getPapersForProject } from "./service";
import { getState } from "./store";
import type { ProjectRecord } from "./types";

export type KnowledgeSummary = {
  projectsCount: number;
  papersCount: number;
  reposCount: number;
  evidenceCount: number;
  resultsCount: number;
  reviewsCount: number;
  literatureWorksCount: number;
  experimentsCount: number;
};

const ATLAS_PLATFORM_GUIDE = [
  "ATLAS PLATFORM KNOWLEDGE:",
  "- Purpose: Research-to-Paper Intelligence Platform comparing research papers with code repositories to surface alignment, evidence-backed gaps, novelty candidates, literature overlap, roadmaps, and publishable drafts.",
  "- Views: Overview (PDF/URL/text paper ingestion, GitHub/ZIP repo static analysis, alignment matrix, gaps, novelty, roadmap, draft preview), Knowledge Chat (all-knowledge AI assistant combining workspace + live Google Search + general knowledge), Evidence & Reviews (searchable citations & review decisions), Literature & Results (OpenAlex/arXiv/Crossref/GDELT checks & CSV/JSON measured results), Exports & Sharing (.md, .tex, .bib, .docx, .zip & read-only share links), Agent API (A2A discovery & task invocation).",
  "- Honesty policy: ATLAS never fabricates experimental metrics, DOIs, or code citations. Measured results come strictly from uploaded CSV/JSON rows.",
  "- Runtime: Full-stack Next.js application with pure-Node static analysis, ZIP/PDF parsing, OpenAlex/arXiv/Crossref/GDELT live lookups, and server-side Gemini Interactions API (gemini-helium) with Google Search grounding.",
].join("\n");

function tokenizeQuery(query: string): string[] {
  const stop = new Set([
    "the", "and", "for", "with", "that", "this", "from", "what", "when", "where", "which",
    "how", "why", "are", "was", "were", "can", "could", "should", "would", "have", "has",
    "had", "about", "into", "all", "your", "our", "you", "please", "tell", "give", "show",
  ]);
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9_-]+/)
        .filter((w) => w.length >= 3 && !stop.has(w))
    )
  ).slice(0, 14);
}

function relevanceScore(text: string, terms: string[]): number {
  if (terms.length === 0) return 0;
  const low = text.toLowerCase();
  let score = 0;
  for (const t of terms) {
    if (low.includes(t)) score += 1;
  }
  return score;
}

export function buildAllKnowledgeSummary(): KnowledgeSummary {
  const state = getState();
  const projects = Object.values(state.projects);
  const papers = Object.values(state.papers);
  let reposCount = 0;
  let resultsCount = 0;
  let reviewsCount = 0;
  let literatureWorksCount = 0;
  let evidenceCount = 0;

  for (const p of projects) {
    if (p.repo_analysis) reposCount += 1;
    resultsCount += p.measured_results?.length ?? 0;
    reviewsCount += (state.reviews[p.id] || []).length;
    literatureWorksCount += p.literature_check?.works?.length ?? 0;
    const evItems = collectEvidence(p, null, null, 200);
    evidenceCount += evItems.length;
  }

  return {
    projectsCount: projects.length,
    papersCount: papers.length,
    reposCount,
    evidenceCount,
    resultsCount,
    reviewsCount,
    literatureWorksCount,
    experimentsCount: Object.keys(state.experiments).length,
  };
}

function summarizeProjectCompact(project: ProjectRecord, terms: string[]): string {
  const state = getState();
  const papers = getPapersForProject(project);
  const repo = project.repo_analysis;
  const analysis = project.analysis;
  const reviews = state.reviews[project.id] || [];
  const lines: string[] = [];

  lines.push(
    `### Project: ${project.name} (id=${project.id}, domain=${project.domain}${project.target_venue ? `, venue=${project.target_venue}` : ""})`
  );
  if (project.research_question) {
    lines.push(`Research question: ${project.research_question}`);
  }
  if (analysis?.readiness) {
    lines.push(
      `Readiness: ${analysis.readiness.score}/100 (${analysis.readiness.label}) | Alignment=${analysis.readiness.breakdown.paper_alignment}%, Repo=${analysis.readiness.breakdown.repo_maturity}%, Evidence=${analysis.readiness.breakdown.evidence_density}%`
    );
  }
  if (analysis?.executive_summary?.overview) {
    lines.push(`Overview: ${analysis.executive_summary.overview}`);
  }
  if (papers.length > 0) {
    lines.push("Papers:");
    for (const p of papers.slice(0, 12)) {
      const s = p.summary || {};
      const meta = [
        p.year ? `year=${p.year}` : "",
        p.doi ? `doi=${p.doi}` : "",
        p.url ? `url=${p.url}` : "",
        s.methods?.length ? `methods=${s.methods.slice(0, 6).join(", ")}` : "",
        s.datasets?.length ? `datasets=${s.datasets.slice(0, 6).join(", ")}` : "",
        s.metrics?.length ? `metrics=${s.metrics.slice(0, 6).join(", ")}` : "",
        s.baselines?.length ? `baselines=${s.baselines.slice(0, 5).join(", ")}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
      lines.push(`- ${p.title}${meta ? ` (${meta})` : ""}`);
      if (s.reported_claims?.length) {
        lines.push(`  Claims: ${s.reported_claims.slice(0, 2).join(" ; ")}`);
      }
      if (s.reported_results?.length) {
        lines.push(
          `  Reported results: ${s.reported_results.slice(0, 5).map((r) => `${r.metric}=${r.value}`).join(", ")}`
        );
      }
      if (s.limitations?.length) {
        lines.push(`  Paper limitations: ${s.limitations.slice(0, 2).join(" ; ")}`);
      }
      if (p.text_excerpt && relevanceScore(`${p.title} ${p.text_excerpt}`, terms) > 0) {
        lines.push(`  Excerpt: ${p.text_excerpt.slice(0, 550).replace(/\s+/g, " ")}`);
      }
    }
  }
  if (repo) {
    lines.push(
      `Repository: ${repo.repo_url} | description=${repo.description || "n/a"} | branch=${repo.default_branch || "n/a"} | files=${repo.file_count} | scanned text=${repo.scan?.files_read ?? 0}/${repo.scan?.text_candidate_count ?? 0} | languages=${repo.languages.slice(0, 12).join(", ")} | detected=${JSON.stringify(repo.detected)}`
    );
    if (repo.research_summary) {
      lines.push(`Repo summary: ${repo.research_summary.slice(0, 1000)}`);
    }
    lines.push(`Repository algorithm/model terms found in scanned text: ${(repo.detected?.models || []).join(", ") || "none detected"}`);
    const algorithmEvidence = (repo.evidence || [])
      .filter((e) => e.label?.startsWith("models:"))
      .slice(0, 12)
      .map((e) => `${e.locator}: ${e.snippet}`);
    if (algorithmEvidence.length) lines.push(`Repository algorithm evidence: ${algorithmEvidence.join(" | ")}`);
    if (repo.technology_stack?.length) lines.push(`Repo technology stack: ${repo.technology_stack.join(", ")}`);
    if (repo.top_level_structure?.length) lines.push(`Repo structure: ${repo.top_level_structure.map((x) => `${x.name} (${x.role}, ${x.file_count} files)`).join("; ")}`);
    if (repo.entrypoints?.length) lines.push(`Repo likely entry points: ${repo.entrypoints.slice(0, 20).join(", ")}`);
    if (repo.inferred_capabilities?.length) lines.push(`Repo scan findings: ${repo.inferred_capabilities.join("; ")}`);
    if (repo.scan?.note) lines.push(`Repo scan coverage: ${repo.scan.note}`);
  }
  if (analysis?.gaps?.length) {
    lines.push(
      "Gaps: " +
        analysis.gaps
          .slice(0, 6)
          .map((g) => `[${g.priority}] ${g.title} — ${g.suggested_action}`)
          .join(" | ")
    );
  }
  if (analysis?.novelty_candidates?.length) {
    lines.push(
      "Novelty candidates: " +
        analysis.novelty_candidates
          .slice(0, 6)
          .map(
            (n) =>
              `${n.title} (${n.status}${typeof n.external_overlap === "number" ? `, overlap=${n.external_overlap}` : ""}): ${n.description}`
          )
          .join(" | ")
    );
  }
  if (analysis?.roadmap?.length) {
    lines.push(
      "Roadmap: " +
        analysis.roadmap
          .slice(0, 5)
          .map((r) => `[${r.priority}] ${r.action}`)
          .join(" | ")
    );
  }
  if (project.measured_results?.length) {
    lines.push(
      "Measured results: " +
        project.measured_results
          .slice(0, 8)
          .map((r) => `${r.source}#${r.row}: ${JSON.stringify(r.fields)}`)
          .join(" | ")
    );
  }
  if (reviews.length > 0) {
    lines.push(
      "Review decisions: " +
        reviews
          .slice(-8)
          .map((r) => `${r.item_type}:${r.item_key}=${r.decision}`)
          .join(" | ")
    );
  }
  if (project.literature_check?.works?.length) {
    lines.push(
      `Literature check (query="${project.literature_check.query}"): ` +
        project.literature_check.works
          .slice(0, 8)
          .map((w) => `${w.title} (${w.year ?? "?"}, ${w.source || "lit"}${w.doi ? `, doi:${w.doi}` : ""})`)
          .join(" | ")
    );
  }
  if (project.literature_check?.news?.length) {
    lines.push(
      "Recent news: " +
        project.literature_check.news
          .slice(0, 5)
          .map((n) => `${n.title} (${n.domain || n.source || "news"})`)
          .join(" | ")
    );
  }

  return lines.join("\n");
}

export function buildAllKnowledgeContext(options: {
  query: string;
  projectId?: string | null;
  scope: "all" | "project" | "general";
  maxChars?: number;
}): string {
  const { query, projectId, scope, maxChars = 36000 } = options;
  if (scope === "general") {
    return ATLAS_PLATFORM_GUIDE;
  }

  const state = getState();
  const terms = tokenizeQuery(query);

  if (scope === "project" && projectId && state.projects[projectId]) {
    const focused = state.projects[projectId];
    return [ATLAS_PLATFORM_GUIDE, "", buildChatContext(focused)].join("\n").slice(0, maxChars);
  }

  const projects = Object.values(state.projects);
  const sections: string[] = [ATLAS_PLATFORM_GUIDE];

  if (projects.length === 0) {
    sections.push(
      "WORKSPACE STATUS: No projects have been created in this ATLAS workspace yet. You can guide the user to create a project, load the demo, or paste a GitHub repository URL, and answer any general/research/web question directly."
    );
    return sections.join("\n\n");
  }

  const summary = buildAllKnowledgeSummary();
  sections.push(
    `WORKSPACE OVERVIEW: ${summary.projectsCount} project(s), ${summary.papersCount} paper(s), ${summary.reposCount} repo scan(s), ${summary.evidenceCount} evidence item(s), ${summary.literatureWorksCount} literature reference(s), ${summary.resultsCount} measured result row(s), ${summary.reviewsCount} review decision(s).`
  );

  // If a project is currently open, include its full detailed evidence first
  if (projectId && state.projects[projectId]) {
    sections.push(
      `## Active Project (Detailed)\n${buildChatContext(state.projects[projectId])}`
    );
  }

  // Sort remaining projects by relevance to query
  const others = projects
    .filter((p) => p.id !== projectId)
    .sort((a, b) => {
      const scoreA = relevanceScore(
        `${a.name} ${a.domain} ${a.research_question || ""} ${a.repo_analysis?.repo_url || ""}`,
        terms
      );
      const scoreB = relevanceScore(
        `${b.name} ${b.domain} ${b.research_question || ""} ${b.repo_analysis?.repo_url || ""}`,
        terms
      );
      if (scoreB !== scoreA) return scoreB - scoreA;
      return (b.updated_at || "").localeCompare(a.updated_at || "");
    });

  if (others.length > 0) {
    sections.push("## All Other Workspace Projects");
    for (const p of others) {
      sections.push(summarizeProjectCompact(p, terms));
    }
  }

  // Add top query-matched evidence snippets across all projects
  if (terms.length > 0) {
    const matchedEvidence: { score: number; line: string }[] = [];
    for (const p of projects) {
      const evs = collectEvidence(p, null, null, 80);
      for (const e of evs) {
        const hay = `${p.name} ${e.source_title} ${e.label} ${e.locator} ${e.snippet}`;
        const score = relevanceScore(hay, terms);
        if (score > 0) {
          matchedEvidence.push({
            score,
            line: `- [${p.name} | ${e.kind}] ${e.locator}: ${String(e.snippet || "").slice(0, 220)}`,
          });
        }
      }
    }
    matchedEvidence.sort((a, b) => b.score - a.score);
    if (matchedEvidence.length > 0) {
      sections.push(
        "## Query-Matched Evidence Citations\n" +
          matchedEvidence.slice(0, 24).map((x) => x.line).join("\n")
      );
    }
  }

  // Include recent experiment records if any
  const experiments = Object.values(state.experiments).slice(-5);
  if (experiments.length > 0) {
    sections.push(
      "## Recorded Experiments\n" +
        experiments
          .map(
            (e) =>
              `- ${e.id} (${e.benchmark}, status=${e.status}): ${JSON.stringify(e.metrics || {}).slice(0, 240)}`
          )
          .join("\n")
    );
  }

  return sections.join("\n\n").slice(0, maxChars);
}
