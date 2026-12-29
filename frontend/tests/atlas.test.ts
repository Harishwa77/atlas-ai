import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzePaper,
  assignBibKeys,
  buildBibtex,
  buildDraft,
  compareProject,
  docxDraft,
  latexDraft,
  markdownDraft,
} from "../lib/atlas/analysis";
import { checkRateLimit, resetRateLimitsForTests } from "../lib/atlas/rate-limit";
import { parseCsvRows } from "../lib/atlas/service";
import type { BibEntry, PaperRecord, ProjectRecord } from "../lib/atlas/types";
import { createZipBuffer, readZipBuffer } from "../lib/atlas/zip";

test("assignBibKeys and buildBibtex disambiguate colliding keys and deduplicate titles", () => {
  const entries: BibEntry[] = [
    { title: "Attention Mechanisms for Graphs", authors: ["Alice Smith"], year: 2024 },
    { title: "Attention Variants for Sequences", authors: ["Bob Jones"], year: 2024 },
    { title: "Attention Benchmarks in Vision", authors: ["Carol Lee"], year: 2024 },
    { title: "  attention mechanisms for graphs  ", authors: ["Alice Smith"], year: 2024 },
  ];
  const { items, keyByTitle } = assignBibKeys(entries);
  assert.equal(items.length, 3);
  assert.equal(items[0].key, "attention2024");
  assert.equal(items[1].key, "attention2024a");
  assert.equal(items[2].key, "attention2024b");
  assert.equal(keyByTitle.get("attention mechanisms for graphs"), "attention2024");

  const bib = buildBibtex(entries);
  assert.match(bib, /@misc\{attention2024,/);
  assert.match(bib, /@misc\{attention2024a,/);
  assert.match(bib, /@misc\{attention2024b,/);
});

test("markdownDraft, latexDraft templates, and docxDraft include results, literature, and reviews", () => {
  const paper: PaperRecord = {
    id: "p1",
    project_id: "proj1",
    title: "Attention Networks for Retrieval",
    authors: ["Jane Doe"],
    year: 2025,
    source: "import",
    summary: {
      methods: ["Transformer", "RAG"],
      datasets: ["MMLU"],
      metrics: ["F1"],
      baselines: ["BM25"],
      reported_results: [{ metric: "F1", value: "82.4" }],
    },
    evidence: [],
    created_at: "2026-01-01T00:00:00Z",
  };

  const project: ProjectRecord = {
    id: "proj1",
    name: "Hybrid Retrieval Study",
    domain: "NLP",
    target_venue: "ACL 2026",
    research_question: "Does hybrid RAG improve F1 on MMLU?",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    paper_ids: ["p1"],
    measured_results: [
      {
        id: "r1",
        source: "eval.csv",
        row: 1,
        fields: { method: "HybridRAG", dataset: "MMLU", f1: "84.1" },
        created_at: "2026-01-02T00:00:00Z",
        evidence: { kind: "measured_result", locator: "eval.csv:row-1", snippet: "HybridRAG F1 84.1", label: "MMLU" },
      },
    ],
    reviews: [
      {
        id: "rev1",
        item_type: "gap",
        item_key: "Add ablation",
        decision: "accepted",
        note: "Running tonight",
        created_at: "2026-01-02T00:00:00Z",
      },
    ],
    literature_check: {
      query: "hybrid RAG retrieval",
      overlap_method: "lexical",
      works: [
        {
          title: "Attention Reranking in RAG",
          year: 2025,
          overlap: 0.42,
          source: "openalex",
          doi: "10.1000/test",
        },
      ],
    },
    analysis: compareProject({ papers: [paper], repo_analysis: null, measured_results: [] }),
  };

  const draft = buildDraft(project, [paper], project.reviews || []);
  const bibEntries: BibEntry[] = [
    { title: paper.title, authors: ["Jane Doe"], year: 2025 },
    { title: "Attention Reranking in RAG", year: 2025, doi: "10.1000/test" },
  ];

  const md = markdownDraft(draft, bibEntries);
  assert.match(md, /Target venue: ACL 2026/);
  assert.match(md, /\[@attention2025\]/);
  assert.match(md, /\[@attention2025a\]/);
  assert.match(md, /HybridRAG/);
  assert.match(md, /84\.1/);
  assert.match(md, /Human Review Decisions/);
  assert.match(md, /Add ablation/);

  const customMd = markdownDraft({ ...draft, custom_markdown: "# Custom Draft\nHello" }, bibEntries);
  assert.equal(customMd, "# Custom Draft\nHello\n");
  const ignoredCustom = markdownDraft(
    { ...draft, custom_markdown: "# Custom Draft\nHello" },
    bibEntries,
    { ignoreCustom: true }
  );
  assert.match(ignoredCustom, /Hybrid Retrieval Study/);

  const texArticle = latexDraft(draft, bibEntries, "article");
  assert.match(texArticle, /\\documentclass\[11pt\]\{article\}/);
  assert.match(texArticle, /\\bibliographystyle\{plain\}/);
  assert.match(texArticle, /\\cite\{attention2025\}/);
  assert.match(texArticle, /\\cite\{attention2025a\}/);
  assert.match(texArticle, /HybridRAG/);

  const texNeurips = latexDraft(draft, bibEntries, "neurips");
  assert.match(texNeurips, /neurips_2025/);
  assert.match(texNeurips, /\\bibliographystyle\{unsrtnat\}/);

  const texAcl = latexDraft(draft, bibEntries, "acl");
  assert.match(texAcl, /acl_natbib/);

  const texIeee = latexDraft(draft, bibEntries, "ieee");
  assert.match(texIeee, /\\documentclass\[conference\]\{IEEEtran\}/);
  assert.match(texIeee, /\\bibliographystyle\{IEEEtran\}/);

  const docx = docxDraft(draft);
  const docxEntries = readZipBuffer(docx);
  const docXml = docxEntries.find((e) => e.name === "word/document.xml")?.data.toString("utf8") || "";
  assert.match(docXml, /HybridRAG/);
  assert.match(docXml, /Attention Reranking in RAG/);
  assert.match(docXml, /Add ablation/);
});

test("createZipBuffer / readZipBuffer round-trip and reject path traversal", () => {
  const zipped = createZipBuffer([
    { name: "paper/draft.md", data: "# Hello ATLAS\n" },
    { name: "paper/refs.bib", data: "@misc{test2026, title={Test}}\n" },
  ]);
  const entries = readZipBuffer(zipped);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, "paper/draft.md");
  assert.equal(entries[0].data.toString("utf8"), "# Hello ATLAS\n");
  assert.equal(entries[1].name, "paper/refs.bib");

  const unsafeZip = createZipBuffer([{ name: "../evil.txt", data: "nope" }]);
  assert.throws(() => readZipBuffer(unsafeZip), /Unsafe path/i);
});

test("parseCsvRows handles UTF-8 BOM and quoted fields with commas", () => {
  const csv = '\uFEFFmethod,dataset,accuracy,note\n"GCN, v2","Cora",81.5,"seed 42, best"\nGAT,Citeseer,72.1,baseline';
  const rows = parseCsvRows(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].method, "GCN, v2");
  assert.equal(rows[0].dataset, "Cora");
  assert.equal(rows[0].accuracy, "81.5");
  assert.equal(rows[0].note, "seed 42, best");
  assert.equal(rows[1].method, "GAT");
});

test("analyzePaper and compareProject extract multi-domain terms", () => {
  const analyzed = analyzePaper({
    title: "Scalable RAG with LoRA Fine-Tuning",
    text: "We propose a RAG pipeline using LoRA and vLLM evaluated on MMLU with ROUGE and throughput latency metrics, beating BM25 baselines. Our approach achieves 78.5% accuracy and outperforms standard retrieval.",
  });
  const lowerMethods = analyzed.summary.methods.map((m) => m.toLowerCase());
  assert.ok(lowerMethods.some((m) => m.includes("rag")), `Expected RAG in ${lowerMethods.join(", ")}`);
  assert.ok(lowerMethods.some((m) => m.includes("lora")), `Expected LoRA in ${lowerMethods.join(", ")}`);
  assert.ok(analyzed.summary.reported_claims.length >= 1);

  const paperRecord: PaperRecord = {
    id: "pm",
    project_id: "projm",
    title: analyzed.title,
    source: "import",
    summary: analyzed.summary,
    evidence: analyzed.evidence,
    created_at: "2026-01-01T00:00:00Z",
  };

  const result = compareProject({
    papers: [paperRecord],
    repo_analysis: {
      repo_url: "https://github.com/example/rag-bench",
      file_count: 14,
      languages: ["Python"],
      signals: { tests: true, eval_script: true },
      detected: { models: ["rag", "lora"], datasets: ["mmlu"], metrics: ["rouge"] },
      evidence: [
        { kind: "code_ref", locator: "src/rag.py:12", snippet: "def retrieve_rag():", label: "rag" },
      ],
    },
  });
  assert.ok(result.alignment.some((row) => row.status === "Implemented"));
  assert.ok(result.readiness.score > 0);
});

test("checkRateLimit enforces sliding window limits and resets cleanly", () => {
  resetRateLimitsForTests();
  const base = 1_700_000_000_000;
  const r1 = checkRateLimit("chat:1.2.3.4", 2, 10_000, base);
  const r2 = checkRateLimit("chat:1.2.3.4", 2, 10_000, base + 1000);
  const r3 = checkRateLimit("chat:1.2.3.4", 2, 10_000, base + 2000);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r3.allowed, false);
  assert.ok(r3.retryAfterSec >= 1);

  const r4 = checkRateLimit("chat:1.2.3.4", 2, 10_000, base + 11_000);
  assert.equal(r4.allowed, true);
  resetRateLimitsForTests();
});

test("compareProject flags Different items when repo uses alternatives and builds suggested experiments", () => {
  const paper: PaperRecord = {
    id: "pdiff",
    project_id: "projdiff",
    title: "Graph Baseline Paper",
    source: "import",
    summary: {
      methods: ["GCN"],
      datasets: ["Cora"],
      metrics: ["accuracy"],
      baselines: ["MLP"],
    },
    evidence: [{ kind: "paper_quote", locator: "p.1", snippet: "Evaluated GCN on Cora using accuracy vs MLP." }],
    created_at: "2026-01-01T00:00:00Z",
  };
  const res = compareProject({
    papers: [paper],
    repo_analysis: {
      repo_url: "https://github.com/example/diff-repo",
      file_count: 8,
      languages: ["Python"],
      signals: { has_readme: true, has_eval_script: true, has_tests: false },
      detected: { models: ["gat"], datasets: ["citeseer"], metrics: ["f1"] },
      evidence: [
        { kind: "code_ref", locator: "train.py:10", snippet: "model = GAT()", label: "model:gat" },
        { kind: "code_ref", locator: "eval.py:4", snippet: "score = f1_score()", label: "metric:f1" },
      ],
    },
    measured_results: [],
  });
  assert.equal(res.summary.different, 4);
  assert.ok(res.alignment.every((a) => a.status === "Different"));
  assert.ok(res.project_review?.pros.some((p) => p.includes("train.py:10")));
  assert.ok((res.suggested_experiments?.length ?? 0) >= 2);
  assert.ok(res.limitations.some((l) => /human review/i.test(l)));
});
