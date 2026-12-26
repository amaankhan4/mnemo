import { parseSnippet } from "../lib/snippet";

/**
 * Renders a search snippet as React text nodes. The only interpretation is
 * <mark>...</mark> -> highlighted spans; any other tags in a document stay
 * visible as text and are escaped by React (no dangerouslySetInnerHTML).
 */
export default function HighlightedSnippet({ text }: { text: string }) {
  return (
    <>
      {parseSnippet(text).map((part, index) =>
        part.highlighted ? (
          <mark
            key={index}
            className="rounded bg-amber-200/80 px-0.5 py-0.5 font-medium text-slate-900"
          >
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}
