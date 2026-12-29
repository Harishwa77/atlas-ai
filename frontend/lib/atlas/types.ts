export type Evidence = {
  kind?: string;
  locator?: string;
  snippet?: string;
  label?: string;
};

export type PaperSummary = {
  problem?: string;
  methods?: string[];
  datasets?: string[];
  metrics?: string[];
  baselines?: string[];
  reported_claims?: string[];
  reported_results?: { metric: string; value: string }[];
  limitations?: string[];
  sections?: { section: string; page: number }[];
  keywords?: string[];
};

export type PaperRecord = {
  id: string;
  project_id: string;
  title: string;
  url?: string | null;
  doi?: string | null;
  source?: string | null;
  authors?: string[];
  year?: string | number | null;
  notes?: string | null;
  filename?: string;
  bytes?: number;
  sha256?: string;
  text_excerpt?: string;
  created_at: string;
  arxiv?: Record<string, unknown> | null;
  crossref?: Record<string, unknown> | null;
  pdf?: {
    total_pages?: number;
    extracted_pages?: number;
    char_count?: number;
    engine?: string;
    ocr_used?: boolean;
    scanned_or_image_only?: boolean;
    identifiers?: { arxiv_id?: string | null; doi?: string | null };
  } | null;
  summary: PaperSummary;
  evidence: Evidence[];
  analysis_engine?: string;
  analysis_note?: string;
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
  research_summary?: string;
  languages: string[];
  signals: Record<string, boolean>;
  detected: Record<string, string[]>;
  evidence: Evidence[];
  analysis_note?: string;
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
  source?: string;
};

export type Gap = {
  priority: string;
  title: string;
  why_it_matters: string;
  suggested_action: string;
  evidence?: Evidence[];
  source?: string;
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
  source?: string;
};

export type RoadmapItem = {
  id: string;
  priority: string;
  goal: string;
  action: string;
  success_criteria: string;
  source?: string;
};

export type AgentStep = {
  agent: string;
  status: string;
  message: string;
  evidence_count: number;
};

export type LiteratureWork = {
  title: string;
  authors?: string[];
  year?: number | string | null;
  venue?: string | null;
  doi?: string | null;
  url?: string | null;
  abstract?: string;
  open_access_url?: string | null;
  open_access?: boolean;
  source?: string;
  cited_by?: number;
  arxiv_id?: string | null;
  published?: string | null;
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
  semantic_overlap?: number;
  overlap_method?: "semantic" | "lexical";
  matching_terms?: string[];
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

export type MeasuredResult = {
  id: string;
  source: string;
  row: number;
  fields: Record<string, string>;
  created_at: string;
  evidence: Evidence;
};

export type ReviewRecord = {
  id: string;
  item_type: string;
  item_key: string;
  decision: string;
  note?: string | null;
  created_at: string;
};

export type ChatSource = {
  url: string;
  title?: string;
};

export type ChatEntry = {
  role: "user" | "assistant";
  content: string;
  provider?: string;
  sources?: ChatSource[];
  scope?: "all" | "project" | "general";
  created_at: string;
};

export type ProjectReview = {
  pros: string[];
  cons: string[];
  possible_innovations: string[];
  publication_guidance: string[];
  evidence_note?: string;
};

export type SuggestedExperiment = {
  priority: string;
  title: string;
  hypothesis: string;
  setup: string;
  metrics: string[];
  basis: string;
};

export type ExecutiveSummary = {
  overview: string;
  papers: Record<string, unknown>[];
  implemented: Record<string, unknown>[];
  partial: Record<string, unknown>[];
  missing: Record<string, unknown>[];
  innovations: Record<string, unknown>[];
  priority_gaps: Record<string, unknown>[];
  publishing_steps: string[];
  readiness: Record<string, unknown>;
  note: string;
};

export type AnalysisResult = {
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
  summary: {
    implemented: number;
    partial: number;
    missing: number;
    different: number;
    unclear: number;
    evidence_count: number;
  };
  project_review: ProjectReview | null;
  suggested_experiments?: SuggestedExperiment[];
  limitations: string[];
  agent_trace?: AgentStep[];
  analysis_engine?: string;
  generated_at?: string;
  paper_count?: number;
  has_repo?: boolean;
  executive_summary?: ExecutiveSummary;
  llm_note?: string;
};

export type LatexTemplate = "article" | "neurips" | "acl" | "ieee";

export type Draft = {
  title: string;
  generated_at: string;
  target_venue?: string | null;
  latex_template?: LatexTemplate;
  custom_markdown?: string | null;
  sections: {
    abstract: string;
    introduction: string[];
    related_work: {
      title: string;
      methods: string[];
      datasets: string[];
      metrics: string[];
      limitations: string[];
      evidence: Evidence[];
    }[];
    method: {
      project_summary: {
        repo_url?: string | null;
        commit?: string | null;
        languages: string[];
        detected: Record<string, string[]>;
        signals: Record<string, boolean>;
      };
      note: string;
    };
    experiments_and_results: {
      status: string;
      required: string[];
      measured_results: Record<string, string>[];
      note: string;
    };
    contributions_candidate: string[];
    limitations: string[];
    reproducibility_checklist: string[];
    literature_check: {
      query?: string | null;
      checked_at?: string | null;
      works: LiteratureWork[];
      note: string;
    };
    review_decisions: ReviewRecord[];
  };
  readiness: Record<string, unknown>;
  executive_summary?: ExecutiveSummary | null;
  next_actions: string[];
  agent_trace: AgentStep[];
  bib_entries: BibEntry[];
};

export type BibEntry = {
  title?: string | null;
  authors?: string[];
  year?: string | number | null;
  venue?: string | null;
  doi?: string | null;
  url?: string | null;
  arxiv_id?: string | null;
  published?: string | null;
};

export type ProjectRecord = {
  id: string;
  name: string;
  domain: string;
  target_venue?: string | null;
  research_question?: string | null;
  created_at: string;
  updated_at: string;
  paper_ids: string[];
  repo_analysis?: RepoAnalysis | null;
  analysis?: AnalysisResult | null;
  paper_draft?: Draft | null;
  literature_check?: LiteratureCheck | null;
  measured_results: MeasuredResult[];
  reviews: ReviewRecord[];
  share_id?: string | null;
};

export type JobRecord = {
  id: string;
  kind: string;
  status: "queued" | "running" | "completed" | "failed";
  created_at: string;
  updated_at: string;
  result?: unknown;
  error?: string | null;
};

export type ExperimentRecord = {
  id: string;
  benchmark: string;
  seeds: number[];
  execute_real: boolean;
  status: string;
  created_at: string;
  metrics: Record<string, unknown> | null;
  logs: { at: string; level: string; message: string }[];
};

export type AtlasState = {
  projects: Record<string, ProjectRecord>;
  papers: Record<string, PaperRecord>;
  experiments: Record<string, ExperimentRecord>;
  evidence: Record<string, { count: number; updated_at: string }>;
  shares: Record<string, { project_id: string; created_at: string }>;
  jobs: Record<string, JobRecord>;
  reviews: Record<string, ReviewRecord[]>;
  chats: Record<string, ChatEntry[]>;
  global_chat?: ChatEntry[];
};
