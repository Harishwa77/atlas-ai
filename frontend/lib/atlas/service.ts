import crypto from "node:crypto";
import {
  analyzePaper,
  bibEntriesForProject,
  buildBibtex,
  buildDraft,
  buildExecutiveSummary,
  compareProject,
  computeAgentTrace,
} from "./analysis";
import {
  broadLiteratureCheck,
  crossrefMetadata,
  fetchArxiv,
  geminiConfig,
  llmCompareProject,
  llmConfig,
  llmExtractPaper,
  overlapScore,
  repoResearchQuery,
} from "./external";
import {
  compareProjectWithGemini,
  computeSemanticEmbeddings,
  cosineSimilarity,
  extractPaperWithGemini,
  extractPdfWithGemini,
  isGeminiEnabled,
  type GeminiComparisonResult,
  type GeminiPaperExtraction,
} from "./gemini";
import { getGroqModel, isGroqEnabled } from "./groq";
import { extractPdfLocal, type ExtractedPdf } from "./pdf";
import { ATLAS_VERSION, apiToken, getState, newId, persistState, utcNow } from "./store";
import type { AnalysisResult, Evidence, LiteratureCheck, LiteratureWork, NewsItem, PaperRecord, ProjectRecord } from "./types";

export const MAX_PAPER_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_BYTES = 60 * 1024 * 1024;

export function capabilitiesPayload() {
  const llm = llmConfig();
  const gem = geminiConfig();
  return {
    version: ATLAS_VERSION,
    storage: "in-memory (/tmp snapshot)",
    auth_required: Boolean(apiToken()),
    llm: {
      enabled: llm.enabled || gem.enabled,
      model: gem.enabled ? gem.model : llm.model,
      base_url: llm.base_url || null,
      gemini_extraction: gem.enabled,
    },
    gemini: { enabled: gem.enabled, model: gem.model },
    embeddings: { enabled: gem.enabled, model: process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-2" },
    chat: { provider: isGroqEnabled() ? `Groq (${getGroqModel()})` : "local evidence fallback" },
    ocr: {
      available: gem.enabled,
      engine: gem.enabled ? "Gemini Multimodal PDF" : null,
      setup_hint: gem.enabled ? null : "Set GEMINI_API_KEY in frontend/.env.local and restart the app to enable scanned-PDF OCR.",
    },
    exports: ["md", "tex", "bib", "docx", "zip"],
    latex_templates: ["article", "neurips", "acl", "ieee"],
    features: [
      "multi-pdf-upload",
      "local-pdf-text-extraction",
      "gemini-pdf-ocr",
      "llm-verified-extraction",
      "semantic-embeddings-overlap",
      "github-static-analysis",
      "zip-project-upload",
      "evidence-inspector",
      "broad-literature-check",
      "review-workflow",
      "measured-results-upload",
      "bibtex",
      "latex-venue-templates",
      "draft-editor-and-rewrite",
      "public-share-pages",
      "latex-docx-zip-export",
      "share-links",
      "background-jobs",
      "agent-interop",
      "gemini-research-chat",
      "automatic-open-literature-and-news",
      "repository-publication-review",
    ],
  };
}

export function getPapersForProject(project: ProjectRecord): PaperRecord[] {
  const state = getState();
  return (project.paper_ids || []).map((id) => state.papers[id]).filter(Boolean);
}

export function collectEvidence(
  project: ProjectRecord,
  query?: string | null,
  kind?: string | null,
  limit = 150
) {
  const state = getState();
  type EvRow = Evidence & { source_type: string; source_id: string; source_title: string };
  const items: EvRow[] = [];

  const add = (ev: Evidence | null | undefined, sourceType: string, sourceId: string, sourceTitle: string) => {
    if (!ev || typeof ev !== "object") return;
    items.push({
      kind: ev.kind || sourceType,
      locator: ev.locator || "",
      snippet: ev.snippet || "",
      label: ev.label || "",
      source_type: sourceType,
      source_id: sourceId,
      source_title: sourceTitle,
    });
  };

  for (const p of getPapersForProject(project)) {
    for (const ev of p.evidence || []) add(ev, "paper", p.id, p.title || "Paper");
  }
  const repo = project.repo_analysis;
  if (repo) {
    for (const ev of repo.evidence || []) add(ev, "repo", project.id, repo.repo_url || "Repository");
  }
  for (const row of project.analysis?.alignment || []) {
    add(row.paper_evidence, "paper_evidence", row.paper || "", row.item || "");
    add(row.code_evidence, "code_evidence", row.paper || "", row.item || "");
  }
  for (const r of project.measured_results || []) {
    add(r.evidence, "measured_result", r.id, r.source || "Measured result");
  }

  const seen = new Set<string>();
  let dedup: EvRow[] = [];
  for (const e of items) {
    const key = `${e.source_id}|${e.locator}|${(e.snippet || "").slice(0, 120)}|${e.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(e);
  }
  if (query && query.trim()) {
    const q = query.toLowerCase().trim();
    dedup = dedup.filter((e) =>
      `${e.snippet} ${e.label} ${e.locator} ${e.source_title}`.toLowerCase().includes(q)
    );
  }
  if (kind && kind.trim()) {
    const k = kind.toLowerCase().trim();
    dedup = dedup.filter((e) => (e.kind || "").toLowerCase().includes(k));
  }
  state.evidence[project.id] = { count: dedup.length, updated_at: utcNow() };
  return dedup.slice(0, limit);
}

function mergeVerifiedPaperExtraction(
  base: ReturnType<typeof analyzePaper>,
  llm: GeminiPaperExtraction | null,
  sourceText: string,
  engineLabel: "gemini+heuristic" | "llm+heuristic"
) {
  if (!llm) return { analyzed: base, engine: "heuristic" as const };
  const haystack = sourceText.toLowerCase().replace(/\s+/g, " ");
  const verifySnippet = (snippet: string) => {
    const clean = snippet.trim().toLowerCase().replace(/\s+/g, " ");
    return clean.length >= 12 && haystack.includes(clean.slice(0, Math.min(clean.length, 60)));
  };
  const dedup = (a: string[] = [], b: string[] = []) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of [...a, ...b]) {
      const clean = String(item || "").trim();
      const key = clean.toLowerCase();
      if (clean && !seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    }
    return out;
  };
  const verifiedEvidence: Evidence[] = [...base.evidence];
  for (const ev of llm.evidence || []) {
    if (ev?.snippet && verifySnippet(ev.snippet)) {
      verifiedEvidence.push({
        kind: "paper_quote",
        locator: engineLabel,
        snippet: ev.snippet.slice(0, 320),
        label: ev.label || "verified_claim",
      });
    }
  }
  const verifiedResults = [...(base.summary.reported_results || [])];
  for (const rr of llm.reported_results || []) {
    if (rr?.metric && rr?.value) {
      const numMatch = String(rr.value).match(/\d+(?:\.\d+)?/);
      if (numMatch && haystack.includes(numMatch[0])) {
        const exists = verifiedResults.some(
          (x) => x.metric.toLowerCase() === rr.metric.toLowerCase() && x.value === rr.value
        );
        if (!exists) verifiedResults.push({ metric: rr.metric, value: rr.value });
      }
    }
  }
  return {
    engine: engineLabel,
    analyzed: {
      ...base,
      title: base.title && base.title !== "Untitled paper" ? base.title : llm.title?.trim() || base.title,
      summary: {
        ...base.summary,
        problem: llm.problem?.trim() || base.summary.problem,
        methods: dedup(base.summary.methods, llm.methods),
        datasets: dedup(base.summary.datasets, llm.datasets),
        metrics: dedup(base.summary.metrics, llm.metrics),
        baselines: dedup(base.summary.baselines, llm.baselines),
        reported_claims: dedup(base.summary.reported_claims, llm.claims).slice(0, 10),
        reported_results: verifiedResults.slice(0, 16),
        limitations: dedup(base.summary.limitations, llm.limitations).slice(0, 8),
      },
      evidence: verifiedEvidence.slice(0, 80),
      analysis_note: `Extracted via ${engineLabel} (quotes and numbers verified against source text).`,
    },
  };
}

function mergeVerifiedComparison(
  base: AnalysisResult,
  llm: GeminiComparisonResult | null,
  engineLabel: "gemini+heuristic" | "llm+heuristic"
): AnalysisResult {
  if (!llm) return base;
  const allowedStatus = new Set(["Implemented", "Partial", "Missing", "Different", "Unclear"]);
  const allowedPrio = new Set(["P0", "P1", "P2"]);
  const mergedAlign = [...base.alignment];
  const seenAlign = new Set(mergedAlign.map((r) => `${r.paper}|${r.category}|${r.item}`.toLowerCase()));
  for (const row of llm.alignment || []) {
    if (!row?.item || !allowedStatus.has(row.status)) continue;
    if (!row.paper_quote && !row.code_ref) continue;
    const key = `${row.paper || ""}|${row.category || ""}|${row.item}`.toLowerCase();
    if (seenAlign.has(key)) continue;
    seenAlign.add(key);
    mergedAlign.push({
      paper: row.paper || "Paper",
      category: row.category || "method",
      item: row.item,
      status: row.status,
      confidence: Math.max(0.1, Math.min(0.95, Number(row.confidence) || 0.65)),
      paper_evidence: row.paper_quote ? { kind: "paper_quote", locator: engineLabel, snippet: row.paper_quote.slice(0, 260) } : null,
      code_evidence: row.code_ref ? { kind: "code_ref", locator: row.code_ref.slice(0, 120), snippet: row.rationale || row.code_ref } : null,
      note: row.rationale || `Assisted by ${engineLabel}`,
      source: engineLabel,
    });
  }
  const mergedGaps = [...base.gaps];
  const seenGaps = new Set(mergedGaps.map((g) => g.title.toLowerCase()));
  for (const g of llm.gaps || []) {
    if (!g?.title || seenGaps.has(g.title.toLowerCase())) continue;
    seenGaps.add(g.title.toLowerCase());
    mergedGaps.push({
      priority: allowedPrio.has(g.priority) ? g.priority : "P1",
      title: g.title,
      why_it_matters: g.why_it_matters || "",
      suggested_action: g.suggested_action || "",
      source: engineLabel,
    });
  }
  const mergedNovelty = [...base.novelty_candidates];
  const seenNov = new Set(mergedNovelty.map((n) => n.title.toLowerCase()));
  for (const n of llm.novelty_candidates || []) {
    if (!n?.title || seenNov.has(n.title.toLowerCase())) continue;
    seenNov.add(n.title.toLowerCase());
    mergedNovelty.push({
      title: n.title,
      type: n.type || "method",
      confidence: Math.max(0.1, Math.min(0.9, Number(n.confidence) || 0.5)),
      status: "potentially_novel_in_provided_corpus",
      description: n.description || "",
      validation_needed: n.validation_needed || "Validate against broader literature and measured experiments.",
      source: engineLabel,
    });
  }
  const mergedRoadmap = [...base.roadmap];
  for (const r of llm.roadmap || []) {
    if (!r?.action) continue;
    if (mergedRoadmap.some((x) => x.action.toLowerCase() === r.action.toLowerCase())) continue;
    mergedRoadmap.push({
      id: `R${mergedRoadmap.length + 1}`,
      priority: allowedPrio.has(r.priority) ? r.priority : "P1",
      goal: r.goal || r.action,
      action: r.action,
      success_criteria: r.success_criteria || "Verified with code/experimental evidence.",
      source: engineLabel,
    });
  }
  const finalAlign = mergedAlign.slice(0, 60);
  return {
    ...base,
    alignment: finalAlign,
    gaps: mergedGaps.slice(0, 28),
    novelty_candidates: mergedNovelty.slice(0, 16),
    roadmap: mergedRoadmap.slice(0, 16),
    summary: {
      implemented: finalAlign.filter((a) => a.status === "Implemented").length,
      partial: finalAlign.filter((a) => a.status === "Partial").length,
      missing: finalAlign.filter((a) => a.status === "Missing").length,
      different: finalAlign.filter((a) => a.status === "Different").length,
      unclear: finalAlign.filter((a) => a.status === "Unclear").length,
      evidence_count: base.summary.evidence_count,
    },
    analysis_engine: engineLabel,
    llm_note: `Augmented with ${engineLabel} structured comparison (evidence-gated).`,
  };
}

export async function rankWithOptionalEmbeddings<T extends { title: string; abstract?: string }>(
  queryText: string,
  items: T[]
): Promise<{
  ranked: (T & { overlap: number; semantic_overlap?: number; overlap_method: "semantic" | "lexical"; matching_terms: string[] })[];
  method: "semantic" | "lexical";
}> {
  const lexical = overlapScore(queryText, items);
  if (!isGeminiEnabled() || items.length === 0) {
    return {
      method: "lexical",
      ranked: lexical.map((x) => ({ ...x, overlap_method: "lexical" as const })),
    };
  }
  const probe = queryText.slice(0, 1200);
  const candidates = items.slice(0, 18);
  const texts = [probe, ...candidates.map((w) => `${w.title || ""} ${w.abstract || ""}`.slice(0, 1200))];
  const vectors = await computeSemanticEmbeddings(texts);
  if (!vectors || vectors.length !== texts.length) {
    return {
      method: "lexical",
      ranked: lexical.map((x) => ({ ...x, overlap_method: "lexical" as const })),
    };
  }
  const qVec = vectors[0];
  const lexMap = new Map(lexical.map((l) => [l.title, l]));
  const scored = candidates.map((item, idx) => {
    const sim = Math.max(0, Math.min(1, cosineSimilarity(qVec, vectors[idx + 1])));
    const rounded = Number(sim.toFixed(2));
    const lexHit = lexMap.get(item.title);
    return {
      ...item,
      overlap: rounded,
      semantic_overlap: rounded,
      overlap_method: "semantic" as const,
      matching_terms: lexHit?.matching_terms || [],
    };
  });
  scored.sort((a, b) => b.overlap - a.overlap);
  return { method: "semantic", ranked: scored.slice(0, 6) };
}

export function applyLiteratureToNovelty(analysis: AnalysisResult, literature: LiteratureCheck): void {
  const works = literature.works || [];
  for (const n of analysis.novelty_candidates || []) {
    const probe = `${n.title || ""} ${n.description || ""}`;
    const ranked = overlapScore(probe, works);
    n.external_overlap = ranked[0]?.overlap ?? 0;
    n.closest_external_work = ranked[0]?.title ?? null;
    n.external_literature_checked = true;
    n.overlap_method = "lexical";
    if (ranked[0] && ranked[0].overlap >= 0.35) {
      n.status = "overlaps_external_literature";
      n.validation_needed =
        `${n.validation_needed || ""} High term overlap (${ranked[0].overlap}) with '${ranked[0].title}'; differentiate explicitly.`.trim();
    }
  }
}

export async function runLiteratureCheck(
  projectId: string,
  query?: string | null,
  maxResults = 8
): Promise<LiteratureCheck> {
  const state = getState();
  const project = state.projects[projectId];
  if (!project) throw new Error("Project not found");
  const papers = getPapersForProject(project);
  let resolvedQuery = (query || "").trim();
  if (!resolvedQuery) {
    const parts: string[] = [project.research_question || "", project.name || ""];
    for (const p of papers.slice(0, 2)) {
      parts.push(...(p.summary?.methods || []).slice(0, 3));
    }
    const repoQuery = repoResearchQuery(project.repo_analysis);
    if (repoQuery) parts.push(repoQuery);
    resolvedQuery = parts.filter(Boolean).join(" ").trim().slice(0, 240) || project.name || "research";
  }

  const result = await broadLiteratureCheck(resolvedQuery, maxResults);
  result.checked_at = utcNow();

  const worksRanked = await rankWithOptionalEmbeddings<LiteratureWork>(resolvedQuery, result.works || []);
  const newsRanked = await rankWithOptionalEmbeddings<NewsItem>(resolvedQuery, result.news || []);
  result.ranked_works = worksRanked.ranked;
  result.ranked_news = newsRanked.ranked;
  result.overlap_method = worksRanked.method;

  if (project.analysis) {
    applyLiteratureToNovelty(project.analysis, result);
    project.paper_draft = buildDraft(project, papers, state.reviews[project.id] || []);
  }
  project.literature_check = result;
  project.updated_at = utcNow();
  persistState();
  return result;
}

export async function runProjectAnalysis(
  projectId: string,
  options?: { useLlm?: boolean }
): Promise<AnalysisResult> {
  const state = getState();
  const project = state.projects[projectId];
  if (!project) throw new Error("Project not found");
  const papers = getPapersForProject(project);
  if (papers.length === 0 && !project.repo_analysis) {
    throw new Error("Add at least one paper or connect a GitHub repo before analysis");
  }
  if (project.repo_analysis && papers.length === 0) {
    const inferred = repoResearchQuery(project.repo_analysis);
    if (inferred) {
      try {
        await runLiteratureCheck(projectId, inferred, 8);
      } catch (e) {
        project.literature_check = {
          query: inferred,
          works: [],
          news: [],
          sources_queried: [],
          errors: [`Automatic literature/news check failed: ${e instanceof Error ? e.message : String(e)}`],
          checked_at: utcNow(),
        };
      }
    }
  }
  let comparison = compareProject({
    papers,
    repo_analysis: project.repo_analysis,
    measured_results: project.measured_results || [],
  });
  comparison.analysis_engine = "heuristic";

  if (options?.useLlm) {
    const paperSummaries = papers.map((p) => ({
      title: p.title,
      methods: p.summary?.methods || [],
      datasets: p.summary?.datasets || [],
      metrics: p.summary?.metrics || [],
      baselines: p.summary?.baselines || [],
      reported_results: (p.summary?.reported_results || []).slice(0, 8),
      claims: (p.summary?.reported_claims || []).slice(0, 5),
    }));
    const repoFacts = project.repo_analysis
      ? {
          repo_url: project.repo_analysis.repo_url,
          description: project.repo_analysis.description,
          default_branch: project.repo_analysis.default_branch,
          languages: project.repo_analysis.languages,
          technology_stack: project.repo_analysis.technology_stack,
          top_level_structure: project.repo_analysis.top_level_structure,
          entrypoints: project.repo_analysis.entrypoints,
          inferred_capabilities: project.repo_analysis.inferred_capabilities,
          scan: project.repo_analysis.scan,
          signals: project.repo_analysis.signals,
          detected: project.repo_analysis.detected,
          evidence: (project.repo_analysis.evidence || []).slice(0, 50),
        }
      : null;
    if (isGeminiEnabled()) {
      const gemResult = await compareProjectWithGemini(paperSummaries, repoFacts);
      comparison = mergeVerifiedComparison(comparison, gemResult, "gemini+heuristic");
    } else if (llmConfig().enabled) {
      const llmResult = await llmCompareProject(paperSummaries, repoFacts);
      comparison = mergeVerifiedComparison(comparison, llmResult, "llm+heuristic");
    }
  }

  if (project.literature_check) {
    applyLiteratureToNovelty(comparison, project.literature_check);
  }
  comparison.agent_trace = computeAgentTrace(project, papers, comparison);
  comparison.generated_at = utcNow();
  comparison.paper_count = papers.length;
  comparison.has_repo = Boolean(project.repo_analysis);
  comparison.executive_summary = buildExecutiveSummary(project, papers, comparison);

  project.analysis = comparison;
  project.updated_at = utcNow();
  project.paper_draft = buildDraft(project, papers, state.reviews[project.id] || []);
  persistState();
  return comparison;
}

export async function createPaperFromImport(
  project: ProjectRecord,
  payload: { title?: string | null; url?: string | null; doi?: string | null; text?: string; notes?: string | null; use_llm?: boolean }
): Promise<PaperRecord> {
  const state = getState();
  const rawText = (payload.text || "").trim();
  if (!rawText && !payload.title && !payload.url && !payload.doi) {
    throw new Error("Provide at least title, URL/DOI, or paper text");
  }

  let arxivMeta: Record<string, unknown> | null = null;
  let crossrefMeta: Record<string, unknown> | null = null;
  let mergedText = rawText;
  let finalTitle = payload.title || null;

  if (payload.url && payload.url.toLowerCase().includes("arxiv.org")) {
    arxivMeta = await fetchArxiv(payload.url);
  }
  if (payload.doi) {
    crossrefMeta = await crossrefMetadata(payload.doi);
  }
  if (arxivMeta) {
    finalTitle = finalTitle || (typeof arxivMeta.title === "string" ? arxivMeta.title : null);
    const abs = typeof arxivMeta.abstract === "string" ? arxivMeta.abstract : "";
    if (abs && !mergedText.toLowerCase().includes(abs.toLowerCase())) {
      mergedText = `${mergedText}\n\nAbstract: ${abs}`.trim();
    }
  }
  if (crossrefMeta && !finalTitle && typeof crossrefMeta.title === "string") {
    finalTitle = crossrefMeta.title;
  }
  if (!mergedText) {
    mergedText = [finalTitle, payload.url, payload.doi, payload.notes].filter(Boolean).join("\n");
  }

  let analyzed = analyzePaper({
    text: mergedText,
    title: finalTitle,
    source: payload.url || payload.doi || null,
  });
  let engine: string = "heuristic";

  if (payload.use_llm) {
    if (isGeminiEnabled()) {
      const gem = await extractPaperWithGemini(mergedText, finalTitle);
      const merged = mergeVerifiedPaperExtraction(analyzed, gem, mergedText, "gemini+heuristic");
      analyzed = merged.analyzed;
      engine = merged.engine;
    } else if (llmConfig().enabled) {
      const llm = await llmExtractPaper(mergedText, finalTitle);
      const merged = mergeVerifiedPaperExtraction(analyzed, llm, mergedText, "llm+heuristic");
      analyzed = merged.analyzed;
      engine = merged.engine;
    }
  }

  const paperId = newId("pap");
  const paper: PaperRecord = {
    id: paperId,
    project_id: project.id,
    url: payload.url || null,
    doi: payload.doi || null,
    authors:
      ((arxivMeta?.authors as string[] | undefined) ||
        (crossrefMeta?.authors as string[] | undefined) ||
        []),
    year:
      (typeof arxivMeta?.published === "string" ? arxivMeta.published.slice(0, 4) : null) ||
      (crossrefMeta?.year as string | number | null) ||
      null,
    notes: payload.notes || null,
    text_excerpt: mergedText.slice(0, 8000),
    created_at: utcNow(),
    arxiv: arxivMeta,
    crossref: crossrefMeta,
    analysis_engine: engine,
    ...analyzed,
    analysis_note:
      engine !== "heuristic"
        ? analyzed.analysis_note
        : arxivMeta
        ? "Metadata/abstract auto-fetched from arXiv; full PDF text not parsed."
        : analyzed.analysis_note,
  };
  state.papers[paperId] = paper;
  project.paper_ids.push(paperId);
  project.updated_at = utcNow();
  project.analysis = null;
  project.paper_draft = null;
  persistState();
  return paper;
}

export async function createPaperFromUpload(
  project: ProjectRecord,
  filename: string,
  content: Buffer,
  title?: string | null,
  options?: { useLlm?: boolean; useOcr?: boolean }
): Promise<PaperRecord> {
  if (content.length === 0) throw new Error(`Empty file: ${filename}`);
  if (content.length > MAX_PAPER_BYTES) throw new Error(`File too large (max 25 MB): ${filename}`);

  const lower = (filename || "paper").toLowerCase();
  let text = "";
  let pageTexts: string[] | null = null;
  let sections: { section: string; page: number }[] | null = null;
  let pdfMeta: ExtractedPdf | null = null;
  let ocrUsed = false;
  let extractionNote: string | null = null;

  if (lower.endsWith(".pdf")) {
    pdfMeta = await extractPdfLocal(content);
    text = pdfMeta.text;
    pageTexts = pdfMeta.page_texts;
    sections = pdfMeta.sections;

    if (pdfMeta.scanned_or_image_only && options?.useOcr && isGeminiEnabled()) {
      const gemOcr = await extractPdfWithGemini(content, filename);
      if (gemOcr?.text) {
        ocrUsed = true;
        text = gemOcr.text;
        pageTexts = gemOcr.text
          .split(/\n?\s*---PAGE---\s*\n?/i)
          .map((p) => p.trim())
          .filter(Boolean);
        pdfMeta.extracted_pages = pageTexts.length || pdfMeta.total_pages;
        pdfMeta.char_count = text.length;
        pdfMeta.engine = "gemini-multimodal-ocr";
        pdfMeta.scanned_or_image_only = false;
        if (!pdfMeta.suggested_title && gemOcr.suggested_title) {
          pdfMeta.suggested_title = gemOcr.suggested_title;
        }
        extractionNote = `Scanned PDF transcribed via Gemini Multimodal OCR (${pdfMeta.extracted_pages} page(s), ${pdfMeta.char_count} chars).`;
      }
    }

    if (!ocrUsed) {
      if (pdfMeta.scanned_or_image_only) {
        extractionNote = isGeminiEnabled()
          ? "Limited plain text detected (scanned/image-only PDF). Re-upload with OCR enabled or paste the abstract/method text."
          : "This PDF yielded limited plain text (scanned or image-only). Add GEMINI_API_KEY to frontend/.env.local and restart to enable OCR, or paste the abstract/method text.";
      } else {
        extractionNote = `PDF text extracted via ${pdfMeta.engine}: ${pdfMeta.extracted_pages}/${pdfMeta.total_pages} pages, ${sections.length} section heading(s); page-level citations enabled.`;
      }
    }
  } else {
    text = content.toString("utf8");
  }

  const resolvedTitle =
    (title || "").trim() || pdfMeta?.suggested_title || filename || "Uploaded paper";
  if (!text.trim()) text = resolvedTitle;

  let analyzed = analyzePaper({
    text,
    title: resolvedTitle,
    source: filename,
    pageTexts,
    sections,
  });
  let engine: string = "heuristic";

  if (options?.useLlm) {
    if (isGeminiEnabled()) {
      const gem = await extractPaperWithGemini(text, resolvedTitle);
      const merged = mergeVerifiedPaperExtraction(analyzed, gem, text, "gemini+heuristic");
      analyzed = merged.analyzed;
      engine = merged.engine;
    } else if (llmConfig().enabled) {
      const llm = await llmExtractPaper(text, resolvedTitle);
      const merged = mergeVerifiedPaperExtraction(analyzed, llm, text, "llm+heuristic");
      analyzed = merged.analyzed;
      engine = merged.engine;
    }
  }

  const arxivId = pdfMeta?.identifiers.arxiv_id || null;
  const arxivMeta = arxivId ? await fetchArxiv(arxivId) : null;
  const paperId = newId("pap");
  const state = getState();

  const paper: PaperRecord = {
    id: paperId,
    project_id: project.id,
    url: arxivId ? `https://arxiv.org/abs/${arxivId}` : null,
    doi: pdfMeta?.identifiers.doi || null,
    authors: arxivMeta?.authors || [],
    year: arxivMeta?.published ? arxivMeta.published.slice(0, 4) : null,
    filename,
    bytes: content.length,
    sha256: crypto.createHash("sha256").update(content).digest("hex"),
    text_excerpt: text.slice(0, 12000),
    created_at: utcNow(),
    arxiv: arxivMeta,
    pdf: pdfMeta
      ? {
          total_pages: pdfMeta.total_pages,
          extracted_pages: pdfMeta.extracted_pages,
          char_count: pdfMeta.char_count,
          engine: pdfMeta.engine,
          ocr_used: ocrUsed,
          scanned_or_image_only: pdfMeta.scanned_or_image_only,
          identifiers: pdfMeta.identifiers,
        }
      : null,
    analysis_engine: engine,
    ...analyzed,
    analysis_note: extractionNote
      ? engine !== "heuristic"
        ? `${extractionNote} ${analyzed.analysis_note}`
        : extractionNote
      : analyzed.analysis_note,
  };

  state.papers[paperId] = paper;
  project.paper_ids.push(paperId);
  project.updated_at = utcNow();
  project.analysis = null;
  project.paper_draft = null;
  persistState();
  return paper;
}

export function seedDemoProject(): ProjectRecord {
  const state = getState();
  const projectId = newId("prj");
  const now = utcNow();
  const project: ProjectRecord = {
    id: projectId,
    name: "Demo: GNN Research Assistant",
    domain: "AI/ML",
    target_venue: "Workshop / arXiv preprint",
    research_question:
      "How can we build an evidence-backed system that compares GNN research papers with code projects and helps publish new research?",
    created_at: now,
    updated_at: now,
    paper_ids: [],
    repo_analysis: null,
    analysis: null,
    paper_draft: null,
    literature_check: null,
    measured_results: [],
    reviews: [],
    share_id: null,
  };
  state.projects[projectId] = project;

  const paperSpecs = [
    {
      title: "Semi-Supervised Classification with Graph Convolutional Networks",
      url: "https://arxiv.org/abs/1609.02907",
      text: "We propose Graph Convolutional Networks (GCN) for semi-supervised node classification. We evaluate accuracy on Cora, Citeseer, and PubMed datasets and compare against baseline methods. The method outperforms prior approaches and demonstrates effective graph representation learning. Limitations include scalability to very large graphs and sensitivity to graph structure.",
    },
    {
      title: "Graph Attention Networks",
      url: "https://arxiv.org/abs/1710.10903",
      text: "We propose Graph Attention Networks (GAT) that use attention mechanisms for node classification. We report accuracy and F1 on Cora and PubMed datasets, comparing against GCN baseline. The model improves performance by learning edge weights. Limitations include computational overhead and limited evaluation on inductive settings.",
    },
  ];
  for (const spec of paperSpecs) {
    const analyzed = analyzePaper({ text: spec.text, title: spec.title, source: spec.url });
    const pid = newId("pap");
    state.papers[pid] = {
      id: pid,
      project_id: projectId,
      url: spec.url,
      doi: null,
      notes: "Demo paper",
      text_excerpt: spec.text.slice(0, 8000),
      created_at: utcNow(),
      ...analyzed,
    };
    project.paper_ids.push(pid);
  }

  project.repo_analysis = {
    repo_url: "https://github.com/example/atlas-research-platform (sample)",
    commit_hash: "demo-sample",
    file_count: 42,
    files_sample: [
      "backend/app/main.py",
      "backend/app/services/comparison.py",
      "frontend/app/page.tsx",
      "ml/training/gnn_reproduction.py",
      "README.md",
    ],
    languages: ["py", "ts", "tsx", "md", "json"],
    signals: {
      has_readme: true,
      has_tests: false,
      has_training_script: true,
      has_eval_script: true,
      has_docker: false,
      has_notebook: false,
      has_requirements: true,
    },
    detected: {
      models: ["gcn", "gnn", "transformer"],
      datasets: ["cora"],
      metrics: ["accuracy", "f1"],
    },
    evidence: [
      { kind: "code_ref", locator: "ml/training/gnn_reproduction.py:12", snippet: "class GCN(torch.nn.Module):", label: "models:gcn" },
      { kind: "code_ref", locator: "ml/training/gnn_reproduction.py:53", snippet: "accuracy = float((pred[data.test_mask] == data.y[data.test_mask]).float().mean())", label: "metrics:accuracy" },
      { kind: "code_ref", locator: "backend/app/main.py:1", snippet: "FastAPI app exposing paper/repo analysis endpoints", label: "models:transformer" },
      { kind: "code_ref", locator: "README.md:1", snippet: "# ATLAS - Research-to-Paper Intelligence Platform", label: "project:readme" },
    ],
    analysis_note: "Sample repo analysis (preloaded demo). Connect a real GitHub repo to replace this.",
  };

  const papers = getPapersForProject(project);
  const comparison = compareProject({ papers, repo_analysis: project.repo_analysis });
  comparison.analysis_engine = "heuristic";
  comparison.agent_trace = computeAgentTrace(project, papers, comparison);
  comparison.generated_at = utcNow();
  comparison.paper_count = papers.length;
  comparison.has_repo = true;
  comparison.executive_summary = buildExecutiveSummary(project, papers, comparison);

  project.analysis = comparison;
  project.paper_draft = buildDraft(project, papers, []);
  project.updated_at = utcNow();
  persistState();
  return project;
}

export function buildChatContext(project: ProjectRecord): string {
  const analysis = project.analysis;
  const summary = analysis?.executive_summary;
  const papers = getPapersForProject(project);
  const paperLines = papers.map((p) => {
    const s = p.summary || {};
    return `- ${p.title}: methods=${JSON.stringify((s.methods || []).slice(0, 6))}, datasets=${JSON.stringify((s.datasets || []).slice(0, 6))}, metrics=${JSON.stringify((s.metrics || []).slice(0, 6))}, reported_results=${JSON.stringify((s.reported_results || []).slice(0, 4))}, claims=${JSON.stringify((s.reported_claims || []).slice(0, 2))}`;
  });
  const repo = project.repo_analysis;
  const repoAlgorithmEvidence = (repo?.evidence || [])
    .filter((e) => e.label?.startsWith("models:"))
    .slice(0, 32)
    .map((e) => `- ${e.locator}: ${e.snippet}`);
  const evLines = collectEvidence(project, null, null, 40).map(
    (e) => `- [${e.kind}] ${e.locator}: ${String(e.snippet || "").slice(0, 220)}`
  );
  const lines = [
    `Project: ${project.name} | domain=${project.domain} | venue=${project.target_venue || "n/a"}`,
    `Research question: ${project.research_question || "n/a"}`,
    `Overview: ${summary?.overview || "No analysis run yet."}`,
    "PAPERS:\n" + (paperLines.join("\n") || "- none"),
    `REPO: ${repo?.repo_url || "none"} | description=${repo?.description || "n/a"} | branch=${repo?.default_branch || "n/a"} | files=${repo?.file_count ?? 0} | scanned_text_files=${repo?.scan?.files_read ?? 0}/${repo?.scan?.text_candidate_count ?? 0} | languages=${JSON.stringify((repo?.languages || []).slice(0, 12))} | stack=${JSON.stringify(repo?.technology_stack || [])} | signals=${JSON.stringify(repo?.signals || {})}`,
    `REPOSITORY STRUCTURE: ${JSON.stringify(repo?.top_level_structure || [])}`,
    `REPOSITORY ENTRY POINTS: ${JSON.stringify(repo?.entrypoints || [])}`,
    `REPOSITORY CAPABILITIES: ${JSON.stringify(repo?.inferred_capabilities || [])}`,
    `REPOSITORY ALGORITHM / MODEL TERMS: ${JSON.stringify(repo?.detected?.models || [])}`,
    "REPOSITORY ALGORITHM SOURCE EVIDENCE:\n" + (repoAlgorithmEvidence.join("\n") || "- No matching algorithm/model keyword evidence was found in scanned files."),
    `REPOSITORY SUMMARY: ${repo?.research_summary || "none"}`,
    "ALIGNMENT:\n" +
      ((analysis?.alignment || [])
        .slice(0, 30)
        .map((a) => `- ${a.status} | ${a.item} | ${a.paper_evidence?.locator || ""} | ${a.code_evidence?.locator || ""}`)
        .join("\n") || "- none"),
    "IMPLEMENTED:\n" + ((summary?.implemented || []).map((x) => `- ${String(x.item || "")}`).join("\n") || "- none"),
    "MISSING / UNCLEAR:\n" + ((summary?.missing || []).map((x) => `- ${String(x.item || "")}`).join("\n") || "- none"),
    "INNOVATION CANDIDATES:\n" +
      ((summary?.innovations || []).map((n) => `- ${String(n.title || "")}: ${String(n.description || "")}`).join("\n") || "- none"),
    "GAPS:\n" +
      ((summary?.priority_gaps || []).map((g) => `- ${String(g.priority || "")} ${String(g.title || "")}: ${String(g.suggested_action || "")}`).join("\n") || "- none"),
    "PUBLISHING STEPS:\n" + ((summary?.publishing_steps || []).map((s) => `- ${s}`).join("\n") || "- none"),
    "MEASURED RESULTS:\n" +
      ((project.measured_results || []).slice(0, 12).map((r) => `- ${r.source}: ${JSON.stringify(r.fields)}`).join("\n") || "- none uploaded"),
    "EVIDENCE EXCERPTS:\n" + (evLines.join("\n") || "- none"),
  ];
  return lines.join("\n").slice(0, 26000);
}

export function localChatReply(project: ProjectRecord, message: string): string {
  const summary = project.analysis?.executive_summary;
  const q = message.toLowerCase();
  if (/\b(algorithm|algorithms|model|models|method|methods|technique|techniques)\b/.test(q)) {
    const repo = project.repo_analysis;
    if (!repo) return "I don’t have a repository scan for this project yet. Connect a GitHub repository or upload its ZIP first.";
    const methods = repo.detected?.models || [];
    const evidence = (repo.evidence || []).filter((item) => item.label?.startsWith("models:"));
    if (methods.length === 0) {
      return `I couldn’t identify algorithm or model names in the scanned repository text. The scan read ${repo.scan?.files_read ?? 0} of ${repo.scan?.text_candidate_count ?? 0} eligible files. Check key files such as ${(repo.key_files || []).slice(0, 8).join(", ") || "the README and source entry points"}.`;
    }
    const rows = methods.slice(0, 20).map((method) => {
      const refs = evidence.filter((item) => item.label === `models:${method}`).slice(0, 3);
      return `- **${method}**${refs.length ? ` — mentioned at ${refs.map((item) => item.locator).join(", ")}` : " — mentioned in scanned repository text"}`;
    });
    return `**Algorithm and model terms found in the repository scan**\n${rows.join("\n")}\n\nThese are static text matches, not proof that each method is active in the runtime path. Verify the cited code before describing them as implemented.`;
  }
  if (/implement|built|done|covered/.test(q)) {
    const items = (summary?.implemented || []) as { item?: string; paper?: string }[];
    return (
      "**Implemented (with evidence)**\n" +
      items.slice(0, 12).map((x) => `- ${x.item} (${x.paper})`).join("\n") +
      (items.length === 0 ? "\n\nNo implemented items found yet — check the alignment matrix." : "")
    );
  }
  if (/miss|gap|lack|todo/.test(q)) {
    const items = (summary?.missing || []) as { item?: string }[];
    const gaps = (summary?.priority_gaps || []) as { priority?: string; title?: string; suggested_action?: string }[];
    return (
      "**Missing / unclear vs papers**\n" +
      items.slice(0, 12).map((x) => `- ${x.item}`).join("\n") +
      "\n\n**Priority gaps**\n" +
      gaps.slice(0, 6).map((g) => `- ${g.priority}: ${g.title} → ${g.suggested_action}`).join("\n")
    );
  }
  if (/innovat|novel|new|contribution/.test(q)) {
    const items = (summary?.innovations || []) as { title?: string; description?: string; validation_needed?: string }[];
    return (
      "**Potential innovations (relative to provided papers only):**\n" +
      items
        .slice(0, 8)
        .map((n) => `- ${n.title}: ${n.description} — validate: ${n.validation_needed}`)
        .join("\n") +
      "\n\nRun a broader literature check and measured experiments before claiming novelty."
    );
  }
  if (/publish|paper|draft|write|venue|submit/.test(q)) {
    return (
      "**Publishing checklist**\n" +
      (summary?.publishing_steps || []).map((s) => `- ${s}`).join("\n") +
      "\n\nUse **Generate paper draft** and export `.md/.tex/.bib/.docx/.zip`. Measured results must be uploaded; ATLAS will not fabricate them."
    );
  }
  return (
    (summary?.overview || "No analysis run yet.") +
    "\n\nAsk me: *what is implemented?*, *what is missing?*, *what are the innovations?*, *how do I publish this?*, or *summarize the papers*. Set `GROQ_API_KEY` on the server for free-form evidence-grounded Groq replies."
  );
}

export function getDraftAndBib(project: ProjectRecord) {
  const papers = getPapersForProject(project);
  const reviews = getState().reviews[project.id] || [];
  const draft = project.paper_draft || buildDraft(project, papers, reviews);
  const entries = bibEntriesForProject(project, papers);
  const bib = buildBibtex(entries);
  return { draft, bib, entries };
}

export function parseCsvRows(csvText: string): Record<string, string>[] {
  const lines = csvText.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = parseLine(lines[0]);
  return lines.slice(1).map((line) => {
    const vals = parseLine(line);
    const row: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (h) row[h] = vals[i] ?? "";
    });
    return row;
  });
}

export function publicOrigin(req: Request): string {
  const fwdHost = req.headers.get("x-forwarded-host");
  const host = fwdHost || req.headers.get("host") || "localhost:3000";
  const proto = (req.headers.get("x-forwarded-proto") || "http").split(",")[0].trim();
  return `${proto}://${host}`;
}
