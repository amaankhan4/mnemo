export type SnippetPart = {
  text: string;
  highlighted: boolean;
};

const MARK_PATTERN = /<mark>([\s\S]*?)<\/mark>/g;

/**
 * Convert a snippet that may contain <mark>...</mark> from Postgres ts_headline
 * into plain text parts. Everything else stays literal text (never HTML), so
 * rendering the parts with React escapes any markup that came from a document.
 */
export function parseSnippet(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  MARK_PATTERN.lastIndex = 0;
  while ((match = MARK_PATTERN.exec(snippet)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: snippet.slice(lastIndex, match.index), highlighted: false });
    }
    if (match[1]) {
      parts.push({ text: match[1], highlighted: true });
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < snippet.length) {
    parts.push({ text: snippet.slice(lastIndex), highlighted: false });
  }
  return parts;
}
