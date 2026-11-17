import type { CSSProperties, KeyboardEvent, RefObject } from 'react';
import type { AssistantStatus, Role } from './api';
import { vinState } from './format';
import { t, type Key, type Lang } from './i18n';
import { CAR_CHIPS, suggestions } from './logic';
import { IconClose, IconExternal, IconSend } from './icons';

/**
 * A new chat. The car comes first: the VIN box (a stamped plate of 17 places that fill as you type, flagging the
 * letters a VIN never has), then questions about that car once the VIN is whole, then questions about the market that fit what
 * this person's assistant can read, and one line on what the assistant can and cannot do. Nothing is sent until a button is
 * pressed: a ?vin= link only fills the box.
 */
export function Start(props: {
  lang: Lang;
  vin: string;
  onVin: (v: string) => void;
  status: AssistantStatus | null;
  role: Role;
  disabled: boolean;
  onAsk: (text: string) => void;
  onOpenCar: (vin: string) => void;
  vinRef: RefObject<HTMLInputElement>;
}) {
  const { lang } = props;
  const v = vinState(props.vin);
  const { market, admin } = suggestions(props.status, props.role);
  const ask = (k: Key, vars: Record<string, string> = {}) => props.onAsk(t(lang, k, vars));
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && v.valid && !props.disabled) {
      e.preventDefault();
      ask('vinAskMsg', { vin: v.value });
    }
  };
  const msg = v.tooLong ? t(lang, 'vinTooLong') : v.bad.length ? t(lang, 'vinBadChars') : v.valid ? t(lang, 'vinOk') : t(lang, 'vinHint');
  const msgTone = v.tooLong || v.bad.length ? 'bad' : v.valid ? 'good' : '';

  return (
    <div className="start">
      <h1>{t(lang, 'emptyTitle')}</h1>
      <p className="scope">{t(lang, 'emptyScope')}</p>

      <div className={`plate${v.valid ? ' valid' : ''}${v.bad.length || v.tooLong ? ' wrong' : ''}`}>
        <label className="plate-label" htmlFor="vin-input">{t(lang, 'vinLabel')}</label>
        <div className="plate-row">
          <input
            id="vin-input"
            ref={props.vinRef}
            className="plate-input"
            value={props.vin}
            maxLength={24}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
            placeholder="4T1BF1FK2EU336816"
            aria-describedby="vin-msg"
            aria-invalid={v.bad.length > 0 || v.tooLong}
            onChange={(e) => props.onVin(e.target.value.toUpperCase())}
            onKeyDown={onKey}
          />
          {props.vin && (
            <button type="button" className="icon-btn plate-clear" aria-label={t(lang, 'vinClear')} onClick={() => { props.onVin(''); props.vinRef.current?.focus(); }}>
              <IconClose size={16} />
            </button>
          )}
        </div>
        <div className="rail" aria-hidden="true">
          {Array.from({ length: 17 }, (_, i) => (
            <i key={i} style={{ '--i': i } as CSSProperties} className={i < Math.min(v.length, 17) ? (v.bad.includes(i) ? 'bad' : 'on') : ''} />
          ))}
        </div>
        <div className="plate-foot">
          <p id="vin-msg" className={`plate-msg ${msgTone}`}>{msg}</p>
          <span className="plate-count mono" aria-hidden="true">{t(lang, 'vinCount', { n: Math.min(v.length, 17) })}</span>
        </div>
        <button type="button" className="btn primary plate-go" disabled={!v.valid || props.disabled} onClick={() => ask('vinAskMsg', { vin: v.value })}>
          {t(lang, 'vinAsk')} <IconSend size={16} />
        </button>
      </div>

      {v.valid && (
        <div className="chips" role="group" aria-label={t(lang, 'carTitle')}>
          <p className="chips-title">{t(lang, 'carTitle')}</p>
          {CAR_CHIPS.map((k) => (
            <button key={k} type="button" className="chip" disabled={props.disabled} onClick={() => ask(`${k}.q` as Key, { vin: v.value })}>{t(lang, k)}</button>
          ))}
          <button type="button" className="chip ghost" onClick={() => props.onOpenCar(v.value)}>{t(lang, 'openCar')} <IconExternal size={14} /></button>
        </div>
      )}

      {market.length > 0 && (
        <div className="chips" role="group" aria-label={t(lang, 'marketTitle')}>
          <p className="chips-title">{t(lang, 'marketTitle')}</p>
          {market.map((k) => (
            <button key={k} type="button" className="chip" disabled={props.disabled} onClick={() => ask(k)}>{t(lang, k)}</button>
          ))}
        </div>
      )}

      {admin.length > 0 && (
        <div className="chips" role="group" aria-label={t(lang, 'adminTitle')}>
          <p className="chips-title">{t(lang, 'adminTitle')}</p>
          {admin.map((k) => (
            <button key={k} type="button" className="chip" disabled={props.disabled} onClick={() => ask(k)}>{t(lang, k)}</button>
          ))}
        </div>
      )}
    </div>
  );
}
