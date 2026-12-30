import { Fragment, type ReactNode } from "react";

/** Безопасное подмножество Markdown: только React-элементы и текст, без HTML. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|\*([^*\s](?:[^*]*?[^*\s])?)\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = m.index;
    if (m[1] !== undefined) out.push(<strong key={key} className="font-semibold">{m[1]}</strong>);
    else if (m[2] !== undefined) out.push(<strong key={key} className="font-semibold">{m[2]}</strong>);
    else if (m[3] !== undefined) out.push(<code key={key} className="rounded bg-muted px-1 py-0.5 text-[0.9em]">{m[3]}</code>);
    else out.push(<em key={key}>{m[4]}</em>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function withBreaks(lines: string[]): ReactNode[] {
  return lines.map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {inline(line)}
    </Fragment>
  ));
}

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "h"; lines: string[] }
  | { kind: "ul" | "ol"; start: number; items: string[][] };

export function AiMarkdown({ text }: { text: string }) {
  const blocks: Block[] = [];
  let separated = true;
  for (const line of (text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    if (!line.trim()) { separated = true; continue; }
    const last = blocks[blocks.length - 1];
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    const bullet = line.match(/^\s*[-*+•]\s+(.*)$/);
    const ordered = line.match(/^\s*(\d{1,9})[.)]\s+(.*)$/);
    if (heading) {
      blocks.push({ kind: "h", lines: [heading[1]] });
    } else if (bullet || ordered) {
      const kind = ordered ? "ol" : "ul";
      const content = ordered ? ordered[2] : bullet![1];
      if (last && last.kind === kind) last.items.push([content]);
      else blocks.push({ kind, start: ordered ? Number(ordered[1]) : 1, items: [[content]] });
    } else if (last && (last.kind === "ul" || last.kind === "ol") && !separated && /^\s{2,}\S/.test(line)) {
      last.items[last.items.length - 1].push(line.trim());
    } else if (last && last.kind === "p" && !separated) {
      last.lines.push(line);
    } else {
      blocks.push({ kind: "p", lines: [line] });
    }
    separated = false;
  }

  return (
    <div data-ai-markdown className="mt-2 space-y-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
      {blocks.map((b, i) => {
        if (b.kind === "h") return <p key={i} className="font-semibold">{withBreaks(b.lines)}</p>;
        if (b.kind === "p") return <p key={i}>{withBreaks(b.lines)}</p>;
        const items = b.items.map((item, j) => <li key={j}>{withBreaks(item)}</li>);
        return b.kind === "ol"
          ? <ol key={i} start={b.start} className="list-decimal space-y-1 pl-5">{items}</ol>
          : <ul key={i} className="list-disc space-y-1 pl-5">{items}</ul>;
      })}
    </div>
  );
}
