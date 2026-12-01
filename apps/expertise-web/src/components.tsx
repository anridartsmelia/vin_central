import type { CSSProperties, ReactNode } from 'react';
import { SOURCE, factText, sourceLine } from './ka';
import { Logo } from './Logo';
import type { SourceView } from './types';
import { go } from './router';

// ---------------------------------------------------------------------------------------------- icons (in a circle)
// Colours are CA · Core tokens: the solid feedback colours for an answer, the subtle ones for a warning, neutrals for the rest.

const fill = (t: string): CSSProperties => ({ fill: `var(${t})` });
const stroke = (t: string): CSSProperties => ({ stroke: `var(${t})` });

export function IconYes() {
  return (
    <svg className="icon" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="14" style={fill('--ca-feedback-success-solid')} />
      <path d="M8 14.5l4 4 8-9" fill="none" style={stroke('--ca-feedback-success-on-solid')} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconNo() {
  return (
    <svg className="icon" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="14" style={fill('--ca-feedback-danger-solid')} />
      <path d="M9.5 9.5l9 9M18.5 9.5l-9 9" fill="none" style={stroke('--ca-feedback-danger-on-solid')} strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconWarn() {
  return (
    <svg className="icon" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="14" style={fill('--ca-feedback-warning-subtle')} />
      <path d="M14 8v7.5M14 19.5v.5" fill="none" style={stroke('--ca-feedback-warning-fg')} strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconUnknown() {
  return (
    <svg className="icon" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="14" style={fill('--ca-bg-muted')} />
      <path d="M11 11.2a3 3 0 1 1 4.2 2.8c-.8.4-1.2 1-1.2 1.8v.7M14 19.6v.4" fill="none" style={stroke('--ca-text-secondary')} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function IconSpin() {
  return (
    <svg className="icon" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="12" fill="none" style={stroke('--ca-bg-muted')} strokeWidth="3" />
      <path className="spin" d="M14 2a12 12 0 0 1 12 12" fill="none" style={stroke('--ca-text-primary')} strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function IconRing() {
  return (
    <svg className="icon" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="12" fill="none" style={stroke('--ca-border-field')} strokeWidth="3" />
    </svg>
  );
}

function IconPicture() {
  return (
    <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
      <rect x="6" y="10" width="36" height="28" rx="4" fill="none" style={stroke('--ca-border-strong')} strokeWidth="2.5" />
      <circle cx="17" cy="20" r="3.5" style={fill('--ca-border-strong')} />
      <path d="M8 34l10-9 7 6 6-5 9 8" fill="none" style={stroke('--ca-border-strong')} strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}

// ---------------------------------------------------------------------------------------------- frame

export function Header({ onLogout, here }: { onLogout: () => void; here: 'search' | 'history' }) {
  return (
    <header className="top">
      <div className="top-in">
        <a className="brand" href="/" aria-label="ექსპერტიზა" onClick={(e) => { e.preventDefault(); go('/'); }}>
          <Logo height={18} />
          <span className="pn">ექსპერტიზა</span>
        </a>
        <nav className="nav" aria-label="მენიუ">
          {here === 'history' ? (
            <a href="/" onClick={(e) => { e.preventDefault(); go('/'); }}>ძიება</a>
          ) : (
            <a href="/history" onClick={(e) => { e.preventDefault(); go('/history'); }}>ისტორია</a>
          )}
          <button type="button" className="quiet" onClick={onLogout}>გასვლა</button>
        </nav>
      </div>
    </header>
  );
}

export function Pill({ tone, children }: { tone: 'good' | 'bad' | 'warn' | 'muted'; children: ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

export function Section({ label, title, note, children }: { label: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={label} className="stack">
      {note ? (
        <div className="stack-s">
          <h2>{title}</h2>
          <p className="small">{note}</p>
        </div>
      ) : (
        <h2>{title}</h2>
      )}
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------- sources

export function SourceBlock({ s, answered }: { s: SourceView; answered: boolean }) {
  const name = SOURCE[s.key];
  const warn = s.state === 'failed';
  const line = sourceLine(s, answered);
  return (
    <article className="source" aria-label={name.name} data-source={s.key} data-state={s.state}>
      <div className={`source-head${warn ? ' warn' : ''}`}>
        {s.state === 'waiting' ? <IconSpin /> : warn ? <IconWarn /> : s.state === 'empty' ? <IconUnknown /> : <IconYes />}
        <div className="stack-s" style={{ gap: 2 }}>
          <h3>{name.name}</h3>
          <span className="s">
            {warn ? 'ვერ შემოწმდა' : s.state === 'empty' ? (s.key === 'nhtsa' ? 'VIN ვერ გაიშიფრა' : 'მანქანა ვერ მოიძებნა') : name.sub}
          </span>
        </div>
      </div>
      {s.facts.length > 0 && (
        <dl className="facts">
          {s.facts.map((f) => {
            const [k, v] = factText(f);
            return (
              <div className="fact" key={f.key}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            );
          })}
        </dl>
      )}
      {line && <p className="source-line">{line}</p>}
    </article>
  );
}

export function Sources({ sources, answered, collecting }: { sources: SourceView[]; answered: boolean; collecting: boolean }) {
  return (
    <Section
      label="მონაცემები წყაროების მიხედვით"
      title="მონაცემები წყაროების მიხედვით"
      note={collecting ? 'თითოეული წყარო ივსება, როგორც კი პასუხი მოვა.' : 'რა მოგვცა თითოეულმა წყარომ.'}
    >
      {sources.map((s) => (
        <SourceBlock key={s.key} s={s} answered={answered} />
      ))}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------- photos

export function Photo({ url, n, label }: { url: string | null; n: number | null; label: string }) {
  return (
    <div className="photo" role="img" aria-label={n !== null ? (label ? `ფოტო ${n + 1}: ${label}` : `ფოტო ${n + 1}`) : label || "ფოტო"}>
      {url ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <IconPicture />}
      {n !== null && <span className="tagp">ფოტო {n + 1}</span>}
    </div>
  );
}
