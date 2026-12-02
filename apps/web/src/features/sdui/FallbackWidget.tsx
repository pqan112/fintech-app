/**
 * What the user sees instead of a widget the client cannot (or must not) render.
 * Strings from the server go through JSX text, which React escapes: "<img onerror>" is shown
 * as text, never parsed as HTML.
 */
export function FallbackWidget({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="widget fallback">
      <div className="error">{title}</div>
      <div className="muted">{detail}</div>
    </div>
  );
}
