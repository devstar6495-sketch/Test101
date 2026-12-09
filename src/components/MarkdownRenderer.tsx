import React from 'react';

interface MarkdownRendererProps {
  content: string;
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|https?:\/\/[^\s)]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);
  let keyIdx = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const inner = token.slice(2, -2);
      nodes.push(
        <strong key={keyIdx++} className="font-semibold text-[#0b0c0c]">
          {inner.startsWith('`') && inner.endsWith('`') && inner.length > 2 ? (
            <code className="font-mono text-[12.5px] font-semibold bg-[#f4f8fb] text-[#1d70b8] px-1.5 py-0.5 rounded-[3px]">
              {inner.slice(1, -1)}
            </code>
          ) : (
            renderInline(inner)
          )}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={keyIdx++}
          className="font-mono text-[12.5px] bg-[#F1F4F8] text-[#1d70b8] px-1 py-0.5 rounded-[3px]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={keyIdx++} className="italic text-[#334155]">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('http://') || token.startsWith('https://')) {
      const cleaned = token.replace(/[.,;]+$/, '');
      const trailing = token.slice(cleaned.length);
      nodes.push(
        <a
          key={keyIdx++}
          href={cleaned}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#1d70b8] underline decoration-[#CBD3DE] underline-offset-2 hover:decoration-[#1d70b8] break-all"
        >
          {cleaned}
        </a>
      );
      if (trailing) nodes.push(trailing);
    }
    lastIndex = match.index + token.length;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown table block
    if (trimmed.startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|---') || (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim()))) {
      const headers = parseTableRow(trimmed);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      elements.push(
        <div key={blockKey++} className="my-4 overflow-x-auto border border-[#E2E6EC]">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC]">
                {headers.map((h, idx) => (
                  <th
                    key={idx}
                    className="py-2 px-3 font-semibold text-[#0b0c0c] whitespace-nowrap"
                  >
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6EC]">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-[#f3f2f1]/70">
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`py-2 px-3 align-top text-[#334155] ${
                        cIdx > 0 && row.length <= 6 && cell.length <= 10 ? 'tabular-nums font-medium' : ''
                      }`}
                    >
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // XML-style tag line (for System + User prompt pair)
    if (trimmed === '<system>' || trimmed === '</system>' || trimmed === '<user>' || trimmed === '</user>') {
      elements.push(
        <p key={blockKey++} className="font-mono text-xs text-[#1d70b8] font-medium my-2">
          {trimmed}
        </p>
      );
      i += 1;
      continue;
    }

    // Subheadings
    if (trimmed.startsWith('### ')) {
      elements.push(
        <h4 key={blockKey++} className="text-[14px] font-semibold text-[#0b0c0c] mt-5 mb-2">
          {renderInline(trimmed.slice(4))}
        </h4>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('# ')) {
      elements.push(
        <h3 key={blockKey++} className="text-[16px] font-semibold text-[#0b0c0c] mt-2 mb-2">
          {renderInline(trimmed.slice(2))}
        </h3>
      );
      i += 1;
      continue;
    }

    // Unordered list (supports 2-space nested numbered items cleanly)
    if (trimmed.startsWith('- ')) {
      const items: { text: string; subItems: string[] }[] = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (curTrim.startsWith('- ')) {
          items.push({ text: curTrim.slice(2), subItems: [] });
          i += 1;
        } else if (/^\s{2,}\d+\.\s+/.test(cur) && items.length > 0) {
          items[items.length - 1].subItems.push(curTrim.replace(/^\d+\.\s+/, ''));
          i += 1;
        } else {
          break;
        }
      }
      elements.push(
        <ul key={blockKey++} className="my-2.5 space-y-1.5 pl-4 list-disc marker:text-[#94A3B8] text-[14px] leading-relaxed text-[#334155]">
          {items.map((item, idx) => (
            <li key={idx}>
              <span>{renderInline(item.text)}</span>
              {item.subItems.length > 0 && (
                <ol className="mt-1.5 space-y-1 pl-5 list-decimal marker:text-[#64748B] marker:font-mono marker:text-xs">
                  {item.subItems.map((sub, sIdx) => (
                    <li key={sIdx}>{renderInline(sub)}</li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      elements.push(
        <ol key={blockKey++} className="my-2.5 space-y-1.5 pl-5 list-decimal marker:text-[#64748B] marker:font-mono marker:text-xs text-[14px] leading-relaxed text-[#334155]">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph
    elements.push(
      <p key={blockKey++} className="my-2.5 text-[14px] leading-relaxed text-[#334155]">
        {renderInline(trimmed)}
      </p>
    );
    i += 1;
  }

  return <div>{elements}</div>;
};
