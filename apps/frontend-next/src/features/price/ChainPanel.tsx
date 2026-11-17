import type { Chain } from '../../api/client';
import FlagList from '../../ui/FlagList';
import MethodNote from '../../ui/MethodNote';
import { useT, useTp } from '../../lib/i18n';

/**
 * The forecast as the engine defines it: a base times a chain of components.
 *
 * Two of these multiply by exactly 1.0, and showing them anyway is the point.
 * Market pressure is a flag until enough episodes exist to gate a weight on,
 * and an external event widens the range without moving the centre — we know
 * one happened and which way it pushes, not by how much. A component that
 * changes nothing still carries its reason, and hiding it would make the
 * forecast look like it had considered less than it did.
 */
export default function ChainPanel({ chain }: { chain: Chain }) {
  const t = useT();
  const tp = useTp();
  const running: number[] = [];
  let v = chain.base ?? 0;
  for (const c of chain.components) { v *= c.multiplier; running.push(v); }

  return (
    <div className="card">
      <div className="card-head"><h2>{t('How the number is built')}</h2></div>
      <p className="note">
        {tp('We start from what cars like this actually sold for, then apply {n} '
            + 'adjustments in turn. Each line shows what it changed and why, so you '
            + 'can disagree with any single step.', { n: chain.components.length })}
      </p>

      <FlagList flags={chain.flags} />

      <ol className="chain">
        <li>
          <div className="chain-head">
            <span className="chain-label">{t('base')}</span>
            <span className="chain-value">${(chain.base ?? 0).toLocaleString()}</span>
          </div>
          <div className="chain-say">
            {chain.base_window.n
              ? tp('The typical car of the last six months — {n} sales at {km} km, '
                   + 'model year {yr}.',
                   { n: chain.base_window.n,
                     km: Math.round(chain.base_window.mileage ?? 0).toLocaleString(),
                     yr: Math.round(chain.base_window.year ?? 0) })
              : t('The typical car of the last six months.')}
          </div>
        </li>
        {chain.components.map((c, i) => {
          const neutral = Math.abs(c.multiplier - 1) < 1e-9;
          return (
            <li key={c.name}>
              <div className="chain-head">
                <span className="chain-label">{c.name}</span>
                <span className="chain-value" style={{
                  color: neutral ? 'var(--muted)'
                    : c.effect_pct > 0 ? 'var(--s3)' : 'var(--s5)',
                }}>
                  {neutral ? 'no change' : `${c.effect_pct > 0 ? '+' : ''}${c.effect_pct.toFixed(1)}%`}
                  <span className="chain-run"> → ${Math.round(running[i]).toLocaleString()}</span>
                </span>
              </div>
              <div className="chain-say">{c.sentence}</div>
            </li>
          );
        })}
      </ol>

      <MethodNote title="Why two of the adjustments currently change nothing">
        <p>
          {t('Market pressure is the only forward-looking signal about supply — a '
             + 'surge in purchases shows up as a glut of listings about five months '
             + 'later. It raises a flag and changes no price, because the weight stays '
             + 'zero until roughly fifteen high-pressure episodes exist to test it '
             + 'against. Shipping it as a flag now is what lets that evidence build.')}
        </p>
        <p>
          {t('External events widen the range on one side and leave the centre alone. '
             + 'We know an event happened and which direction it pushes; we do not know '
             + 'the size. Widening says that. Moving the centre would be inventing a '
             + 'magnitude.')}
        </p>
      </MethodNote>
    </div>
  );
}
