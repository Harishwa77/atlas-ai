"use client";

import { Fragment, useState, type ReactNode } from "react";

function safeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Matches: `code`, **bold**, *italic*, [label](url)
  const tokenRx = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRx.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}-${idx++}`;
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={k}
          className="font-mono-data rounded bg-[var(--atlas-surface-subtle)] px-1.5 py-0.5 text-[0.82em] text-[var(--atlas-ink)]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={k} className="font-semibold text-[var(--atlas-ink)]">
          {renderInline(token.slice(2, -2), k)}
        </strong>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={k} className="italic">
          {renderInline(token.slice(1, -1), k)}
        </em>
      );
    } else if (token.startsWith("[")) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const href = m ? safeUrl(m[2]) : null;
      if (m && href) {
        nodes.push(
          <a
            key={k}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-[var(--atlas-accent)] underline decoration-[var(--atlas-accent)]/40 underline-offset-2 hover:decoration-[var(--atlas-accent)]"
          >
            {m[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[var(--atlas-border)] bg-[var(--atlas-canvas)]">
      <div className="flex items-center justify-between border-b border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] px-3 py-1.5 text-[11px] text-[var(--atlas-ink-muted)]">
        <span className="font-mono-data">{language || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="font-medium text-[var(--atlas-ink-secondary)] transition hover:text-[var(--atlas-ink)]"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="font-mono-data overflow-x-auto p-3.5 text-xs leading-relaxed text-[var(--atlas-ink)]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

type Block =
  | { type: "code"; lang: string; content: string }
  | { type: "heading"; level: number; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "quote"; lines: string[] }
  | { type: "hr" }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "paragraph"; text: string };

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isSeparatorRow(line: string): boolean {
  return /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(line.trim());
}

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", lang, content: buf.join("\n") });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({ type: "heading", level: headingMatch[1].length, text: headingMatch[2] });
      i++;
      continue;
    }

    // Table
    if (trimmed.includes("|") && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      const headers = parseTableRow(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim().length > 0) {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "quote", lines: quoteLines });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // Paragraph
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith(">") &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !(lines[i].trim().includes("|") && i + 1 < lines.length && isSeparatorRow(lines[i + 1]))
    ) {
      para.push(lines[i]);
      i++;
    }
    if (para.length > 0) {
      blocks.push({ type: "paragraph", text: para.join("\n") });
    }
  }

  return blocks;
}

export function MarkdownContent({ content }: { content: string }) {
  const blocks = parseBlocks(content);
  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-[var(--atlas-ink)]">
      {blocks.map((block, i) => {
        const key = `b-${i}`;
        if (block.type === "code") {
          return <CodeBlock key={key} code={block.content} language={block.lang} />;
        }
        if (block.type === "hr") {
          return <hr key={key} className="my-3 border-[var(--atlas-border)]" />;
        }
        if (block.type === "heading") {
          const cls =
            block.level === 1
              ? "font-display pt-1 text-lg font-semibold text-[var(--atlas-ink)]"
              : block.level === 2
              ? "font-display pt-1 text-base font-semibold text-[var(--atlas-ink)]"
              : "pt-0.5 text-sm font-semibold text-[var(--atlas-ink)]";
          return (
            <div key={key} className={cls}>
              {renderInline(block.text, key)}
            </div>
          );
        }
        if (block.type === "quote") {
          return (
            <blockquote
              key={key}
              className="border-l-2 border-[var(--atlas-border-strong)] pl-3 text-[var(--atlas-ink-secondary)] italic"
            >
              {block.lines.map((l, j) => (
                <p key={`${key}-q-${j}`}>{renderInline(l, `${key}-q-${j}`)}</p>
              ))}
            </blockquote>
          );
        }
        if (block.type === "ul") {
          return (
            <ul key={key} className="list-disc space-y-1 pl-5 text-[var(--atlas-ink)]">
              {block.items.map((item, j) => (
                <li key={`${key}-li-${j}`}>{renderInline(item, `${key}-li-${j}`)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={key} className="list-decimal space-y-1 pl-5 text-[var(--atlas-ink)]">
              {block.items.map((item, j) => (
                <li key={`${key}-ol-${j}`}>{renderInline(item, `${key}-ol-${j}`)}</li>
              ))}
            </ol>
          );
        }
        if (block.type === "table") {
          return (
            <div key={key} className="my-2 overflow-x-auto rounded-lg border border-[var(--atlas-border)]">
              <table className="w-full min-w-[360px] text-left text-xs">
                <thead className="border-b border-[var(--atlas-border)] bg-[var(--atlas-surface-subtle)] text-[var(--atlas-ink-secondary)]">
                  <tr>
                    {block.headers.map((h, j) => (
                      <th key={`${key}-th-${j}`} className="px-3 py-2 font-semibold">
                        {renderInline(h, `${key}-th-${j}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--atlas-border)]">
                  {block.rows.map((row, r) => (
                    <tr key={`${key}-tr-${r}`}>
                      {block.headers.map((_, c) => (
                        <td key={`${key}-td-${r}-${c}`} className="px-3 py-2 text-[var(--atlas-ink)]">
                          {renderInline(row[c] || "", `${key}-td-${r}-${c}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        const paraLines = block.text.split("\n");
        return (
          <p key={key} className="whitespace-pre-wrap">
            {paraLines.map((ln, j) => (
              <Fragment key={`${key}-p-${j}`}>
                {j > 0 && <br />}
                {renderInline(ln, `${key}-p-${j}`)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
