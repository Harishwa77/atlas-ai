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

/** Extract PDF text with the local Node stream parser; scanned PDFs need OCR. */
export async function extractPdfLocal(content: Buffer): Promise<ExtractedPdf> {
  const extracted = extractPdfTextBestEffort(content);
  return { ...extracted, suggested_title: extracted.suggested_title || null };
}
