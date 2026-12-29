export type Evidence = {
  kind?: string;
  locator?: string;
  snippet?: string;
  label?: string;
};

export type EvidenceItem = Evidence & {
  source_type?: string;
  source_id?: string;
  source_title?: string;
};

export type AlignmentRow = {
  paper: string;
  category: string;
  item: string;
  status: string;
  confidence: number;
  paper_evidence?: Evidence | null;
  code_evidence?: Evidence | null;
  note?: string;
};

export type Gap = {
  priority: string;
  title: string;
  why_it_matters: string;
  suggested_action: string;
  evidence?: Evidence[];
};

export type Novelty = {
  title: string;
  type: string;
  confidence: number;
  status: string;
  description: string;
  validation_needed: string;
  evidence?: Evidence[];
  external_overlap?: number;
  closest_external_work?: string | null;
  external_literature_checked?: boolean;
  overlap_method?: "semantic" | "lexical";
};

export type RoadmapItem = {
  id: string;
  priority: string;
  action: string;
  goal: string;
  success_criteria: string;
};

export type SuggestedExperiment = {
  priority: string;
  title: string;
  hypothesis: string;
  setup: string;
  metrics: string[];
  basis: string;
};

export type AgentStep = {
  agent: string;
  status: string;
  message: string;
  evidence_count: number;
};

export type Analysis = {
  alignment: AlignmentRow[];
  gaps: Gap[];
  novelty_candidates: Novelty[];
  roadmap: RoadmapItem[];
  readiness: {
    score: number;
    label: string;
    breakdown: {
      paper_alignment: number;
      repo_maturity: number;
      evidence_density: number;
    };
    note: string;
  };
  limitations: string[];
  summary?: {
    implemented: number;
    partial: number;
    missing: number;
    different?: number;
    unclear: number;
    evidence_count: number;
  };
  suggested_experiments?: SuggestedExperiment[];
  agent_trace?: AgentStep[];
  analysis_engine?: string;
  generated_at?: string;
  project_review?: {
    pros: string[];
    cons: string[];
    possible_innovations: string[];
    publication_guidance: string[];
    evidence_note?: string;
  } | null;
};

export type Paper = {
  id: string;
  title: string;
  url?: string | null;
  doi?: string | null;
  analysis_note?: string;
  pdf?: {
    total_pages?: number;
    extracted_pages?: number;
    char_count?: number;
    engine?: string;
    ocr_used?: boolean;
    scanned_or_image_only?: boolean;
    identifiers?: { arxiv_id?: string | null; doi?: string | null };
  } | null;
  summary?: {
    methods?: string[];
    datasets?: string[];
    metrics?: string[];
    baselines?: string[];
    reported_claims?: string[];
    reported_results?: { metric: string; value: string }[];
    sections?: { section: string; page: number }[];
  };
};

export type RepoAnalysis = {
  repo_url: string;
  commit_hash?: string | null;
  tree_sha?: string | null;
  default_branch?: string;
  description?: string;
  topics?: string[];
  stars?: number;
  pushed_at?: string | null;
  license?: string | null;
  file_count: number;
  scan?: {
    tree_complete: boolean;
    text_candidate_count: number;
    files_read: number;
    bytes_read: number;
    file_limit: number;
    note?: string;
  };
  files_sample?: string[];
  files_by_extension?: Record<string, number>;
  top_level_structure?: { name: string; file_count: number; role: string }[];
  entrypoints?: string[];
  key_files?: string[];
  technology_stack?: string[];
  readme_sections?: string[];
  inferred_capabilities?: string[];
  languages: string[];
  signals: Record<string, boolean>;
  detected: Record<string, string[]>;
  research_summary?: string;
  analysis_note?: string;
};

export type LatexTemplate = "article" | "neurips" | "acl" | "ieee";

export type Draft = {
  title: string;
  generated_at?: string;
  target_venue?: string | null;
  latex_template?: LatexTemplate;
  custom_markdown?: string | null;
  sections: {
    abstract: string;
    contributions_candidate: string[];
    experiments_and_results: {
      status: string;
      required: string[];
      measured_results?: Record<string, string>[];
      note: string;
    };
  };
  next_actions: string[];
};

export type Review = {
  id: string;
  item_type: string;
  item_key: string;
  decision: string;
  note?: string;
  created_at: string;
};

export type MeasuredResult = {
  id: string;
  source: string;
  row: number;
  fields: Record<string, string>;
  created_at: string;
};

export type ChatSource = {
  url: string;
  title?: string;
};

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  provider?: string;
  sources?: ChatSource[];
  scope?: "all" | "project" | "general";
  created_at?: string;
};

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

export type LiteratureWork = {
  title: string;
  authors?: string[];
  year?: number | null;
  venue?: string | null;
  doi?: string | null;
  url?: string | null;
  open_access_url?: string | null;
  open_access?: boolean;
  source?: string;
  overlap?: number;
  semantic_overlap?: number;
  overlap_method?: "semantic" | "lexical";
  matching_terms?: string[];
};

export type NewsItem = {
  title: string;
  url: string;
  published_at?: string | null;
  source?: string;
  domain?: string;
  language?: string;
  overlap?: number;
  overlap_method?: "semantic" | "lexical";
};

export type LiteratureCheck = {
  query: string;
  works: LiteratureWork[];
  news?: NewsItem[];
  ranked_works?: LiteratureWork[];
  ranked_news?: NewsItem[];
  sources_queried?: string[];
  news_sources_queried?: string[];
  overlap_method?: "semantic" | "lexical";
  errors?: string[];
  checked_at?: string;
};

export type Capabilities = {
  version: string;
  storage: string;
  auth_required: boolean;
  llm: { enabled: boolean; model: string; gemini_extraction?: boolean };
  gemini?: { enabled: boolean; model?: string };
  embeddings?: { enabled: boolean; model?: string };
  ocr: { available: boolean; engine?: string | null; setup_hint?: string | null };
  exports: string[];
  latex_templates?: LatexTemplate[];
  features: string[];
};

export type Project = {
  id: string;
  name: string;
  domain: string;
  target_venue?: string | null;
  research_question?: string | null;
  created_at: string;
  papers: Paper[];
  repo_analysis?: RepoAnalysis | null;
  analysis?: Analysis | null;
  paper_draft?: Draft | null;
  literature_check?: LiteratureCheck | null;
  measured_results?: MeasuredResult[];
  reviews?: Review[];
  share_url?: string | null;
  share_json_url?: string | null;
};

export type DemoExperimentResponse = {
  metrics?: Record<string, unknown>;
  [key: string]: unknown;
};

export type JobResponse = {
  id: string;
  status: string;
};

export type JobItem = {
  id: string;
  kind: string;
  status: "queued" | "running" | "completed" | "failed";
  created_at: string;
  updated_at: string;
  error?: string | null;
};

export type LiteratureCheckResponse = {
  id?: string;
  status?: string;
  works?: LiteratureWork[];
};

export const TABS = [
  "Overview",
  "Knowledge Chat",
  "Evidence & Reviews",
  "Literature & Results",
  "Exports & Sharing",
  "Agent API",
] as const;

export type Tab = (typeof TABS)[number];
