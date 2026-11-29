import type { CSSProperties } from 'react';

export interface InlineSegment {
  s: string;
  style: CSSProperties;
  isLink: boolean;
  href: string;
}

export interface CodeToken {
  s: string;
  style: CSSProperties;
}

export type ParsedBlock =
  | {
      kind: 'text';
      style: CSSProperties;
      segs: InlineSegment[];
      marker?: string;
      markerStyle?: CSSProperties;
    }
  | {
      kind: 'code';
      key: string;
      lang: string;
      raw: string;
      lines: CodeToken[][];
    }
  | {
      kind: 'table';
      headers: InlineSegment[][];
      rows: InlineSegment[][][];
    };

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while',
  'import', 'from', 'export', 'default', 'class', 'new', 'await', 'async',
  'of', 'in', 'true', 'false', 'null', 'undefined', 'def', 'print', 'self',
  'None', 'True', 'False', 'elif', 'lambda', 'yield', 'with', 'as', 'try',
  'catch', 'finally', 'throw', 'typeof',
]);

export function parseInlineSegments(text: string, baseStyle: CSSProperties = {}): InlineSegment[] {
  const out: InlineSegment[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;

  const push = (s: string, style: CSSProperties, isLink = false, href = '#') => {
    out.push({ s, style: { ...baseStyle, ...style }, isLink, href });
  };

  while ((m = re.exec(text)) !== null) {
    if (m.index > last) push(text.slice(last, m.index), {});
    const token = m[0];
    if (token.startsWith('**')) {
      push(token.slice(2, -2), { fontWeight: 600, color: '#ffffff' });
    } else if (token.startsWith('`')) {
      push(token.slice(1, -1), {
        fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace",
        fontSize: '.86em',
        padding: '2px 6px',
        borderRadius: '6px',
        background: '#0d1612',
        border: '1px solid #1b2a22',
        color: '#cfe6a0',
      });
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        push(
          linkMatch[1],
          {
            color: '#9bdc5a',
            textDecoration: 'underline',
            textDecorationColor: 'rgba(155,220,90,.4)',
            textUnderlineOffset: '3px',
          },
          true,
          /^https?:\/\//.test(linkMatch[2]) ? linkMatch[2] : '#'
        );
      } else {
        push(token, {});
      }
    } else {
      push(token.slice(1, -1), { fontStyle: 'italic', color: '#eef4f0' });
    }
    last = m.index + token.length;
  }

  if (last < text.length) push(text.slice(last), {});
  return out;
}

export function tokenizeCodeLine(line: string, lang: string): CodeToken[] {
  if (lang === 'text' || lang === 'txt' || !lang) {
    return [{ s: line, style: { color: '#b9c7bf' } }];
  }
  const hash = lang === 'python' || lang === 'py' || lang === 'bash' || lang === 'sh';
  const re = hash
    ? /(#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)(\s*\()?|(\s+|.)/g
    : /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)(\s*\()?|(\s+|.)/g;
  const out: CodeToken[] = [];
  for (const m of line.matchAll(re)) {
    if (m[1]) {
      out.push({ s: m[1], style: { color: '#5d6b64', fontStyle: 'italic' } });
    } else if (m[2]) {
      out.push({ s: m[2], style: { color: '#e3c77d' } });
    } else if (m[3]) {
      out.push({ s: m[3], style: { color: '#7ec8e3' } });
    } else if (m[4]) {
      out.push({
        s: m[4],
        style: {
          color: KEYWORDS.has(m[4]) ? '#9fdc5a' : m[5] ? '#bfe9d6' : '#d5dfd9',
        },
      });
      if (m[5]) out.push({ s: m[5], style: { color: '#8da096' } });
    } else if (m[6]) {
      out.push({
        s: m[6],
        style: {
          color: /^[{}()[\];,.=<>+\-*/!&|:?]$/.test(m[6]) ? '#8da096' : '#d5dfd9',
        },
      });
    }
  }
  return out.length ? out : [{ s: '', style: {} }];
}

export function parseMarkdownBlocks(src: string, streaming: boolean, mid: string): ParsedBlock[] {
  let text = src;
  if (streaming) {
    const open = (text.match(/```/g) || []).length % 2 === 1;
    if (!open) {
      text = text.replace(/(\*{1,2}|`+|\[[^\]]*|\]\([^)]*)$/, '');
      const kb = text.lastIndexOf('**');
      if (kb > -1 && (text.match(/\*\*/g) || []).length % 2 === 1) text = text.slice(0, kb);
      const kc = text.lastIndexOf('`');
      if (kc > -1 && (text.match(/`/g) || []).length % 2 === 1) text = text.slice(0, kc);
    }
  }

  const lines = text.split('\n');
  const blocks: ParsedBlock[] = [];
  const paragraphStyle: CSSProperties = {
    display: 'flex',
    fontSize: '15.5px',
    lineHeight: 1.75,
    color: '#dde7e0',
    letterSpacing: '.005em',
  };

  let i = 0;
  let prevLi = false;
  let ci = 0;

  while (i < lines.length) {
    const ln = lines[i];
    let m: RegExpExecArray | null;

    if ((m = /^```\s*([\w+-]*)\s*$/.exec(ln))) {
      const lang = (m[1] || 'text').toLowerCase();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      i++;
      blocks.push({
        kind: 'code',
        key: `b${mid}:${ci++}`,
        lang,
        raw: body.join('\n'),
        lines: body.map((l) => tokenizeCodeLine(l, lang)),
      });
      prevLi = false;
      continue;
    }

    if (
      /^\s*\|/.test(ln) &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) &&
      /-/.test(lines[i + 1])
    ) {
      const splitRow = (r: string) =>
        r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = splitRow(ln);
      const rawRows: string[][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        rawRows.push(splitRow(lines[i]));
        i++;
      }
      const headers = head.map((h) => parseInlineSegments(h));
      const rows = rawRows.map((r) =>
        head.map((_, cIdx) =>
          parseInlineSegments(r[cIdx] || '', cIdx === 0 ? { fontWeight: 500, color: '#ffffff' } : {})
        )
      );
      blocks.push({ kind: 'table', headers, rows });
      prevLi = false;
      continue;
    }

    if ((m = /^(#{1,3})\s+(.*)$/.exec(ln))) {
      const lv = m[1].length;
      const style: CSSProperties =
        lv === 1
          ? {
              display: 'flex',
              fontSize: '21px',
              lineHeight: 1.35,
              fontWeight: 600,
              color: '#ffffff',
              letterSpacing: '-.01em',
              marginTop: '8px',
            }
          : lv === 2
            ? {
                display: 'flex',
                fontSize: '18px',
                lineHeight: 1.4,
                fontWeight: 600,
                color: '#ffffff',
                letterSpacing: '-.005em',
                marginTop: '6px',
              }
            : {
                display: 'flex',
                fontSize: '15.5px',
                lineHeight: 1.5,
                fontWeight: 600,
                color: '#f2f8f4',
                marginTop: '4px',
              };
      blocks.push({ kind: 'text', style, segs: parseInlineSegments(m[2]) });
      prevLi = false;
      i++;
      continue;
    }

    if (/^\s*(---+|\*\*\*+)\s*$/.test(ln)) {
      blocks.push({
        kind: 'text',
        style: { display: 'block', height: '1px', background: '#1c2822', margin: '8px 0' },
        segs: [],
      });
      prevLi = false;
      i++;
      continue;
    }

    if (/^>\s?/.test(ln)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        q.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({
        kind: 'text',
        style: {
          ...paragraphStyle,
          padding: '2px 0 2px 18px',
          borderLeft: '2px solid #2d4a2f',
          color: '#aebbb3',
        },
        segs: parseInlineSegments(q.join(' ')),
      });
      prevLi = false;
      continue;
    }

    if ((m = /^(\s*)([-*])\s+(.*)$/.exec(ln))) {
      const lvl = Math.floor(m[1].length / 2);
      blocks.push({
        kind: 'text',
        style: {
          ...paragraphStyle,
          gap: '12px',
          paddingLeft: `${lvl * 22}px`,
          marginTop: `${prevLi ? -8 : 0}px`,
        },
        segs: parseInlineSegments(m[3]),
        marker: lvl ? '–' : '•',
        markerStyle: { flex: 'none', width: '16px', textAlign: 'right', color: '#7fb83e' },
      });
      prevLi = true;
      i++;
      continue;
    }

    if ((m = /^(\s*)(\d+)\.\s+(.*)$/.exec(ln))) {
      const lvl = Math.floor(m[1].length / 2);
      blocks.push({
        kind: 'text',
        style: {
          ...paragraphStyle,
          gap: '10px',
          paddingLeft: `${lvl * 22}px`,
          marginTop: `${prevLi ? -8 : 0}px`,
        },
        segs: parseInlineSegments(m[3]),
        marker: `${m[2]}.`,
        markerStyle: {
          flex: 'none',
          minWidth: '22px',
          textAlign: 'right',
          color: '#8a978f',
          fontVariantNumeric: 'tabular-nums',
        },
      });
      prevLi = true;
      i++;
      continue;
    }

    if (/^\s*$/.test(ln)) {
      i++;
      continue;
    }

    const para = [ln];
    i++;
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]) &&
      !/^(```|#{1,3}\s|>|\s*[-*]\s|\s*\d+\.\s|\s*\|)/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push({ kind: 'text', style: paragraphStyle, segs: parseInlineSegments(para.join(' ')) });
    prevLi = false;
  }

  return blocks;
}

export function renderInlineSegments(segs: InlineSegment[]) {
  return segs.map((g, idx) =>
    g.isLink ? (
      <a
        key={idx}
        href={g.href}
        target="_blank"
        rel="noopener noreferrer"
        style={g.style}
      >
        {g.s}
      </a>
    ) : (
      <span key={idx} style={g.style}>
        {g.s}
      </span>
    )
  );
}
