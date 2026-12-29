import type { MeasuredResult, PaperRecord } from "@/lib/atlas/types";
import type { MeasuredResult as ClientMeasuredResult, Paper as ClientPaper } from "@/lib/atlas/client-types";

type ChartPaper = PaperRecord | ClientPaper;
type ChartMeasured = MeasuredResult | ClientMeasuredResult;

type MetricDatum = {
  metric: string;
  unit: "%" | "";
  paperAvg: number | null;
  paperCount: number;
  measuredAvg: number | null;
  measuredCount: number;
};

const KNOWN_NUMERIC_METRIC_KEYS = new Set([
  "accuracy", "acc", "top-1", "top-5", "f1", "macro-f1", "micro-f1",
  "precision", "recall", "auroc", "auprc", "auc", "map", "mrr", "ndcg",
  "bleu", "rouge", "rouge-l", "miou", "iou", "dice", "pass@1", "exact match",
  "rmse", "mae", "mse", "mape", "perplexity", "psnr", "ssim", "fid", "latency", "throughput",
]);

function parseNumeric(raw: unknown): { value: number; isPercent: boolean } | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { value: raw, isPercent: false };
  }
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*(%)?$/);
  if (!m) {
    const loose = s.match(/(-?\d+(?:\.\d+)?)\s*(%)?/);
    if (!loose) return null;
    const val = Number(loose[1]);
    return Number.isFinite(val) ? { value: val, isPercent: Boolean(loose[2]) } : null;
  }
  const val = Number(m[1]);
  return Number.isFinite(val) ? { value: val, isPercent: Boolean(m[2]) } : null;
}

function normalizeMetricName(name: string): string {
  const low = name.trim().toLowerCase().replace(/_/g, " ");
  if (low === "acc") return "accuracy";
  if (low === "f1 score" || low === "f1-score") return "f1";
  return low;
}

export function extractComparisonMetrics(
  papers: ChartPaper[],
  measuredResults: ChartMeasured[]
): MetricDatum[] {
  const buckets = new Map<
    string,
    { paperVals: number[]; measuredVals: number[]; percentVotes: number }
  >();

  const push = (rawName: string, rawValue: unknown, source: "paper" | "measured") => {
    const metric = normalizeMetricName(rawName);
    if (!metric) return;
    const parsed = parseNumeric(rawValue);
    if (!parsed) return;
    let bucket = buckets.get(metric);
    if (!bucket) {
      bucket = { paperVals: [], measuredVals: [], percentVotes: 0 };
      buckets.set(metric, bucket);
    }
    // Normalize [0,1] decimals for accuracy/f1/precision/recall/auc if compared with percent scale
    let v = parsed.value;
    if (
      !parsed.isPercent &&
      v > 0 &&
      v <= 1 &&
      ["accuracy", "f1", "precision", "recall", "auroc", "auprc", "auc", "iou", "miou", "dice"].includes(metric)
    ) {
      v = Number((v * 100).toFixed(2));
      bucket.percentVotes++;
    } else if (parsed.isPercent) {
      bucket.percentVotes++;
    }
    if (source === "paper") bucket.paperVals.push(v);
    else bucket.measuredVals.push(v);
  };

  for (const p of papers) {
    for (const rr of p.summary?.reported_results || []) {
      push(rr.metric, rr.value, "paper");
    }
  }

  for (const row of measuredResults) {
    const fields = row.fields || {};
    const metricField = Object.entries(fields).find(([k]) => k.toLowerCase() === "metric")?.[1];
    const valueField = Object.entries(fields).find(([k]) =>
      ["value", "score", "result"].includes(k.toLowerCase())
    )?.[1];
    if (metricField && valueField !== undefined) {
      push(metricField, valueField, "measured");
      continue;
    }
    for (const [k, v] of Object.entries(fields)) {
      const norm = normalizeMetricName(k);
      if (KNOWN_NUMERIC_METRIC_KEYS.has(norm)) {
        push(norm, v, "measured");
      }
    }
  }

  const avg = (arr: number[]) =>
    arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null;

  return Array.from(buckets.entries())
    .map(([metric, b]): MetricDatum => ({
      metric: metric.toUpperCase().length <= 4 ? metric.toUpperCase() : metric[0].toUpperCase() + metric.slice(1),
      unit: b.percentVotes > 0 ? "%" : "",
      paperAvg: avg(b.paperVals),
      paperCount: b.paperVals.length,
      measuredAvg: avg(b.measuredVals),
      measuredCount: b.measuredVals.length,
    }))
    .sort((a, b) => {
      const bothA = a.paperAvg !== null && a.measuredAvg !== null ? 0 : 1;
      const bothB = b.paperAvg !== null && b.measuredAvg !== null ? 0 : 1;
      if (bothA !== bothB) return bothA - bothB;
      return b.paperCount + b.measuredCount - (a.paperCount + a.measuredCount);
    })
    .slice(0, 8);
}

export function ResultsChart({
  papers,
  measuredResults,
}: {
  papers: ChartPaper[];
  measuredResults: ChartMeasured[];
}) {
  const metrics = extractComparisonMetrics(papers, measuredResults);

  if (metrics.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-4 py-6 text-center text-xs text-[var(--atlas-ink-muted)]">
        No numeric paper-reported or uploaded measured metrics found yet. Upload a CSV/JSON results file or papers with reported metrics to render a comparison chart.
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...metrics.flatMap((m) => [m.paperAvg ?? 0, m.measuredAvg ?? 0])
  );
  const scaleMax = maxVal <= 100 && metrics.some((m) => m.unit === "%") ? 100 : Math.ceil(maxVal * 1.15);

  const svgWidth = 720;
  const padLeft = 48;
  const padRight = 24;
  const padTop = 20;
  const padBottom = 52;
  const chartW = svgWidth - padLeft - padRight;
  const chartH = 210;
  const groupW = chartW / metrics.length;
  const barW = Math.min(28, Math.max(12, groupW * 0.3));
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-5 text-xs text-[var(--atlas-ink-secondary)]">
        <span className="inline-flex items-center gap-2">
          <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[var(--atlas-ink-muted)]" />
          Paper reported (mean)
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[var(--atlas-accent)]" />
          Your measured runs (mean)
        </span>
      </div>

      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${svgWidth} ${padTop + chartH + padBottom}`}
          className="h-auto w-full min-w-[460px]"
          role="img"
          aria-label="Comparison chart of paper-reported metrics versus uploaded measured results"
        >
          {/* Grid lines */}
          {ticks.map((t) => {
            const y = padTop + chartH - t * chartH;
            const labelVal = Math.round(scaleMax * t * 10) / 10;
            return (
              <g key={t}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={svgWidth - padRight}
                  y2={y}
                  stroke="var(--atlas-border)"
                  strokeDasharray={t === 0 ? undefined : "3 3"}
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="var(--atlas-ink-muted)"
                  fontSize="10"
                  fontFamily="var(--font-mono), monospace"
                >
                  {labelVal}
                </text>
              </g>
            );
          })}

          {/* Grouped bars */}
          {metrics.map((m, idx) => {
            const centerX = padLeft + idx * groupW + groupW / 2;
            const hasPaper = m.paperAvg !== null;
            const hasMeasured = m.measuredAvg !== null;
            const pHeight = hasPaper ? Math.max(2, ((m.paperAvg as number) / scaleMax) * chartH) : 0;
            const mHeight = hasMeasured ? Math.max(2, ((m.measuredAvg as number) / scaleMax) * chartH) : 0;
            const offset = barW / 2 + 2;

            return (
              <g key={m.metric}>
                {hasPaper && (
                  <g>
                    <rect
                      x={centerX - offset - barW / 2}
                      y={padTop + chartH - pHeight}
                      width={barW}
                      height={pHeight}
                      rx={2}
                      fill="var(--atlas-ink-muted)"
                      opacity={0.78}
                    >
                      <title>{`${m.metric} (Paper): ${m.paperAvg}${m.unit} (n=${m.paperCount})`}</title>
                    </rect>
                    <text
                      x={centerX - offset}
                      y={padTop + chartH - pHeight - 5}
                      textAnchor="middle"
                      fill="var(--atlas-ink-secondary)"
                      fontSize="9.5"
                      fontFamily="var(--font-mono), monospace"
                    >
                      {m.paperAvg}
                    </text>
                  </g>
                )}

                {hasMeasured && (
                  <g>
                    <rect
                      x={centerX + offset - barW / 2}
                      y={padTop + chartH - mHeight}
                      width={barW}
                      height={mHeight}
                      rx={2}
                      fill="var(--atlas-accent)"
                    >
                      <title>{`${m.metric} (Measured): ${m.measuredAvg}${m.unit} (n=${m.measuredCount})`}</title>
                    </rect>
                    <text
                      x={centerX + offset}
                      y={padTop + chartH - mHeight - 5}
                      textAnchor="middle"
                      fill="var(--atlas-accent)"
                      fontSize="9.5"
                      fontWeight="600"
                      fontFamily="var(--font-mono), monospace"
                    >
                      {m.measuredAvg}
                    </text>
                  </g>
                )}

                <text
                  x={centerX}
                  y={padTop + chartH + 20}
                  textAnchor="middle"
                  fill="var(--atlas-ink)"
                  fontSize="11"
                  fontWeight="500"
                >
                  {m.metric.length > 14 ? `${m.metric.slice(0, 12)}…` : m.metric}
                </text>
                <text
                  x={centerX}
                  y={padTop + chartH + 34}
                  textAnchor="middle"
                  fill="var(--atlas-ink-muted)"
                  fontSize="9.5"
                  fontFamily="var(--font-mono), monospace"
                >
                  {`p:${m.paperCount} · m:${m.measuredCount}`}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
