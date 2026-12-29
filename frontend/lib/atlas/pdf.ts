import { extractText, getDocumentProxy, getMeta } from "unpdf";
import { extractPdfTextBestEffort } from "./analysis";

export type ExtractedPdf = {
  text: string;
  page_texts: string[];
  sections: { section: string; page: number }[];
  total_pages: number;
  extracted_pages: number;
  char_count: number;
  engine: string;
  scanned_or_image_only: boolean;
  suggested_title: string | null;
  identifiers: {
    arxiv_id: string | null;
    doi: string | null;
  };
};

const HEADING_PATTERNS: [string, RegExp][] = [
  ["abstract", /(?:^|\n)\s*(?:\d+\.?\s*)?abstract\b/i],
  ["introduction", /(?:^|\n)\s*(?:\d+\.?\s*|i\.?\s*)?introduction\b/i],
  ["related work", /(?:^|\n)\s*(?:\d+\.?\s*|ii\.?\s*)?related\s+work\b/i],
  ["background", /(?:^|\n)\s*(?:\d+\.?\s*)?background\b/i],
  ["methodology", /(?:^|\n)\s*(?:\d+\.?\s*)?method(?:ology|s)?\b/i],
  ["experiments", /(?:^|\n)\s*(?:\d+\.?\s*)?experiments?(?:\s+and\s+results)?\b/i],
  ["evaluation", /(?:^|\n)\s*(?:\d+\.?\s*)?evaluation\b/i],
  ["results", /(?:^|\n)\s*(?:\d+\.?\s*)?results\b/i],
  ["discussion", /(?:^|\n)\s*(?:\d+\.?\s*)?discussion\b/i],
  ["limitations", /(?:^|\n)\s*(?:\d+\.?\s*)?limitations\b/i],
  ["conclusion", /(?:^|\n)\s*(?:\d+\.?\s*)?conclusions?\b/i],
  ["references", /(?:^|\n)\s*(?:\d+\.?\s*)?references\b/i],
];

function detectSectionsByPage(pageTexts: string[]): { section: string; page: number }[] {
  const seen = new Set<string>();
  const sections: { section: string; page: number }[] = [];
  for (let i = 0; i < pageTexts.length; i++) {
    const pageText = pageTexts[i] || "";
    for (const [label, rx] of HEADING_PATTERNS) {
      if (!seen.has(label) && rx.test(pageText)) {
        seen.add(label);
        sections.push({ section: label, page: i + 1 });
      }
    }
  }
  return sections;
}

function extractIdentifiers(fullText: string, rawLatinFallback = ""): { arxiv_id: string | null; doi: string | null } {
  const corpus = rawLatinFallback ? `${fullText}\n${rawLatinFallback.slice(0, 80_000)}` : fullText;
  const arxivMatch = corpus.match(/arxiv[:\s/]+(\d{4}\.\d{4,5}(?:v\d+)?)/i);
  const doiMatch = corpus.match(/\b(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)\b/i);
  return {
    arxiv_id: arxivMatch ? arxivMatch[1] : null,
    doi: doiMatch ? doiMatch[1].replace(/[.,;)\]]+$/, "") : null,
  };
}

function inferTitle(metaTitle: string | null | undefined, pageTexts: string[]): string | null {
  const cleanedMeta = (metaTitle || "").trim();
  if (
    cleanedMeta.length >= 6 &&
    cleanedMeta.length <= 180 &&
    !/^(untitled|microsoft word|latex|arxiv|document)/i.test(cleanedMeta)
  ) {
    return cleanedMeta;
  }
  const firstPage = (pageTexts[0] || "").trim();
  if (!firstPage) return null;
  const lines = firstPage
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 8 && l.length <= 180 && !/^(arxiv:|preprint|published|proceedings)/i.test(l));
  return lines[0] || null;
}

/**
 * High-accuracy per-page PDF extraction powered by `unpdf`, with graceful fallback
 * to pure-Node stream decoding when PDF.js fails on malformed files.
 */
export async function extractPdfWithUnpdf(content: Buffer): Promise<ExtractedPdf> {
  try {
    const uint8 = new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
    const pdf = await getDocumentProxy(uint8);
    const { totalPages, text: pagesRaw } = await extractText(pdf, { mergePages: false });

    let metaTitle: string | null = null;
    try {
      const meta = await getMeta(pdf);
      const info = meta?.info as { Title?: unknown } | undefined;
      if (typeof info?.Title === "string") metaTitle = info.Title;
    } catch {
      // Metadata optional
    }

    const pageTexts = (Array.isArray(pagesRaw) ? pagesRaw : [String(pagesRaw || "")]).map((p) =>
      String(p || "")
        .replace(/\u0000/g, "")
        .replace(/[ \t]{2,}/g, " ")
        .trim()
    );
    const nonEmptyPages = pageTexts.filter((p) => p.length > 0);
    const fullText = nonEmptyPages.join("\n\n").trim();
    const sections = detectSectionsByPage(pageTexts);
    const identifiers = extractIdentifiers(fullText, content.subarray(0, 60_000).toString("latin1"));
    const suggestedTitle = inferTitle(metaTitle, pageTexts);
    const scannedOrImageOnly = fullText.length < 100;

    return {
      text: fullText,
      page_texts: pageTexts,
      sections,
      total_pages: totalPages || Math.max(1, pageTexts.length),
      extracted_pages: nonEmptyPages.length,
      char_count: fullText.length,
      engine: "unpdf",
      scanned_or_image_only: scannedOrImageOnly,
      suggested_title: suggestedTitle,
      identifiers,
    };
  } catch {
    const fallback = extractPdfTextBestEffort(content);
    return {
      ...fallback,
      suggested_title: fallback.suggested_title || null,
    };
  }
}
