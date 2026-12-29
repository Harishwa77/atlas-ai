import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { analyzeGithubRepo } from "../lib/atlas/external";

test("GitHub analysis reports repository overview, architecture, and bounded scan coverage", async (t: TestContext) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const files: Record<string, string> = {
    "README.md": "# Graph Research Toolkit\n\nA research toolkit for graph classification and reproducible evaluation.\n\n## Architecture\n\n## Experiments\n",
    "package.json": JSON.stringify({ dependencies: { next: "16", react: "19" }, devDependencies: { typescript: "5" } }),
    "src/index.ts": "export function main() { return new GraphModel(); }\n",
    "src/model.ts": "export class GraphModel { accuracy = 0; }\n",
    "ml/train.py": "def train_model():\n    return 'GCN on Cora'\n",
    "tests/model.test.ts": "test('model', () => {});\n",
    "docs/guide.md": "# Guide\nRun the project with npm.\n",
  };

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("api.github.com/repos/acme/graph-lab/commits/")) {
      return Response.json({ sha: "commit-sha-1234567890" });
    }
    if (url.includes("api.github.com/repos/acme/graph-lab/git/trees/")) {
      return Response.json({
        sha: "tree-sha-123",
        truncated: false,
        tree: Object.keys(files).map((path) => ({ path, type: "blob" })).concat([
          { path: "data/cora.csv", type: "blob" },
          { path: "LICENSE", type: "blob" },
        ]),
      });
    }
    if (url.includes("api.github.com/repos/acme/graph-lab")) {
      return Response.json({
        html_url: "https://github.com/acme/graph-lab",
        default_branch: "main",
        description: "A graph research toolkit",
        topics: ["graph-learning", "research"],
        stargazers_count: 125,
        pushed_at: "2026-12-01T00:00:00Z",
        license: { spdx_id: "MIT", name: "MIT License" },
      });
    }
    const filePath = decodeURIComponent(url.split("/main/")[1] || "");
    return files[filePath]
      ? new Response(files[filePath], { status: 200 })
      : new Response("not found", { status: 404 });
  };

  const result = await analyzeGithubRepo("https://github.com/acme/graph-lab", { skipCache: true });
  assert.equal(result.file_count, 9);
  assert.equal(result.commit_hash, "commit-sha-1234567890");
  assert.equal(result.tree_sha, "tree-sha-123");
  assert.equal(result.description, "A graph research toolkit");
  assert.deepEqual(result.topics, ["graph-learning", "research"]);
  assert.equal(result.stars, 125);
  assert.equal(result.license, "MIT");
  assert.equal(result.scan?.tree_complete, true);
  assert.equal(result.scan?.files_read, 7);
  assert.ok(result.technology_stack?.includes("TypeScript"));
  assert.ok(result.technology_stack?.includes("next"));
  assert.ok(result.entrypoints?.includes("src/index.ts"));
  assert.ok(result.top_level_structure?.some((item) => item.name === "src" && item.file_count === 2));
  assert.equal(result.signals.has_tests, true);
  assert.equal(result.signals.has_training_script, true);
  assert.equal(result.signals.has_docs, true);
  assert.ok(result.evidence.some((item) => item.locator === "src/index.ts:1"));
  assert.match(result.research_summary || "", /graph research toolkit/i);
});
