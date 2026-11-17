import { useTx } from '../i18n';
import { LEVEL_DOTS, LEVEL_WORD, REASON_TEXT, ruleVars } from './confidence';
import { useExplain } from './context';
import { useTip } from './Tip';
import type { Level, ReasonCode, SheetRef } from './types';

/**
 * The confidence word: dots + word, never colour alone (spec 5.6, 7, 10).
 * Its tip gives the reasons in words and always the printed rule ("every badge prints its
 * rule", decision D2). In a sheet, `size="md"` prints the reasons and rule inline instead.
 */
export function useLevelWords() {
  const x = useTx();
  const vars = ruleVars();
  return {
    word: (l: Level) => x.t(LEVEL_WORD[l]),
    reason: (r: ReasonCode) => x.tp(REASON_TEXT[r], vars),
    rule: (rule: string) => x.tp(rule, vars),
  };
}

export default function ConfidenceBadge({ level, reasons, rule, size = 'sm', more }: {
  level: Level; reasons: ReasonCode[]; rule: string; size?: 'sm' | 'md'; more?: SheetRef;
}) {
  const x = useTx();
  const w = useLevelWords();
  const { open } = useExplain();
  const word = w.word(level);
  const because = reasons.map(w.reason);
  const ruleText = w.rule(rule);
  const desc = (because.length ? x.tp('{level} because: {reasons}.', { level: word, reasons: because.join('; ') }) + ' ' : '')
    + x.tp('Rule: {rule}', { rule: ruleText });
  const tip = useTip({ desc });

  if (size === 'md') {
    return (
      <div className={`dl-conf-block dl-conf--${level}`}>
        <span className={`dl-conf dl-conf--${level}`}>
          <span className="dl-conf-dots" aria-hidden="true">{LEVEL_DOTS[level]}</span> {word}
        </span>
        {because.length > 0 && (
          <>
            <p className="dl-conf-lede">{x.tp('This is {level} because:', { level: word.toLowerCase() })}</p>
            <ul className="dl-conf-reasons">{because.map((r) => <li key={r}>{r}</li>)}</ul>
          </>
        )}
        <p className="dl-conf-rule">{x.tp('Rule: {rule}', { rule: ruleText })}</p>
      </div>
    );
  }

  return (
    <>
      <button type="button" className={`dl-conf dl-conf--${level}`} {...tip.triggerProps}
              aria-label={x.tp('Confidence: {level}', { level: word })}
              onClick={(e) => {
                if (more) open(more, e.currentTarget);
                else tip.toggle();
              }}>
        <span className="dl-conf-dots" aria-hidden="true">{LEVEL_DOTS[level]}</span>
        <span className="dl-conf-word">{word}</span>
      </button>
      {tip.render(
        <>
          {because.length > 0 && <p>{x.tp('{level} because: {reasons}.', { level: word, reasons: because.join('; ') })}</p>}
          <p className="dl-tip-rule">{x.tp('Rule: {rule}', { rule: ruleText })}</p>
        </>,
      )}
    </>
  );
}
