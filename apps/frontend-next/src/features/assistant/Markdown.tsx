import { Fragment } from 'react';
import { parseBlocks } from './format';
import type { Inline } from './format';

/** An answer as the safe Markdown subset of format.ts: text stays text, only app links (#/...) are links. */
export default function Markdown({ text }: { text: string }) {
  return (
    <div className="as-md">
      {parseBlocks(text).map((b, i) => {
        if (b.t === 'p') return <p key={i}><Inlines parts={b.v} /></p>;
        if (b.t === 'h') return <p key={i} className="as-md-h"><Inlines parts={b.v} /></p>;
        const items = b.items.map((it, j) => <li key={j}><Inlines parts={it} /></li>);
        return b.t === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>;
      })}
    </div>
  );
}

function Inlines({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.t === 'b') return <strong key={i}>{p.v}</strong>;
        if (p.t === 'code') return <code key={i}>{p.v}</code>;
        if (p.t === 'link') return <a key={i} href={p.href} className="dl-link">{p.v}</a>;
        return <Fragment key={i}>{p.v}</Fragment>;
      })}
    </>
  );
}
