import { useState } from 'react';
import { api, type Narration } from '../../api/client';
import { useLang, useT, useTp } from '../../lib/i18n';

/**
 * The same explanation, in prose, on request.
 *
 * On request rather than automatically: it costs a model call, and the computed
 * chain above it is already the authoritative answer. This is a convenience for
 * a reader who would rather have four sentences than a table — never a source
 * of figures the chain does not contain.
 */
export default function NarrateBox({ q }: { q: Record<string, string> }) {
  const t = useT();
  const tp = useTp();
  // The narrator writes English only (/api/narrate takes no language), so a
  // Georgian page marks it as English rather than passing it off as Georgian.
  const { lang } = useLang();
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle');
  const [res, setRes] = useState<Narration | null>(null);

  const run = () => {
    setState('loading');
    api.narrate(q)
      .then((r) => { setRes(r); setState('done'); })
      .catch(() => { setRes(null); setState('done'); });
  };

  if (state === 'idle') {
    return (
      <button className="narrate-btn" onClick={run}>
        {t('Explain this in plain words')}
      </button>
    );
  }
  if (state === 'loading') return <div className="narrate loading-sm">{t('writing…')}</div>;
  if (!res || !res.available) {
    return (
      <div className="narrate narrate-off">
        {t('Plain-words explanation needs a language model, which is not configured.')}
        {res?.reason ? <><br /><span className="muted">{res.reason}</span></> : null}
        <br />{t('The chain above is the same answer, in full.')}
      </div>
    );
  }
  return (
    <div className="narrate">
      <span lang="en">{res.text}</span>
      {lang !== 'en' && <span className="muted"> {t('(English)')}</span>}
      <div className="narrate-src">
        {tp('written by {model} from the figures above — it adds none of its own',
            { model: res.model ?? '' })}
      </div>
    </div>
  );
}
