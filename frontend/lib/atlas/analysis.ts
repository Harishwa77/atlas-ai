import zlib from "node:zlib";
import type {
  AgentStep,
  AlignmentRow,
  AnalysisResult,
  BibEntry,
  Draft,
  Evidence,
  ExecutiveSummary,
  Gap,
  LatexTemplate,
  LiteratureCheck,
  Novelty,
  PaperRecord,
  ProjectRecord,
  ProjectReview,
  RepoAnalysis,
  RoadmapItem,
  SuggestedExperiment,
} from "./types";
import { utcNow } from "./store";
import { createZipBuffer } from "./zip";

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "to", "of", "for", "on", "in", "with", "by",
  "is", "are", "be", "this", "that", "we", "our", "it", "as", "from",
  "using", "use", "based", "paper", "project", "show", "shows", "into", "can",
]);

const METHOD_TERMS = [
  // Graph & classic deep learning
  "graph neural network", "gnn", "gcn", "graphsage", "gat", "transformer", "attention",
  "cnn", "resnet", "vit", "vision transformer", "rnn", "lstm", "gru", "mlp",
  "autoencoder", "vae", "gan", "diffusion", "flow matching", "classifier", "regression",
  "encoder", "decoder", "contrastive learning", "self-supervised", "semi-supervised",
  // LLMs, NLP, IR, Agents
  "llm", "large language model", "rag", "retrieval-augmented generation", "retrieval",
  "fine-tuning", "lora", "qlora", "peft", "rlhf", "dpo", "prompt engineering",
  "chain-of-thought", "agent", "multi-agent", "tool use", "embedding", "reranker",
  "bm25", "bert", "roberta", "t5", "gpt", "llama", "mistral", "gemini", "claude",
  // RL, Tabular, Optimization
  "reinforcement learning", "ppo", "dqn", "sac", "mcts", "xgboost", "lightgbm",
  "catboost", "random forest", "svm", "gradient boosting", "bayesian optimization",
  "federated learning", "distillation", "quantization", "pruning", "mixture of experts",
  // Systems, Databases, Security, Bio, Physics, Time-series
  "distributed", "sharding", "caching", "consensus", "raft", "hnsw", "vector index",
  "zero-knowledge", "differential privacy", "homomorphic encryption", "adversarial training",
  "molecular dynamics", "alphafold", "protein folding", "physics-informed", "pinn",
  "time series", "forecasting", "kalman filter", "arima", "state space model", "mamba",
];
const DATASET_TERMS = [
  "cora", "citeseer", "pubmed", "ogbn", "ogbl", "mnist", "fashion-mnist", "cifar", "cifar-10",
  "cifar-100", "imagenet", "coco", "ade20k", "cityscapes", "kinetics", "librispeech",
  "squad", "glue", "superglue", "mmlu", "hellaswag", "gsm8k", "humaneval", "mbpp",
  "swe-bench", "mt-bench", "wikitext", "c4", "openwebtext", "ms marco", "beir",
  "natural questions", "hotpotqa", "triviaqa", "wmt", "boolq", "arc", "truthfulqa",
  "tpc-h", "tpc-ds", "ycsb", "pdb", "casp", "chembl", "qm9", "mimic-iii", "mimic-iv",
  "chexpert", "etth1", "ettm1", "weather", "electricity", "custom dataset",
];
const METRIC_TERMS = [
  "accuracy", "top-1", "top-5", "f1", "macro-f1", "micro-f1", "precision", "recall",
  "auroc", "auprc", "auc", "map", "mrr", "ndcg", "hits@k", "bleu", "rouge", "rouge-l",
  "meteor", "bertscore", "perplexity", "wer", "cer", "pass@1", "pass@k", "exact match",
  "rmse", "mae", "mse", "mape", "r2", "iou", "miou", "dice", "psnr", "ssim", "fid",
  "clip score", "latency", "throughput", "p99", "qps", "memory", "flops", "speedup",
  "energy", "reward", "return", "success rate", "calibration", "ece",
];
const BASELINE_TERMS = [
  "gcn", "gat", "graphsage", "baseline", "svm", "random forest", "logistic regression",
  "xgboost", "lightgbm", "mlp", "cnn", "resnet", "vit", "bert", "roberta", "t5",
  "gpt-2", "gpt-3", "gpt-4", "llama", "bm25", "tf-idf", "arima", "ppo", "dqn",
  "vanilla", "ablation", "zero-shot", "few-shot", "oracle",
];
const RESULT_PATTERN = /\b(accuracy|top-1|top-5|f1|macro-f1|micro-f1|precision|recall|auroc|auprc|auc|bleu|rouge(?:-l)?|perplexity|pass@1|exact match|rmse|mae|mse|mape|miou|iou|dice|fid|psnr|ssim|latency|throughput|mrr|ndcg)\b[^0-9%]{0,45}(\d{1,5}(?:\.\d+)?\s*(?:%|ms|s|x|gb|mb)?)/gi;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findTerms(text: string, terms: string[]): string[] {
  const low = text.toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of terms) {
    const rx = new RegExp(`\\b${escapeRegex(t.toLowerCase())}\\b`);
    if (rx.test(low)) {
      const label = t.length <= 4 ? t.toUpperCase() : t;
      const key = label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(label);
      }
    }
  }
  return out;
}

function extractKeywords(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) || [];
  const set = new Set<string>();
  for (const w of words) {
    if (!STOPWORDS.has(w)) set.add(w);
  }
  return Array.from(set).sort().slice(0, 40);
}

function locatorFor(term: string, pageTexts: string[] | null | undefined, title: string): string {
  if (pageTexts && pageTexts.length > 0 && term) {
    const rx = new RegExp(`\\b${escapeRegex(term.toLowerCase())}\\b`);
    for (let i = 0; i < pageTexts.length; i++) {
      if (rx.test((pageTexts[i] || "").toLowerCase())) {
        return `p.${i + 1}`;
      }
    }
    return "abstract/text";
  }
  return `${title} :: abstract/text`;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\n/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function analyzePaper(params: {
  text: string;
  title?: string | null;
  source?: string | null;
  pageTexts?: string[] | null;
  sections?: { section: string; page: number }[] | null;
}) {
  const clean = (params.text || "").trim();
  const title =
    (params.title || "").trim() ||
    (clean ? clean.split(/\r?\n/)[0].slice(0, 120).trim() : "Untitled paper");
  const methods = findTerms(clean, METHOD_TERMS);
  const datasets = findTerms(clean, DATASET_TERMS);
  const metrics = findTerms(clean, METRIC_TERMS);
  const baselines = findTerms(clean, BASELINE_TERMS);

  const sentences = clean ? splitSentences(clean) : [];
  const claimLike: string[] = [];
  const evidence: Evidence[] = [];
  const claimVerbs = ["propose", "improve", "outperform", "achieve", "show", "reduce", "increase", "novel"];

  for (const s of sentences) {
    const sl = s.toLowerCase();
    if (claimVerbs.some((v) => sl.includes(v))) {
      const snippet = s.slice(0, 300);
      claimLike.push(snippet);
      const firstWord = snippet.split(/\s+/)[0] || "";
      evidence.push({
        kind: "paper_quote",
        locator: locatorFor(firstWord, params.pageTexts, title),
        snippet,
        label: "claim",
      });
    }
    if (claimLike.length >= 6) break;
  }

  if (claimLike.length === 0 && clean) {
    const snippet = clean.slice(0, 240);
    claimLike.push(snippet);
    evidence.push({
      kind: "paper_quote",
      locator: locatorFor("", params.pageTexts, title),
      snippet,
      label: "claim",
    });
  }

  const pairs: [string, string[]][] = [
    ["method", methods],
    ["dataset", datasets],
    ["metric", metrics],
    ["baseline", baselines],
  ];
  for (const [kind, terms] of pairs) {
    for (const term of terms) {
      evidence.push({
        kind: "paper_term",
        locator: locatorFor(term, params.pageTexts, title),
        snippet: `Detected ${kind} term: ${term}`,
        label: `${kind}:${term}`,
      });
    }
  }

  const reportedResults: { metric: string; value: string }[] = [];
  RESULT_PATTERN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RESULT_PATTERN.exec(clean)) !== null) {
    reportedResults.push({ metric: m[1].trim(), value: m[2].trim() });
    if (reportedResults.length >= 10) break;
  }

  const limitations: string[] = [];
  const limTerms = ["limit", "future work", "however", "challeng", "does not"];
  for (const s of sentences) {
    const sl = s.toLowerCase();
    if (limTerms.some((v) => sl.includes(v))) {
      limitations.push(s.slice(0, 240));
    }
    if (limitations.length >= 4) break;
  }

  return {
    title,
    source: params.source ?? null,
    summary: {
      problem: claimLike[0] ? claimLike[0].slice(0, 200) : "Not stated clearly in provided text.",
      methods,
      datasets,
      metrics,
      baselines,
      reported_claims: claimLike,
      reported_results: reportedResults,
      limitations,
      sections: params.sections || [],
      keywords: extractKeywords(clean),
    },
    evidence: evidence.slice(0, 60),
    analysis_note:
      "Heuristic extraction from paper text/metadata (no external LLM). Page-level citations included when PDF text is parsed.",
  };
}

/**
 * Best-effort pure-Node PDF text extraction (inflates FlateDecode streams and reads
 * parenthesized PDF string literals). Detects arXiv IDs and DOIs without native binaries.
 */
export function extractPdfTextBestEffort(content: Buffer) {
  const rawLatin = content.toString("latin1");
  const pagesCountMatch = rawLatin.match(/\/Type\s*\/Page\b(?!s)/g);
  const totalPages = Math.max(1, pagesCountMatch ? pagesCountMatch.length : 1);

  const chunks: string[] = [];
  const streamRx = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let sm: RegExpExecArray | null;
  let streamCount = 0;

  while ((sm = streamRx.exec(rawLatin)) !== null && streamCount < 150) {
    streamCount++;
    const slice = Buffer.from(sm[1], "latin1");
    let decoded = "";
    try {
      decoded = zlib.inflateSync(slice).toString("latin1");
    } catch {
      decoded = sm[1];
    }
    const textLiterals = decoded.match(/\((?:\\.|[^\\()]){2,}\)/g);
    if (textLiterals) {
      const cleaned = textLiterals
        .map((lit) =>
          lit
            .slice(1, -1)
            .replace(/\\n/g, "\n")
            .replace(/\\r/g, " ")
            .replace(/\\t/g, " ")
            .replace(/\\\(/g, "(")
            .replace(/\\\)/g, ")")
            .replace(/\\\\/g, "\\")
        )
        .filter((s) => /[A-Za-z0-9]{2,}/.test(s) && !/[^\x09\x0A\x0D\x20-\x7E]/.test(s))
        .join(" ");
      if (cleaned.trim().length > 10) {
        chunks.push(cleaned.trim());
      }
    }
  }

  const fullText = chunks.join("\n\n").replace(/\s{2,}/g, " ").trim();
  const arxivMatch = (fullText + " " + rawLatin).match(
    /arxiv[:\s/]+(\d{4}\.\d{4,5}(?:v\d+)?)/i
  );
  const doiMatch = (fullText + " " + rawLatin).match(/\b(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)\b/i);

  const firstLine = fullText.split(/[.!?\n]/)[0]?.trim() || "";
  const suggestedTitle = firstLine.length >= 8 && firstLine.length <= 160 ? firstLine : null;

  const headingRx = /\b(abstract|introduction|related work|background|method(?:ology)?|experiments?|evaluation|results|discussion|conclusion|limitations|references)\b/gi;
  const seenSec = new Set<string>();
  const sections: { section: string; page: number }[] = [];
  let hm: RegExpExecArray | null;
  while ((hm = headingRx.exec(fullText)) !== null) {
    const label = hm[1].toLowerCase();
    if (!seenSec.has(label)) {
      seenSec.add(label);
      sections.push({ section: label, page: 1 });
    }
  }

  const pageSize = Math.max(1, Math.ceil(fullText.length / totalPages));
  const pageTexts: string[] = [];
  if (fullText.length > 0) {
    for (let i = 0; i < totalPages; i++) {
      const part = fullText.slice(i * pageSize, (i + 1) * pageSize);
      if (part) pageTexts.push(part);
    }
  }

  const scannedOrImageOnly = fullText.length < 80;
  return {
    text: fullText,
    page_texts: pageTexts,
    sections,
    total_pages: totalPages,
    extracted_pages: pageTexts.length,
    char_count: fullText.length,
    engine: "node-pdf-stream",
    scanned_or_image_only: scannedOrImageOnly,
    suggested_title: suggestedTitle,
    identifiers: {
      arxiv_id: arxivMatch ? arxivMatch[1] : null,
      doi: doiMatch ? doiMatch[1].replace(/[.,;)]+$/, "") : null,
    },
  };
}

function norm(s: string): string {
  return s.toLowerCase().trim();
}

function statusForTerm(term: string, detected: string[]): string {
  const low = norm(term);
  const det = detected.map(norm).filter(Boolean);
  const detSet = new Set(det);
  if (detSet.has(low)) return "Implemented";
  for (const d of det) {
    if (low.includes(d) || d.includes(low)) return "Partial";
  }
  if (det.length > 0) return "Different";
  return "Missing";
}

function paperEvidence(paper: PaperRecord, term: string): Evidence | null {
  const low = term.toLowerCase();
  for (const e of paper.evidence || []) {
    if ((e.snippet || "").toLowerCase().includes(low) || (e.label || "").toLowerCase().includes(low)) {
      return e;
    }
  }
  return paper.evidence?.[0] || null;
}

function codeEvidence(repoEv: Evidence[], term: string): Evidence | null {
  const low = term.toLowerCase();
  for (const e of repoEv) {
    const label = (e.label || "").toLowerCase();
    const snippet = (e.snippet || "").toLowerCase();
    if (label.endsWith(":" + low) || snippet.includes(low)) {
      return e;
    }
  }
  return null;
}

export function compareProject(input: {
  papers: PaperRecord[];
  repo_analysis?: RepoAnalysis | null;
  measured_results?: unknown[];
}): AnalysisResult {
  const papers = input.papers || [];
  const repo = input.repo_analysis || null;
  const detected = repo?.detected || {};
  const repoEvidence = repo?.evidence || [];
  const signals = repo?.signals || {};
  const measuredResults = input.measured_results || [];

  const alignment: AlignmentRow[] = [];
  const gaps: Gap[] = [];
  const novelty: Novelty[] = [];

  for (const paper of papers) {
    const s = paper.summary || {};
    const paperTitle = paper.title || "Paper";
    const cats: [string, keyof typeof s, string][] = [
      ["method", "methods", "models"],
      ["dataset", "datasets", "datasets"],
      ["metric", "metrics", "metrics"],
      ["baseline", "baselines", "models"],
    ];
    for (const [category, key, detKey] of cats) {
      const terms = (s[key] as string[] | undefined) || [];
      const repoTermsForCat = detected[detKey] || [];
      for (const term of terms) {
        const status = repo ? statusForTerm(term, repoTermsForCat) : "Unclear";
        const pEv = paperEvidence(paper, term);
        const cEv =
          codeEvidence(repoEvidence, term) ||
          (status === "Different" && repoTermsForCat[0]
            ? codeEvidence(repoEvidence, repoTermsForCat[0])
            : null);
        const conf =
          status === "Implemented"
            ? 0.82
            : status === "Partial"
            ? 0.58
            : status === "Different"
            ? 0.55
            : status === "Missing"
            ? 0.62
            : 0.35;
        const note = !repo
          ? "No repo connected; cannot verify implementation."
          : status === "Different"
          ? `Paper mentions '${term}', while static scan detected different ${category} item(s): ${repoTermsForCat.slice(0, 4).join(", ")}. Confirm comparability.`
          : "Heuristic name/signal match against static repo evidence.";
        alignment.push({
          paper: paperTitle,
          category,
          item: term,
          status,
          confidence: conf,
          paper_evidence: pEv,
          code_evidence: cEv,
          note,
        });
        if (repo && (status === "Missing" || status === "Partial" || status === "Different")) {
          gaps.push({
            priority: ["metric", "dataset", "baseline"].includes(category) ? "P0" : "P1",
            title: `${status} ${category}: ${term}`,
            why_it_matters:
              status === "Different"
                ? `Paper '${paperTitle}' references ${term}, but the repository appears to use ${repoTermsForCat.slice(0, 3).join(", ")} instead. Verify whether this is an intentional substitution or breaks comparability.`
                : `Paper '${paperTitle}' references ${term}; project evidence is ${status.toLowerCase()}. This affects reproducibility/comparability.`,
            suggested_action:
              status === "Different"
                ? `Justify using ${repoTermsForCat.slice(0, 2).join(", ")} over ${term}, or add a ${term} run to make comparisons fair.`
                : `Implement/document ${term} and add a reproducible script + logged result for it.`,
            evidence: [pEv, cEv].filter(Boolean) as Evidence[],
          });
        } else if (!repo) {
          gaps.push({
            priority: "P1",
            title: `Unverified ${category}: ${term}`,
            why_it_matters: `Paper '${paperTitle}' references ${term}, but no project repo is connected to verify it.`,
            suggested_action: "Connect a GitHub repo so ATLAS can verify whether this is implemented.",
            evidence: pEv ? [pEv] : [],
          });
        }
      }
    }
  }

  if (repo) {
    const checks: [string, string, string, string][] = [
      ["has_readme", "P1", "Missing README", "Add a clear README (problem, setup, commands, expected results)."],
      ["has_eval_script", "P0", "Missing evaluation script", "Add an evaluation script that reports the paper metrics."],
      ["has_training_script", "P1", "Missing training script", "Add a runnable training pipeline for reproducibility."],
      ["has_requirements", "P1", "Missing dependency manifest", "Add requirements.txt/pyproject.toml/package.json."],
      ["has_tests", "P2", "Missing tests", "Add smoke/unit tests for core logic."],
      ["has_docker", "P2", "Missing containerization", "Add Dockerfile for reproducible deployment."],
    ];
    for (const [key, prio, title, action] of checks) {
      if (!signals[key]) {
        gaps.push({
          priority: prio,
          title,
          why_it_matters: `Repository signal \`${key}\` was not detected.`,
          suggested_action: action,
          evidence: [{ kind: "repo_signal", locator: "repo analysis", snippet: `${key}=false`, label: key }],
        });
      }
    }
    if (!detected.metrics || detected.metrics.length === 0) {
      gaps.push({
        priority: "P0",
        title: "No evaluation metrics detected in code",
        why_it_matters: "A publishable paper needs measurable results; no common metric keywords were detected.",
        suggested_action: "Add metric computation (e.g., accuracy/F1/RMSE) and log results to files.",
        evidence: [{ kind: "repo_signal", locator: "repo analysis", snippet: "detected.metrics=[]", label: "metrics" }],
      });
    }
  }

  const paperTerms = new Set<string>();
  for (const paper of papers) {
    const s = paper.summary || {};
    for (const k of ["methods", "datasets", "metrics", "baselines"] as const) {
      for (const t of s[k] || []) paperTerms.add(norm(t));
    }
  }

  if (repo) {
    for (const kind of ["models", "datasets", "metrics"]) {
      for (const term of detected[kind] || []) {
        if (!paperTerms.has(norm(term))) {
          const cEv = codeEvidence(repoEvidence, term);
          novelty.push({
            title: `Project includes ${term}`,
            type: kind === "models" ? "method" : kind === "metrics" ? "evaluation" : "data",
            confidence: 0.5,
            status: "potentially_novel_in_provided_corpus",
            description: `'${term}' appears in the project but not in the provided papers. This may be a contribution or implementation detail; validate against broader literature.`,
            validation_needed: "Compare against broader related work and run an ablation/benchmark showing impact.",
            evidence: cEv
              ? [cEv]
              : [{ kind: "repo_signal", locator: "repo analysis", snippet: `detected ${kind} contains ${term}`, label: kind }],
          });
        }
      }
    }
    const capMap: [string, string, string][] = [
      ["has_docker", "Reproducible deployment setup", "system"],
      ["has_tests", "Automated test coverage", "system"],
      ["has_eval_script", "Automated evaluation pipeline", "evaluation"],
      ["has_training_script", "Automated training pipeline", "system"],
    ];
    for (const [sig, label, ntype] of capMap) {
      if (signals[sig]) {
        novelty.push({
          title: label,
          type: ntype,
          confidence: 0.45,
          status: "potentially_novel_in_provided_corpus",
          description: `Repo shows ${label.toLowerCase()}. If related papers lack this, it can support a stronger reproducibility/systems contribution.`,
          validation_needed: "Position this as an engineering contribution and measure its benefit (reproducibility, ease of use, runtime).",
          evidence: [{ kind: "repo_signal", locator: "repo analysis", snippet: `${sig}=true`, label: sig }],
        });
      }
    }
  }

  const roadmap: RoadmapItem[] = [];
  const addRoadmap = (priority: string, goal: string, action: string, success: string) => {
    roadmap.push({
      id: `R${roadmap.length + 1}`,
      priority,
      goal,
      action,
      success_criteria: success,
    });
  };

  const seenActions = new Set<string>();
  for (const g of gaps) {
    if (seenActions.has(g.title)) continue;
    seenActions.add(g.title);
    addRoadmap(
      g.priority,
      g.title,
      g.suggested_action,
      "Evidence added (code/config/log/metric) and alignment status updated."
    );
    if (roadmap.length >= 8) break;
  }
  for (const n of novelty.slice(0, 3)) {
    addRoadmap(
      "P1",
      `Validate: ${n.title}`,
      n.validation_needed,
      "Measured comparison or literature-backed positioning documented."
    );
  }
  addRoadmap(
    "P0",
    "Create paper draft package",
    "Generate draft, then replace TODOs with measured results, related-work comparison, and citations.",
    "A complete draft with evidence-backed claims only."
  );
  addRoadmap(
    "P1",
    "Broader novelty check",
    "Search arXiv/Scholar for similar methods and compare against at least 5 related works.",
    "Novelty section updated with explicit differentiation."
  );

  const seenGaps = new Set<string>();
  const dedupGaps: Gap[] = [];
  for (const g of gaps) {
    const k = `${g.title}::${g.suggested_action}`;
    if (seenGaps.has(k)) continue;
    seenGaps.add(k);
    dedupGaps.push(g);
  }

  const prioOrder: Record<string, number> = { P0: 0, P1: 1, P2: 2 };
  dedupGaps.sort((a, b) => (prioOrder[a.priority] ?? 9) - (prioOrder[b.priority] ?? 9));
  roadmap.sort((a, b) => {
    const pa = prioOrder[a.priority] ?? 9;
    const pb = prioOrder[b.priority] ?? 9;
    return pa !== pb ? pa - pb : a.id.localeCompare(b.id);
  });

  const implemented = alignment.filter((a) => a.status === "Implemented").length;
  const totalAlign = alignment.length || 1;
  const coverage = implemented / totalAlign;
  const sigVals = Object.values(signals);
  const repoScore = repo ? sigVals.filter(Boolean).length / Math.max(sigVals.length, 1) : 0;
  const evidenceCount = repoEvidence.length + papers.reduce((acc, p) => acc + (p.evidence?.length || 0), 0);
  const evidenceScore = Math.min(1, evidenceCount / 25);
  const readinessScore = Math.round((0.45 * coverage + 0.35 * repoScore + 0.2 * evidenceScore) * 100);

  const formatRef = (term?: string): string => {
    if (!term) return "";
    const ev = codeEvidence(repoEvidence, term);
    return ev?.locator ? ` (${ev.locator})` : "";
  };

  let projectReview: ProjectReview | null = null;
  if (repo) {
    const pros: string[] = [];
    const cons: string[] = [];
    const innovations: string[] = [];
    if (signals.has_readme) pros.push("The repository includes a README that documents scope and setup (signal: has_readme=true).");
    if (detected.models?.length) {
      pros.push(`Model or method signals found: ${detected.models.slice(0, 6).join(", ")}${formatRef(detected.models[0])}.`);
    }
    if (detected.datasets?.length) {
      pros.push(`Dataset signals found: ${detected.datasets.slice(0, 6).join(", ")}${formatRef(detected.datasets[0])}.`);
    }
    if (detected.metrics?.length) {
      pros.push(`Evaluation metric signals found: ${detected.metrics.slice(0, 6).join(", ")}${formatRef(detected.metrics[0])}.`);
    }
    if (signals.has_tests) pros.push("Automated test files are present, supporting repeatable validation (signal: has_tests=true).");
    if (signals.has_training_script) pros.push("A training script appears to be present (signal: has_training_script=true).");
    if (signals.has_eval_script) pros.push("An evaluation script appears to be present (signal: has_eval_script=true).");
    if (pros.length === 0) {
      pros.push("The repository was inspected statically; add research and evaluation metadata to make its contribution easier to assess.");
    }

    if (papers.length === 0) cons.push("No research papers were supplied, so implementation alignment and novelty cannot be verified against a paper corpus.");
    if (measuredResults.length === 0) cons.push("No measured results were uploaded; publication claims require reproducible experiments and measured outputs.");
    if (!signals.has_eval_script) cons.push("No evaluation script was detected (signal: has_eval_script=false); empirical claims may be hard to reproduce.");
    if (!signals.has_tests) cons.push("No test files were detected (signal: has_tests=false).");
    if (!signals.has_requirements) cons.push("No dependency manifest was detected (signal: has_requirements=false), which reduces setup reproducibility.");
    if (!detected.metrics?.length) cons.push("No common evaluation metric names were detected in the scanned files (detected.metrics=[]).");

    const diffCount = alignment.filter((a) => a.status === "Different").length;
    if (diffCount > 0) {
      cons.push(`${diffCount} alignment item(s) differ from the supplied paper(s); confirm whether substitutions are intentional and comparable.`);
    }

    if (detected.models?.length && detected.datasets?.length) {
      innovations.push(
        `Preliminary candidate: evaluate whether ${detected.models.slice(0, 3).join(", ")} on ${detected.datasets.slice(0, 3).join(", ")} improves over published baselines. Requires human review and measured experiments.`
      );
    }
    if (signals.has_training_script && signals.has_eval_script) {
      innovations.push("Preliminary candidate: a reproducible end-to-end training and evaluation workflow may support a systems/reproducibility contribution if benchmarked against prior tooling.");
    }
    if (innovations.length === 0) {
      innovations.push("No defensible contribution can be inferred from repository structure alone. Review related literature to define a specific, testable hypothesis.");
    }

    projectReview = {
      pros: pros.slice(0, 8),
      cons: cons.slice(0, 8),
      possible_innovations: innovations.slice(0, 6),
      publication_guidance: [
        "Use related-work results to define one precise research question and explain how the project differs from the closest studies.",
        "Reproduce at least one strong baseline under identical data splits and evaluation protocols; record commit hash, environment, and random seeds.",
        "Run ablations for the proposed change and report measured results with uncertainty. Do not treat code presence or README claims as experimental evidence.",
        "Have a human reviewer validate all novelty claims, citations, and venue fit before submission.",
      ],
      evidence_note: "Static repository signals are preliminary and require human review. Confirm each point directly in code, papers, and measured experiments.",
    };
  }

  // Honest, actionable suggested experiments derived strictly from detected items & gaps
  const suggestedExperiments: SuggestedExperiment[] = [];
  const allMetrics = Array.from(
    new Set([
      ...(detected.metrics || []),
      ...papers.flatMap((p) => p.summary?.metrics || []),
    ])
  ).slice(0, 4);
  const targetMetrics = allMetrics.length > 0 ? allMetrics : ["primary task metric (define before running)"];

  const missingBaselines = alignment.filter(
    (a) => a.category === "baseline" && ["Missing", "Different", "Partial"].includes(a.status)
  );
  if (missingBaselines.length > 0) {
    const names = Array.from(new Set(missingBaselines.map((a) => a.item))).slice(0, 3);
    suggestedExperiments.push({
      priority: "P0",
      title: `Controlled baseline comparison (${names.join(", ")})`,
      hypothesis: `Benchmarking against ${names.join(", ")} under identical splits will verify whether the implementation improves over reference methods.`,
      setup: `Run current method and ${names.join(", ")} with the same preprocessing, splits, and multiple random seeds. Upload CSV/JSON outputs in Literature & Results.`,
      metrics: targetMetrics,
      basis: `Paper alignment flagged ${missingBaselines.length} baseline item(s) as Missing/Partial/Different.`,
    });
  }

  const diffOrMissingDatasets = alignment.filter(
    (a) => a.category === "dataset" && ["Missing", "Different"].includes(a.status)
  );
  if (diffOrMissingDatasets.length > 0) {
    const ds = Array.from(new Set(diffOrMissingDatasets.map((a) => a.item))).slice(0, 3);
    suggestedExperiments.push({
      priority: "P0",
      title: `Cross-dataset comparability check (${ds.join(", ")})`,
      hypothesis: `Evaluating on ${ds.join(", ")} will directly test comparability against the supplied paper claims.`,
      setup: `Add an evaluation config for ${ds.join(", ")} and report mean and variance across seeds.`,
      metrics: targetMetrics,
      basis: `Alignment flagged ${diffOrMissingDatasets.length} dataset item(s) not matched in the repository scan.`,
    });
  }

  if (repo && detected.models && detected.models.length > 0) {
    suggestedExperiments.push({
      priority: "P1",
      title: "Ablation study isolating core component",
      hypothesis: `Removing or disabling the primary modification in ${detected.models[0]} will quantify how much it contributes to final performance.`,
      setup: "Hold dataset, optimizer, hyperparameters, and seed budget constant; toggle one component per run and log delta metrics.",
      metrics: targetMetrics,
      basis: `Static scan detected model/method signal(s): ${detected.models.slice(0, 3).join(", ")}.`,
    });
  }

  if (novelty.length > 0) {
    const topNovel = novelty[0];
    suggestedExperiments.push({
      priority: "P1",
      title: `Validation run for preliminary candidate: ${topNovel.title}`,
      hypothesis: "Empirical evidence is required to determine whether this corpus-relative difference yields a measurable advantage.",
      setup: "Design a targeted benchmark comparing the project variant against the closest published approach identified in Literature & Results.",
      metrics: targetMetrics,
      basis: `Derived from preliminary novelty candidate (${topNovel.type}).`,
    });
  }

  if (measuredResults.length === 0) {
    suggestedExperiments.push({
      priority: "P0",
      title: "Baseline reproducibility run & result logging",
      hypothesis: "Recording real measured outputs establishes an auditable starting point before making paper claims.",
      setup: "Execute your evaluation script across >= 3 seeds, export metrics to CSV or JSON, and upload them under Literature & Results.",
      metrics: targetMetrics,
      basis: "No measured experiment rows are currently attached to this workspace.",
    });
  }

  const differentCount = alignment.filter((a) => a.status === "Different").length;

  return {
    alignment,
    gaps: dedupGaps.slice(0, 20),
    novelty_candidates: novelty.slice(0, 12),
    roadmap: roadmap.slice(0, 12),
    suggested_experiments: suggestedExperiments.slice(0, 6),
    readiness: {
      score: readinessScore,
      label:
        readinessScore >= 80
          ? "Submission-ready"
          : readinessScore >= 60
          ? "Workshop-ready"
          : readinessScore >= 35
          ? "Prototype"
          : "Idea",
      breakdown: {
        paper_alignment: Math.round(coverage * 100),
        repo_maturity: Math.round(repoScore * 100),
        evidence_density: Math.round(evidenceScore * 100),
      },
      note: "Preliminary heuristic guidance only — requires human review and measured experiments.",
    },
    summary: {
      implemented,
      partial: alignment.filter((a) => a.status === "Partial").length,
      missing: alignment.filter((a) => a.status === "Missing").length,
      different: differentCount,
      unclear: alignment.filter((a) => a.status === "Unclear").length,
      evidence_count: evidenceCount,
    },
    project_review: projectReview,
    limitations: [
      "Novelty and publication assessments are preliminary and require human review against the full literature.",
      "Repository analysis is strictly static/heuristic and never executes untrusted project code.",
      "Missing or unverified evidence is reported as Missing, Different, or Unclear rather than assumed.",
      "PDF/text extraction may be incomplete; verify quotes and paste key sections when needed.",
      "No experimental results, citations, or proof of novelty are invented.",
    ],
  };
}

export function computeAgentTrace(
  project: ProjectRecord,
  papers: PaperRecord[],
  analysis: AnalysisResult
): AgentStep[] {
  const repo = project.repo_analysis;
  const engine =
    analysis.analysis_engine === "gemini+heuristic"
      ? "Gemini + heuristic"
      : analysis.analysis_engine === "llm+heuristic"
      ? "LLM + heuristic"
      : "heuristic";
  const trace: AgentStep[] = [
    {
      agent: "Paper Ingestion Agent",
      status: papers.length > 0 ? "done" : "skipped",
      message: `Analyzed ${papers.length} paper(s) via ${engine} extraction; page/quote citations attached.`,
      evidence_count: papers.reduce((sum, p) => sum + (p.evidence?.length || 0), 0),
    },
    {
      agent: "Repo Analysis Agent",
      status: repo ? "done" : "skipped",
      message: repo
        ? `Scanned ${repo.file_count || 0} files from ${repo.repo_url}`
        : "No repo connected.",
      evidence_count: repo?.evidence?.length || 0,
    },
    {
      agent: "Alignment Agent",
      status: "done",
      message: `Produced ${analysis.alignment.length} paper-vs-project alignment rows with evidence.`,
      evidence_count: analysis.alignment.length,
    },
    {
      agent: "Novelty & Gap Agent",
      status: "done",
      message: `Found ${analysis.gaps.length} gaps and ${analysis.novelty_candidates.length} novelty candidates (corpus-relative).`,
      evidence_count: analysis.gaps.length + analysis.novelty_candidates.length,
    },
  ];
  if (project.literature_check) {
    const count = project.literature_check.works?.length || 0;
    trace.push({
      agent: "Broader Literature Agent",
      status: "done",
      message: `Checked ${count} external works across OpenAlex/Crossref/arXiv.`,
      evidence_count: count,
    });
  }
  if (project.measured_results?.length) {
    trace.push({
      agent: "Results Evidence Agent",
      status: "done",
      message: `Ingested ${project.measured_results.length} measured result row(s).`,
      evidence_count: project.measured_results.length,
    });
  }
  trace.push(
    {
      agent: "Research Planner Agent",
      status: "done",
      message: `Generated a ${analysis.roadmap.length}-step research roadmap.`,
      evidence_count: analysis.roadmap.length,
    },
    {
      agent: "Paper Draft Agent",
      status: "done",
      message: "Generated an evidence-grounded draft with TODOs for missing results (no fabricated claims).",
      evidence_count: 1,
    }
  );
  return trace;
}

export function buildExecutiveSummary(
  project: ProjectRecord,
  papers: PaperRecord[],
  analysis: AnalysisResult
): ExecutiveSummary {
  const repo = project.repo_analysis;
  const compact = (a: AlignmentRow) => ({
    paper: a.paper,
    category: a.category,
    item: a.item,
    status: a.status,
    paper_evidence: a.paper_evidence,
    code_evidence: a.code_evidence,
  });
  const implemented = analysis.alignment.filter((a) => a.status === "Implemented").map(compact);
  const partial = analysis.alignment.filter((a) => a.status === "Partial").map(compact);
  const missing = analysis.alignment
    .filter((a) => ["Missing", "Unclear", "Different"].includes(a.status))
    .map(compact);
  const repoLabel = repo?.repo_url || "no connected repository";
  return {
    overview: `Analyzed ${papers.length} paper(s) against ${repoLabel}. Evidence-backed alignment found ${implemented.length} implemented, ${partial.length} partial, and ${missing.length} missing/unclear/different items; ${analysis.gaps.length} prioritized gaps and ${analysis.novelty_candidates.length} potential (corpus-relative) innovation candidates. Publication readiness: ${analysis.readiness.label} (${analysis.readiness.score}/100).`,
    papers: papers.map((p) => ({
      title: p.title,
      url: p.url,
      methods: p.summary?.methods || [],
      datasets: p.summary?.datasets || [],
      metrics: p.summary?.metrics || [],
      reported_results: (p.summary?.reported_results || []).slice(0, 5),
      key_claims: (p.summary?.reported_claims || []).slice(0, 3),
      limitations: (p.summary?.limitations || []).slice(0, 3),
    })),
    implemented: implemented.slice(0, 20),
    partial: partial.slice(0, 20),
    missing: missing.slice(0, 20),
    innovations: analysis.novelty_candidates.slice(0, 12).map((n) => ({
      title: n.title,
      type: n.type,
      status: n.status,
      description: n.description,
      validation_needed: n.validation_needed,
      external_overlap: n.external_overlap,
      closest_external_work: n.closest_external_work,
    })),
    priority_gaps: analysis.gaps.slice(0, 10).map((g) => ({
      priority: g.priority,
      title: g.title,
      suggested_action: g.suggested_action,
    })),
    publishing_steps: analysis.roadmap.slice(0, 6).map((r) => r.action),
    readiness: analysis.readiness,
    note: "Heuristic/LLM-assisted static evidence summary. Novelty is potential within the provided corpus; validate against broader literature and measured experiments.",
  };
}

export function bibEntriesForProject(project: ProjectRecord, papers: PaperRecord[]): BibEntry[] {
  const entries: BibEntry[] = [];
  for (const p of papers) {
    const arxiv = (p.arxiv || {}) as Record<string, string | undefined>;
    const ident = p.pdf?.identifiers || {};
    entries.push({
      title: p.title,
      authors: p.authors || (Array.isArray(arxiv.authors) ? (arxiv.authors as unknown as string[]) : []),
      year: p.year || (arxiv.published ? String(arxiv.published).slice(0, 4) : null),
      doi: p.doi,
      url: p.url || arxiv.url,
      arxiv_id: arxiv.arxiv_id || ident.arxiv_id,
    });
  }
  const lc: LiteratureCheck | null | undefined = project.literature_check;
  for (const w of lc?.works || []) {
    if (w.title) {
      entries.push({
        title: w.title,
        authors: w.authors || [],
        year: w.year || (w.published ? String(w.published).slice(0, 4) : null),
        venue: w.venue,
        doi: w.doi,
        url: w.url,
        arxiv_id: w.arxiv_id,
      });
    }
  }
  return entries;
}

export function citationKey(title: string, year?: string | number | null): string {
  const words = (title || "").toLowerCase().match(/[a-z]{3,}/g) || [];
  const first = (words[0] || "ref").slice(0, 12);
  const y = year ? String(year).replace(/[^0-9]/g, "").slice(0, 4) || "nd" : "nd";
  return `${first}${y}`;
}

function normalizeEntryTitle(title?: string | null): string {
  return String(title || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function assignBibKeys(entries: BibEntry[]): {
  items: { key: string; entry: BibEntry }[];
  keyByTitle: Map<string, string>;
} {
  const usedKeys = new Set<string>();
  const seenTitles = new Set<string>();
  const keyByTitle = new Map<string, string>();
  const items: { key: string; entry: BibEntry }[] = [];

  for (const e of entries) {
    const normTitle = normalizeEntryTitle(e.title);
    if (normTitle && seenTitles.has(normTitle)) continue;
    if (normTitle) seenTitles.add(normTitle);

    const year = e.year || (e.published ? String(e.published).slice(0, 4) : null);
    const base = citationKey(e.title || "Untitled", year);
    let key = base;
    if (usedKeys.has(key)) {
      const suffixes = "abcdefghijklmnopqrstuvwxyz";
      let placed = false;
      for (let i = 0; i < suffixes.length; i++) {
        const candidate = `${base}${suffixes[i]}`;
        if (!usedKeys.has(candidate)) {
          key = candidate;
          placed = true;
          break;
        }
      }
      if (!placed) {
        let n = 2;
        while (usedKeys.has(`${base}_${n}`)) n++;
        key = `${base}_${n}`;
      }
    }
    usedKeys.add(key);
    if (normTitle) keyByTitle.set(normTitle, key);
    items.push({ key, entry: e });
  }
  return { items, keyByTitle };
}

export function paperBibtex(entry: BibEntry, forcedKey?: string): [string, string] {
  const title = entry.title || "Untitled";
  const authors = entry.authors && entry.authors.length > 0 ? entry.authors.join(" and ") : "Unknown";
  const year = entry.year || (entry.published ? String(entry.published).slice(0, 4) : null);
  const key = forcedKey || citationKey(title, year);
  const fields = [`  title={${title}}`, `  author={${authors}}`];
  if (year) fields.push(`  year={${year}}`);
  if (entry.venue) fields.push(`  booktitle={${entry.venue}}`);
  if (entry.doi) fields.push(`  doi={${entry.doi}}`);
  if (entry.arxiv_id) {
    fields.push(`  eprint={${entry.arxiv_id}}`);
    fields.push("  archivePrefix={arXiv}");
  }
  if (entry.url) fields.push(`  url={${entry.url}}`);
  const etype = entry.venue || entry.doi ? "article" : "misc";
  return [key, `@${etype}{${key},\n${fields.join(",\n")}\n}`];
}

export function buildBibtex(entries: BibEntry[]): string {
  const { items } = assignBibKeys(entries);
  if (items.length === 0) return "";
  return items.map(({ key, entry }) => paperBibtex(entry, key)[1]).join("\n\n") + "\n";
}

export function buildDraft(project: ProjectRecord, papers: PaperRecord[], reviews: ProjectRecord["reviews"]): Draft {
  const analysis = project.analysis;
  const repo = project.repo_analysis;
  const title = project.name || "Untitled Project";
  const rq =
    project.research_question ||
    "How does this project compare to existing work, and what contribution can be validated?";
  const novelty = analysis?.novelty_candidates || [];
  const contributions =
    novelty.length > 0
      ? novelty.slice(0, 5).map((n) => `${n.title} (candidate; ${n.status.replace(/_/g, " ")})`)
      : ["Contribution candidates not identified yet. Run analysis after adding papers and a repo."];
  const gaps = analysis?.gaps || [];
  const roadmap = analysis?.roadmap || [];
  const measured = project.measured_results || [];
  const lc = project.literature_check;

  return {
    title: `${title}: Evidence-Backed Comparison and Research Plan`,
    generated_at: utcNow(),
    target_venue: project.target_venue || null,
    sections: {
      abstract: `This draft summarizes ${title}. Research question: ${rq} We compare the project against ${papers.length} provided paper(s) and repository evidence. Novelty claims are reported as potential candidates and require validation.`,
      introduction: [
        "Problem and motivation.",
        `Research question: ${rq}`,
        "Why existing solutions are insufficient (based on provided papers).",
      ],
      related_work: papers.map((p) => ({
        title: p.title,
        methods: p.summary?.methods || [],
        datasets: p.summary?.datasets || [],
        metrics: p.summary?.metrics || [],
        limitations: p.summary?.limitations || [],
        evidence: (p.evidence || []).slice(0, 6),
      })),
      method: {
        project_summary: {
          repo_url: repo?.repo_url || null,
          commit: repo?.commit_hash || null,
          languages: repo?.languages || [],
          detected: repo?.detected || {},
          signals: repo?.signals || {},
        },
        note: "Describe the implemented system based on code evidence; do not claim unimplemented components.",
      },
      experiments_and_results:
        measured.length > 0
          ? {
              status: "Measured results uploaded (not simulated)",
              required: gaps.filter((g) => g.priority === "P0").slice(0, 6).map((g) => g.title),
              measured_results: measured.slice(0, 40).map((r) => r.fields),
              note: "Only uploaded/user-measured rows are listed. Mark remaining TODOs after running experiments.",
            }
          : {
              status: "Partially/needs evidence",
              required: gaps.filter((g) => g.priority === "P0").slice(0, 6).map((g) => g.title),
              measured_results: [],
              note: "Insert only measured results. Leave TODOs for missing experiments.",
            },
      contributions_candidate: contributions,
      limitations: [
        ...(analysis?.limitations || []),
        "All novelty statements must be validated against broader literature and measured experiments.",
      ],
      reproducibility_checklist: [
        "Provide exact commit hash and environment.",
        "List datasets, splits, seeds, and metrics.",
        "Include commands to reproduce results.",
        "Report mean/std over multiple runs where applicable.",
      ],
      literature_check: {
        query: lc?.query || null,
        checked_at: lc?.checked_at || null,
        works: (lc?.ranked_works || lc?.works || []).slice(0, 8),
        note: "External works from OpenAlex/Crossref/arXiv; overlap is a lexical heuristic, not a novelty verdict.",
      },
      review_decisions: (reviews || []).slice(-20),
    },
    readiness: analysis?.readiness || {},
    executive_summary: analysis?.executive_summary || null,
    next_actions: roadmap.slice(0, 6).map((r) => r.action),
    agent_trace: analysis?.agent_trace || [],
    bib_entries: bibEntriesForProject(project, papers),
  };
}

function formatMeasuredMarkdownTable(rows: Record<string, string>[]): string[] {
  if (!rows.length) return [];
  const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r)))).slice(0, 10);
  if (!cols.length) return [];
  const lines = [
    "",
    "### Measured Results (Uploaded Evidence)",
    `| ${cols.join(" | ")} |`,
    `| ${cols.map(() => "---").join(" | ")} |`,
  ];
  for (const row of rows.slice(0, 40)) {
    lines.push(`| ${cols.map((c) => String(row[c] ?? "").replace(/\|/g, "\\|")).join(" | ")} |`);
  }
  return lines;
}

export function markdownDraft(
  draft: Draft,
  bibEntries: BibEntry[] = [],
  options?: { ignoreCustom?: boolean }
): string {
  if (!options?.ignoreCustom && draft.custom_markdown && draft.custom_markdown.trim()) {
    return draft.custom_markdown.trim() + "\n";
  }
  const sec = draft.sections;
  const { keyByTitle } = assignBibKeys(bibEntries.length > 0 ? bibEntries : draft.bib_entries || []);
  const lines: string[] = [
    `# ${draft.title}`,
    "",
    `Generated: ${draft.generated_at}${draft.target_venue ? ` | Target venue: ${draft.target_venue}` : ""}`,
    "",
    "## Abstract",
    sec.abstract,
    "",
    "## Introduction",
    ...sec.introduction.map((x) => `- ${x}`),
    "",
    "## Related Work (from provided papers)",
  ];
  if (sec.related_work.length === 0) {
    lines.push("- No papers provided.");
  } else {
    for (const p of sec.related_work) {
      const k = keyByTitle.get(normalizeEntryTitle(p.title));
      const cite = k ? ` [@${k}]` : "";
      lines.push(
        `- **${p.title}**${cite} | methods: ${p.methods.join(", ") || "-"} | datasets: ${p.datasets.join(", ") || "-"} | metrics: ${p.metrics.join(", ") || "-"}`
      );
    }
  }
  if (sec.literature_check?.works?.length) {
    lines.push("", "### External Literature Check");
    if (sec.literature_check.query) {
      lines.push(`Query: \`${sec.literature_check.query}\``);
    }
    for (const w of sec.literature_check.works.slice(0, 8)) {
      const k = keyByTitle.get(normalizeEntryTitle(w.title));
      const cite = k ? ` [@${k}]` : "";
      const overlap = typeof w.overlap === "number" ? ` | overlap: ${Math.round(w.overlap * 100)}%` : "";
      const ref = w.doi ? ` | DOI: ${w.doi}` : w.url ? ` | ${w.url}` : "";
      lines.push(`- **${w.title}**${cite}${w.year ? ` (${w.year})` : ""}${overlap}${ref}`);
    }
  }
  const ms = sec.method.project_summary;
  lines.push(
    "",
    "## Method / Project Evidence",
    `- Repo: ${ms.repo_url || "-"}`,
    `- Commit: ${ms.commit || "-"}`,
    `- Languages: ${ms.languages.join(", ") || "-"}`,
    `- Detected: ${JSON.stringify(ms.detected)}`,
    `- Signals: ${JSON.stringify(ms.signals)}`,
    "",
    "## Candidate Contributions (needs validation)",
    ...sec.contributions_candidate.map((c) => `- ${c}`),
    "",
    "## Experiments and Results (evidence required)",
    `- Status: ${sec.experiments_and_results.status}`,
    ...formatMeasuredMarkdownTable(sec.experiments_and_results.measured_results || []),
    ...(sec.experiments_and_results.required.length > 0
      ? ["", ...sec.experiments_and_results.required.map((r) => `- TODO: ${r}`)]
      : []),
    "",
    "## Limitations",
    ...sec.limitations.map((x) => `- ${x}`),
  );
  if (sec.review_decisions?.length) {
    lines.push(
      "",
      "## Human Review Decisions",
      ...sec.review_decisions.slice(-20).map(
        (r) => `- [${r.decision}] ${r.item_type}: ${r.item_key}${r.note ? ` — ${r.note}` : ""}`
      )
    );
  }
  lines.push(
    "",
    "## Reproducibility Checklist",
    ...sec.reproducibility_checklist.map((x) => `- [ ] ${x}`),
    "",
    "## Next Actions",
    ...draft.next_actions.map((a) => `- ${a}`),
    "",
    "## Agent Trace",
    ...draft.agent_trace.map((t) => `- ${t.agent}: ${t.status} - ${t.message}`),
    "",
    "---",
    "Novelty note: candidates are potential novelty relative to provided papers only; verify against broader literature and real experiments."
  );
  return lines.join("\n");
}

function escTex(s: unknown): string {
  return String(s ?? "")
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/&/g, "\\&")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_")
    .replace(/#/g, "\\#")
    .replace(/\$/g, "\\$");
}

function latexPreamble(template: LatexTemplate): { lines: string[]; bibStyle: string } {
  if (template === "neurips") {
    return {
      lines: [
        "\\documentclass{article}",
        "% Download neurips_2025.sty from https://neurips.cc and uncomment below for camera-ready formatting:",
        "% \\usepackage[preprint]{neurips_2025}",
        "\\usepackage[margin=1in]{geometry}",
        "\\usepackage[utf8]{inputenc}",
        "\\usepackage[T1]{fontenc}",
        "\\usepackage{booktabs}",
        "\\usepackage{amsmath,amssymb}",
        "\\usepackage{hyperref}",
        "\\usepackage{url}",
      ],
      bibStyle: "unsrtnat",
    };
  }
  if (template === "acl") {
    return {
      lines: [
        "\\documentclass[11pt]{article}",
        "% Download acl.sty from https://github.com/acl-org/acl-style-files and uncomment below:",
        "% \\usepackage[review]{acl}",
        "\\usepackage[margin=1in]{geometry}",
        "\\usepackage{times}",
        "\\usepackage{booktabs}",
        "\\usepackage{latexsym}",
        "\\usepackage{hyperref}",
        "\\usepackage{url}",
      ],
      bibStyle: "acl_natbib",
    };
  }
  if (template === "ieee") {
    return {
      lines: [
        "\\documentclass[conference]{IEEEtran}",
        "\\usepackage{cite}",
        "\\usepackage{amsmath,amssymb}",
        "\\usepackage{booktabs}",
        "\\usepackage{hyperref}",
        "\\usepackage{url}",
      ],
      bibStyle: "IEEEtran",
    };
  }
  return {
    lines: [
      "\\documentclass[11pt]{article}",
      "\\usepackage[margin=1in]{geometry}",
      "\\usepackage{booktabs}",
      "\\usepackage{hyperref}",
      "\\usepackage{url}",
    ],
    bibStyle: "plain",
  };
}

export function latexDraft(
  draft: Draft,
  bibEntries: BibEntry[] = [],
  template?: LatexTemplate
): string {
  const chosenTemplate: LatexTemplate = template || draft.latex_template || "article";
  const preamble = latexPreamble(chosenTemplate);
  const sec = draft.sections;
  const { keyByTitle } = assignBibKeys(bibEntries.length > 0 ? bibEntries : draft.bib_entries || []);
  const ms = sec.method.project_summary;
  const out: string[] = [
    ...preamble.lines,
    `% Template: ${chosenTemplate}`,
    `\\title{${escTex(draft.title)}}`,
    "\\author{ATLAS Research Assistant}",
    `\\date{${escTex(draft.generated_at.slice(0, 10))}}`,
    "\\begin{document}",
    "\\maketitle",
    "\\begin{abstract}",
    escTex(sec.abstract),
    "\\end{abstract}",
    "\\section{Introduction}",
    "\\begin{itemize}",
    ...sec.introduction.map((x) => `\\item ${escTex(x)}`),
    "\\end{itemize}",
    "\\section{Related Work}",
  ];
  for (const p of sec.related_work) {
    const k = keyByTitle.get(normalizeEntryTitle(p.title));
    const cite = k ? `~\\cite{${k}}` : "";
    out.push(`\\paragraph{${escTex(p.title)}${cite}}`);
    out.push(
      `Methods: ${escTex(p.methods.join(", ") || "-")}; Datasets: ${escTex(p.datasets.join(", ") || "-")}; Metrics: ${escTex(p.metrics.join(", ") || "-")}.`
    );
  }
  if (sec.literature_check?.works?.length) {
    out.push("\\subsection{Broader Literature Check}");
    out.push("\\begin{itemize}");
    for (const w of sec.literature_check.works.slice(0, 8)) {
      const k = keyByTitle.get(normalizeEntryTitle(w.title));
      const cite = k ? `~\\cite{${k}}` : "";
      const overlap = typeof w.overlap === "number" ? ` (overlap ${Math.round(w.overlap * 100)}\\%)` : "";
      out.push(`\\item ${escTex(w.title)}${cite}${w.year ? ` (${escTex(w.year)})` : ""}${overlap}`);
    }
    out.push("\\end{itemize}");
  }
  out.push(
    "\\section{Method and Project Evidence}",
    `Repository: \\url{${ms.repo_url || "-"}}`,
    `Commit: ${escTex(ms.commit || "-")}`,
    `Detected: ${escTex(JSON.stringify(ms.detected))}`,
    "\\section{Candidate Contributions (needs validation)}",
    "\\begin{itemize}",
    ...sec.contributions_candidate.map((c) => `\\item ${escTex(c)}`),
    "\\end{itemize}",
    "\\section{Experiments and Results}",
    `Status: ${escTex(sec.experiments_and_results.status)}`
  );
  const measured = sec.experiments_and_results.measured_results || [];
  if (measured.length > 0) {
    const cols = Array.from(new Set(measured.flatMap((r) => Object.keys(r)))).slice(0, 6);
    if (cols.length > 0) {
      out.push(
        "\\begin{table}[h]",
        "\\centering",
        "\\caption{Measured experimental results (user-uploaded evidence).}",
        `\\begin{tabular}{${cols.map(() => "l").join("")}}`,
        "\\toprule",
        `${cols.map((c) => escTex(c)).join(" & ")} \\\\`,
        "\\midrule",
        ...measured.slice(0, 25).map((r) => `${cols.map((c) => escTex(r[c] ?? "")).join(" & ")} \\\\`),
        "\\bottomrule",
        "\\end{tabular}",
        "\\end{table}"
      );
    }
  }
  if (sec.experiments_and_results.required.length > 0) {
    out.push(
      "\\begin{itemize}",
      ...sec.experiments_and_results.required.map((r) => `\\item TODO: ${escTex(r)}`),
      "\\end{itemize}"
    );
  }
  if (sec.limitations.length > 0) {
    out.push(
      "\\section{Limitations}",
      "\\begin{itemize}",
      ...sec.limitations.map((x) => `\\item ${escTex(x)}`),
      "\\end{itemize}"
    );
  }
  if (sec.review_decisions?.length) {
    out.push(
      "\\section{Review Decisions}",
      "\\begin{itemize}",
      ...sec.review_decisions.slice(-20).map(
        (r) => `\\item [${escTex(r.decision)}] ${escTex(r.item_type)}: ${escTex(r.item_key)}${r.note ? ` --- ${escTex(r.note)}` : ""}`
      ),
      "\\end{itemize}"
    );
  }
  out.push(
    "\\section{Reproducibility Checklist}",
    "\\begin{itemize}",
    ...sec.reproducibility_checklist.map((x) => `\\item ${escTex(x)}`),
    "\\end{itemize}",
    `\\bibliographystyle{${preamble.bibStyle}}`,
    "\\bibliography{references}",
    "\\end{document}"
  );
  return out.join("\n") + "\n";
}

function escXml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Generate a minimal, standards-compliant DOCX buffer without external packages. */
export function docxDraft(draft: Draft): Buffer {
  const sec = draft.sections;
  const paragraphs: string[] = [];
  const addP = (text: string, bold = false, size = 22) => {
    const rPr = bold ? `<w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr>` : `<w:rPr><w:sz w:val="${size}"/></w:rPr>`;
    paragraphs.push(`<w:p><w:r>${rPr}<w:t xml:space="preserve">${escXml(text)}</w:t></w:r></w:p>`);
  };
  addP(draft.title, true, 32);
  addP(`Generated: ${draft.generated_at}${draft.target_venue ? ` | Venue: ${draft.target_venue}` : ""}`, false, 18);
  addP("Abstract", true, 26);
  addP(sec.abstract);
  addP("Introduction", true, 26);
  for (const x of sec.introduction) addP(`• ${x}`);
  addP("Related Work", true, 26);
  for (const p of sec.related_work) {
    addP(`• ${p.title} — methods: ${p.methods.join(", ") || "-"}; datasets: ${p.datasets.join(", ") || "-"}`);
  }
  if (sec.literature_check?.works?.length) {
    addP("External Literature Check", true, 24);
    for (const w of sec.literature_check.works.slice(0, 8)) {
      const overlap = typeof w.overlap === "number" ? ` (overlap ${Math.round(w.overlap * 100)}%)` : "";
      const ref = w.doi ? ` | DOI: ${w.doi}` : w.url ? ` | ${w.url}` : "";
      addP(`• ${w.title}${w.year ? ` (${w.year})` : ""}${overlap}${ref}`);
    }
  }
  const ms = sec.method.project_summary;
  addP("Method / Project Evidence", true, 26);
  addP(`Repo: ${ms.repo_url || "-"}; Commit: ${ms.commit || "-"}`);
  addP(JSON.stringify(ms.detected));
  addP("Candidate Contributions (needs validation)", true, 26);
  for (const c of sec.contributions_candidate) addP(`• ${c}`);
  addP("Experiments and Results", true, 26);
  addP(sec.experiments_and_results.status);
  for (const row of (sec.experiments_and_results.measured_results || []).slice(0, 30)) {
    addP(`• ${Object.entries(row).map(([k, v]) => `${k}: ${v}`).join(" | ")}`);
  }
  for (const r of sec.experiments_and_results.required) addP(`• TODO: ${r}`);
  addP("Limitations", true, 26);
  for (const x of sec.limitations) addP(`• ${x}`);
  if (sec.review_decisions?.length) {
    addP("Human Review Decisions", true, 26);
    for (const r of sec.review_decisions.slice(-20)) {
      addP(`• [${r.decision}] ${r.item_type}: ${r.item_key}${r.note ? ` — ${r.note}` : ""}`);
    }
  }
  addP("Reproducibility Checklist", true, 26);
  for (const x of sec.reproducibility_checklist) addP(`• ${x}`);
  addP("Next Actions", true, 26);
  for (const a of draft.next_actions) addP(`• ${a}`);

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join("\n    ")}
    <w:sectPr/>
  </w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return createZipBuffer([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rels },
    { name: "word/document.xml", data: documentXml },
  ]);
}

export function zipBundle(
  draft: Draft,
  bib: string,
  analysis: AnalysisResult | null | undefined,
  template?: LatexTemplate
): Buffer {
  return createZipBuffer([
    { name: "draft.md", data: markdownDraft(draft, draft.bib_entries) },
    { name: "draft.tex", data: latexDraft(draft, draft.bib_entries, template) },
    { name: "references.bib", data: bib },
    { name: "evidence_and_analysis.json", data: JSON.stringify(analysis || {}, null, 2) },
    { name: "README.txt", data: "ATLAS research package. Complete TODOs and verify claims/experiments before submission." },
  ]);
}
