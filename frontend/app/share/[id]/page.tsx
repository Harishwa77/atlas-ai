import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { getPapersForProject } from "@/lib/atlas/service";
import { getState } from "@/lib/atlas/store";
import { ResultsChart } from "@/components/atlas/ResultsChart";

export default function PublicSharePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--atlas-canvas)] px-6 py-16 text-center text-sm text-[var(--atlas-ink-muted)]">
          Loading shared research report…
        </div>
      }
    >
      <ShareReportContent params={params} />
    </Suspense>
  );
}

async function ShareReportContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  const state = getState();
  const share = state.shares[id];
  if (!share) notFound();

  const project = state.projects[share.project_id];
  if (!project) notFound();

  const papers = getPapersForProject(project);
  const reviews = state.reviews[project.id] || [];
  const analysis = project.analysis;
  const readiness = analysis?.readiness;
  const repo = project.repo_analysis;
  const literature = project.literature_check;
  const works = literature?.ranked_works || literature?.works || [];

  return (
    <div className="min-h-screen bg-[var(--atlas-canvas)] text-[var(--atlas-ink)]">
      <header className="sticky top-0 z-20 border-b border-[var(--atlas-border)] bg-[var(--atlas-surface)]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-3">
            <Link href="/" className="font-display text-lg font-medium tracking-tight text-[var(--atlas-ink)]">
              ATLAS
            </Link>
            <span className="text-xs text-[var(--atlas-ink-muted)]">Read-only research report</span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <a
              href={`/api/v1/shares/${encodeURIComponent(id)}`}
              className="rounded-lg border border-[var(--atlas-border)] px-3 py-1.5 font-medium text-[var(--atlas-ink-secondary)] hover:bg-[var(--atlas-surface-subtle)]"
            >
              Raw JSON
            </a>
            <Link
              href="/"
              className="rounded-lg bg-[var(--atlas-accent)] px-3 py-1.5 font-medium text-white hover:opacity-90"
            >
              Open Workspace
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-6 py-10">
        {/* Masthead */}
        <section className="space-y-3 border-b border-[var(--atlas-border)] pb-8">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-[var(--atlas-ink-muted)]">
            <span>{project.domain}</span>
            {project.target_venue ? <span>Target: {project.target_venue}</span> : null}
            <span>Shared {new Date(share.created_at).toLocaleDateString()}</span>
            {analysis?.analysis_engine ? <span>Engine: {analysis.analysis_engine}</span> : null}
          </div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[var(--atlas-ink)] sm:text-4xl">
            {project.name}
          </h1>
          {project.research_question ? (
            <p className="max-w-3xl text-base leading-relaxed text-[var(--atlas-ink-secondary)]">
              {project.research_question}
            </p>
          ) : null}
        </section>

        {/* Readiness & Snapshot */}
        {readiness ? (
          <section className="grid gap-4 sm:grid-cols-4">
            <div className="atlas-surface p-5">
              <div className="text-xs font-medium text-[var(--atlas-ink-muted)]">Readiness Score</div>
              <div className="font-mono-data mt-1 text-3xl font-semibold text-[var(--atlas-ink)]">
                {readiness.score}
                <span className="text-sm font-normal text-[var(--atlas-ink-muted)]">/100</span>
              </div>
              <div className="mt-1 text-xs font-medium text-[var(--atlas-accent)]">{readiness.label}</div>
            </div>
            <div className="atlas-surface p-5">
              <div className="text-xs font-medium text-[var(--atlas-ink-muted)]">Paper Alignment</div>
              <div className="font-mono-data mt-1 text-2xl font-semibold text-[var(--atlas-ink)]">
                {readiness.breakdown.paper_alignment}%
              </div>
              <div className="mt-1 text-xs text-[var(--atlas-ink-muted)]">{papers.length} paper(s)</div>
            </div>
            <div className="atlas-surface p-5">
              <div className="text-xs font-medium text-[var(--atlas-ink-muted)]">Repo Maturity</div>
              <div className="font-mono-data mt-1 text-2xl font-semibold text-[var(--atlas-ink)]">
                {readiness.breakdown.repo_maturity}%
              </div>
              <div className="mt-1 text-xs text-[var(--atlas-ink-muted)]">{repo ? `${repo.file_count} files` : "No repo"}</div>
            </div>
            <div className="atlas-surface p-5">
              <div className="text-xs font-medium text-[var(--atlas-ink-muted)]">Evidence Density</div>
              <div className="font-mono-data mt-1 text-2xl font-semibold text-[var(--atlas-ink)]">
                {readiness.breakdown.evidence_density}%
              </div>
              <div className="mt-1 text-xs text-[var(--atlas-ink-muted)]">
                {analysis.summary.evidence_count} citations · {analysis.summary.different ?? 0} different
              </div>
            </div>
          </section>
        ) : null}

        {/* Papers & Repo */}
        <section className="grid gap-6 md:grid-cols-2">
          <div className="atlas-surface p-6">
            <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">
              Papers ({papers.length})
            </h2>
            {papers.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--atlas-ink-muted)]">No papers attached to this project.</p>
            ) : (
              <ul className="mt-4 divide-y divide-[var(--atlas-border)]">
                {papers.map((p) => (
                  <li key={p.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="text-sm font-semibold text-[var(--atlas-ink)]">{p.title}</div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[var(--atlas-ink-muted)]">
                      {p.summary?.methods?.length ? <span>Methods: {p.summary.methods.slice(0, 4).join(", ")}</span> : null}
                      {p.summary?.datasets?.length ? <span>Datasets: {p.summary.datasets.slice(0, 3).join(", ")}</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="atlas-surface p-6">
            <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">Repository Summary</h2>
            {!repo ? (
              <p className="mt-3 text-sm text-[var(--atlas-ink-muted)]">No repository connected.</p>
            ) : (
              <div className="mt-3 space-y-2 text-sm">
                <div className="break-all font-medium text-[var(--atlas-ink)]">{repo.repo_url}</div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--atlas-ink-muted)]">
                  <span>{repo.file_count} files</span>
                  {repo.commit_hash ? <span className="font-mono-data">{repo.commit_hash.slice(0, 10)}</span> : null}
                  <span>{repo.languages.slice(0, 6).join(", ")}</span>
                  {repo.default_branch ? <span>branch {repo.default_branch}</span> : null}
                  {typeof repo.stars === "number" ? <span>{repo.stars.toLocaleString()} stars</span> : null}
                </div>
                {repo.research_summary ? (
                  <p className="pt-1 text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">
                    {repo.research_summary.slice(0, 400)}
                  </p>
                ) : null}
                {repo.technology_stack?.length ? (
                  <p className="text-xs text-[var(--atlas-ink-secondary)]"><strong>Stack:</strong> {repo.technology_stack.slice(0, 16).join(", ")}</p>
                ) : null}
                {repo.top_level_structure?.length ? (
                  <div className="grid gap-1 sm:grid-cols-2">
                    {repo.top_level_structure.slice(0, 8).map((item) => (
                      <div key={item.name} className="rounded border border-[var(--atlas-border)] px-2 py-1 text-[11px] text-[var(--atlas-ink-secondary)]">
                        <span className="font-mono-data">{item.name}</span> · {item.role} · {item.file_count} files
                      </div>
                    ))}
                  </div>
                ) : null}
                {repo.scan?.note ? <p className="text-[11px] text-[var(--atlas-ink-muted)]">Scan coverage: {repo.scan.note}</p> : null}
              </div>
            )}
          </div>
        </section>

        {/* Alignment Matrix */}
        {analysis?.alignment?.length ? (
          <section className="atlas-surface overflow-hidden">
            <div className="border-b border-[var(--atlas-border)] px-6 py-4">
              <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">
                Alignment Matrix ({analysis.alignment.length})
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] text-xs font-medium text-[var(--atlas-ink-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Item</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Evidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--atlas-border)]">
                  {analysis.alignment.slice(0, 40).map((row, i) => (
                    <tr key={`${row.paper}-${row.item}-${i}`}>
                      <td className="px-4 py-2.5 font-medium text-[var(--atlas-ink)]">{row.item}</td>
                      <td className="px-4 py-2.5 text-xs text-[var(--atlas-ink-muted)]">{row.category}</td>
                      <td className="px-4 py-2.5 text-xs font-semibold text-[var(--atlas-ink-secondary)]">{row.status}</td>
                      <td className="px-4 py-2.5 text-xs text-[var(--atlas-ink-muted)]">
                        {row.code_evidence?.locator || row.paper_evidence?.locator || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {/* Visual Metric Comparison */}
        {(papers.length > 0 || (project.measured_results || []).length > 0) ? (
          <section className="atlas-surface p-6">
            <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">
              Reported vs. Measured Metrics
            </h2>
            <p className="mt-1 text-xs text-[var(--atlas-ink-muted)]">
              Side-by-side comparison strictly using extracted paper metrics and uploaded measured result rows.
            </p>
            <div className="mt-4">
              <ResultsChart papers={papers} measuredResults={project.measured_results || []} />
            </div>
          </section>
        ) : null}

        {/* Gaps & Novelty */}
        {analysis ? (
          <section className="grid gap-6 md:grid-cols-2">
            <div className="atlas-surface p-6">
              <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">
                Priority Gaps ({analysis.gaps.length})
              </h2>
              <ul className="mt-4 space-y-3">
                {analysis.gaps.slice(0, 10).map((g, idx) => (
                  <li key={`${g.title}-${idx}`} className="border-b border-[var(--atlas-border)] pb-3 last:border-b-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--atlas-ink)]">{g.title}</span>
                      <span className="font-mono-data text-xs font-medium text-[var(--atlas-accent)]">{g.priority}</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">{g.suggested_action}</p>
                  </li>
                ))}
              </ul>
            </div>

            <div className="atlas-surface p-6">
              <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">
                Preliminary Novelty Candidates ({analysis.novelty_candidates.length})
              </h2>
              <p className="mt-1 text-xs text-[var(--atlas-warning)]">
                Preliminary &amp; corpus-relative — requires human review and measured experiments.
              </p>
              <ul className="mt-4 space-y-3">
                {analysis.novelty_candidates.slice(0, 8).map((n, idx) => (
                  <li key={`${n.title}-${idx}`} className="border-b border-[var(--atlas-border)] pb-3 last:border-b-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--atlas-ink)]">{n.title}</span>
                      <span className="text-xs text-[var(--atlas-ink-muted)]">Preliminary · {n.type}</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--atlas-ink-secondary)]">{n.description}</p>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}

        {/* Roadmap */}
        {analysis?.roadmap?.length ? (
          <section className="atlas-surface p-6">
            <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">Research Roadmap</h2>
            <ol className="mt-4 space-y-3">
              {analysis.roadmap.map((r) => (
                <li key={r.id} className="flex items-start gap-3 border-b border-[var(--atlas-border)] pb-3 last:border-b-0 last:pb-0">
                  <span className="font-mono-data mt-0.5 text-xs font-semibold text-[var(--atlas-accent)]">{r.id}</span>
                  <div>
                    <div className="text-sm font-semibold text-[var(--atlas-ink)]">
                      {r.goal} <span className="text-xs font-normal text-[var(--atlas-ink-muted)]">({r.priority})</span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--atlas-ink-secondary)]">{r.action}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        {/* Suggested Experiments */}
        {analysis?.suggested_experiments?.length ? (
          <section className="atlas-surface p-6">
            <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">Suggested Experiments</h2>
            <p className="mt-1 text-xs text-[var(--atlas-ink-muted)]">
              Evidence-based experiment plans — no experimental results are fabricated.
            </p>
            <ul className="mt-4 space-y-3">
              {analysis.suggested_experiments.map((exp, idx) => (
                <li key={`${exp.title}-${idx}`} className="border-b border-[var(--atlas-border)] pb-3 last:border-b-0 last:pb-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--atlas-ink)]">{exp.title}</span>
                    <span className="font-mono-data text-xs text-[var(--atlas-accent)]">{exp.priority}</span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--atlas-ink-secondary)]">{exp.hypothesis}</p>
                  <p className="mt-0.5 text-xs text-[var(--atlas-ink-muted)]">Protocol: {exp.setup}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Literature Check */}
        {works.length > 0 ? (
          <section className="atlas-surface p-6">
            <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">
              External Literature Check ({works.length})
            </h2>
            <ul className="mt-4 divide-y divide-[var(--atlas-border)]">
              {works.slice(0, 10).map((w, idx) => (
                <li key={`${w.title}-${idx}`} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--atlas-ink)]">{w.title}</span>
                    {typeof w.overlap === "number" ? (
                      <span className="font-mono-data text-xs text-[var(--atlas-ink-muted)]">
                        {Math.round(w.overlap * 100)}% overlap
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-[var(--atlas-ink-muted)]">
                    {w.year ? <span>{w.year}</span> : null}
                    {w.source ? <span>{w.source}</span> : null}
                    {w.doi ? <span>DOI: {w.doi}</span> : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Reviews */}
        {reviews.length > 0 ? (
          <section className="atlas-surface p-6">
            <h2 className="font-display text-lg font-medium text-[var(--atlas-ink)]">
              Review Decisions ({reviews.length})
            </h2>
            <ul className="mt-3 space-y-2 text-xs text-[var(--atlas-ink-secondary)]">
              {reviews.map((r) => (
                <li key={r.id}>
                  <strong className="uppercase">{r.decision}</strong> · {r.item_type}: {r.item_key}
                  {r.note ? ` — ${r.note}` : ""}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <footer className="border-t border-[var(--atlas-border)] pt-6 text-xs text-[var(--atlas-ink-muted)]">
          Generated by ATLAS Research-to-Paper Platform. Repository analysis is strictly static and never executes code.
          Novelty and publication assessments are preliminary and require human review against broader literature and
          measured experiments.
        </footer>
      </main>
    </div>
  );
}
