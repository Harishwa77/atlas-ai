export type GithubRepoMetadata = {
  default_branch?: string;
  description?: string;
  html_url?: string;
  topics?: string[];
  stargazers_count?: number;
  pushed_at?: string;
  license?: { spdx_id?: string; name?: string } | null;
};

export type GithubRepoSnapshot = {
  repo_url: string;
  meta: GithubRepoMetadata;
  paths: string[];
  tree_sha: string | null;
  commit_sha: string | null;
  tree_complete: boolean;
  text_candidate_count: number;
  files: [string, string][];
};
