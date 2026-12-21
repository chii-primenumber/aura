export type MailTextSegment =
  | { kind: 'text'; text: string }
  | { kind: 'link'; text: string; href: string };

export type MailViewMode = 'html' | 'text';

const DEFAULT_VIEW_KEY = 'aura.mail.defaultView';

export function getDefaultMailView(): MailViewMode {
  try {
    const raw = window.localStorage.getItem(DEFAULT_VIEW_KEY);
    return raw === 'text' ? 'text' : 'html';
  } catch {
    return 'html';
  }
}

export function setDefaultMailView(mode: MailViewMode): void {
  try {
    window.localStorage.setItem(DEFAULT_VIEW_KEY, mode);
  } catch {
    // Ignore storage errors (e.g. private/restricted preview)
  }
}

function trimTrailingUrlPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?') {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')' || last === ']' || last === '}') {
      const open = last === ')' ? '(' : last === ']' ? '[' : '{';
      const opens = url.split(open).length - 1;
      const closes = url.split(last).length - 1;
      if (closes > opens) {
        trailing = last + trailing;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return { url, trailing };
}

const CJK_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
const SPECIAL_LINE_RE =
  /^(>|\[image:.*\]$|©|\s*[-*•·]\s+|\s*\d+[.)、]\s+|[^\s@]+@[^\s@]+\.[^\s@]+$)/i;
const TERMINAL_PUNCT_RE = /[。！？；：.!?:;…\]>》】]$/;
const URL_LINE_RE = /<?https?:\/\//i;

function isStructuredLine(line: string): boolean {
  const t = line.trim();
  if (!t) return true;
  if (SPECIAL_LINE_RE.test(t)) return true;
  if (URL_LINE_RE.test(t)) return true;
  return false;
}

function isShortGreeting(line: string): boolean {
  const t = line.trim();
  return t.length <= 8 && /[,，]$/.test(t);
}

function isStandaloneShortHeading(line: string): boolean {
  const t = line.trim();
  return t.length > 0 && t.length <= 16 && !/[，,、。！？；：.!?:;]$/.test(t) && CJK_RE.test(t);
}

/**
 * Conservatively unwraps RFC 2822 hard line breaks (common in Google/corporate
 * plain-text emails) while preserving paragraphs, URLs, headings, lists, and quotes.
 */
export function reflowMailPlainText(text: string): string {
  if (!text) return '';
  let normalized = text.replace(/\r\n?/g, '\n');
  // Unwrap angle-bracketed multi-line URLs first so they stay intact on one line
  normalized = normalized.replace(/<(https?:\/\/[^>]+)>/gi, (_, inner: string) => {
    return `<${inner.replace(/[\n\t ]+/g, '')}>`;
  });
  normalized = normalized.replace(/\n{3,}/g, '\n\n');

  const rawLines = normalized.split('\n');
  const out: string[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    if (out.length === 0 || out[out.length - 1] === '') {
      out.push(trimmed);
      continue;
    }

    const prev = out[out.length - 1];
    const prevEndsWithTerminal = TERMINAL_PUNCT_RE.test(prev);
    const shouldKeepBreak =
      isStructuredLine(prev) ||
      isStructuredLine(trimmed) ||
      prevEndsWithTerminal ||
      isShortGreeting(prev) ||
      (prev.length <= 16 && isStandaloneShortHeading(prev) && !/[，,、]$/.test(prev) && (trimmed.length <= 16 && !TERMINAL_PUNCT_RE.test(trimmed)));

    if (shouldKeepBreak) {
      out.push(trimmed);
    } else {
      const prevLast = prev[prev.length - 1] ?? '';
      const nextFirst = trimmed[0] ?? '';
      const sep = CJK_RE.test(prevLast) && CJK_RE.test(nextFirst) ? '' : ' ';
      out[out.length - 1] = `${prev}${sep}${trimmed}`;
    }
  }

  return out.join('\n');
}

/**
 * Parses plain-text email bodies into text/link segments.
 * Handles both bare URLs and angle-bracketed `<https://...>` URLs (including
 * multi-line wrapped URLs like Google security alerts).
 */
export function parseMailPlainText(text: string): MailTextSegment[] {
  if (!text) return [];
  const source = reflowMailPlainText(text);
  const pattern = /<(https?:\/\/[^>]+)>|(https?:\/\/[^\s<>"'，。；！？、）》】]+)/gi;
  const segments: MailTextSegment[] = [];
  let cursor = 0;

  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      segments.push({ kind: 'text', text: source.slice(cursor, index) });
    }

    if (match[1] !== undefined) {
      const cleaned = match[1].replace(/[\r\n\t ]+/g, '');
      if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
        segments.push({ kind: 'link', text: cleaned, href: cleaned });
      } else {
        segments.push({ kind: 'text', text: match[0] });
      }
      cursor = index + match[0].length;
    } else if (match[2] !== undefined) {
      const { url, trailing } = trimTrailingUrlPunctuation(match[2]);
      if (url.length > 'https://'.length) {
        segments.push({ kind: 'link', text: url, href: url });
        if (trailing) segments.push({ kind: 'text', text: trailing });
      } else {
        segments.push({ kind: 'text', text: match[0] });
      }
      cursor = index + match[0].length;
    }
  }

  if (cursor < source.length) {
    segments.push({ kind: 'text', text: source.slice(cursor) });
  }
  return segments;
}
