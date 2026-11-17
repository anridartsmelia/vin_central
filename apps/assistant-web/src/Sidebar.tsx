import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode, RefObject } from 'react';
import type { ConversationItem, Me } from './api';
import { roleLabel, t, type Lang } from './i18n';
import { canDelete, isToday } from './logic';
import { CarMark, IconBack, IconClose, IconMore, IconPlus, IconSearch } from './icons';

export type ThemeChoice = 'auto' | 'light' | 'dark';

/**
 * The chat history: New chat, search, Today / Earlier, and on every row a ⋯ button that is always visible (phones
 * have no hover) with Rename for everyone and Delete only for a superadmin (the platform refuses it to anyone else, so nobody
 * else is offered it). On a phone it is a drawer: hidden (and out of the keyboard's way) until the menu button opens it.
 */
export function Sidebar(props: {
  lang: Lang;
  items: ConversationItem[];
  currentId: string | null;
  me: Me | null;
  leftUsd: number | null;
  theme: ThemeChoice;
  listFailed: boolean;
  firstRef: RefObject<HTMLButtonElement>;
  onNew: () => void;
  onPick: (id: string) => void;
  onRename: (id: string, title: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onReload: () => void;
  onTheme: (c: ThemeChoice) => void;
  onClose: () => void;
}) {
  const { lang } = props;
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = props.items.filter((c) => !needle || c.title.toLowerCase().includes(needle));
  const today = shown.filter((c) => isToday(c.updated_at));
  const earlier = shown.filter((c) => !isToday(c.updated_at));
  const group = (title: string, list: ConversationItem[]): ReactNode =>
    list.length ? (
      <div className="group">
        <p className="group-title">{title}</p>
        <ul>
          {list.map((c) => (
            <Row key={c.id} c={c} lang={lang} current={c.id === props.currentId} mayDelete={canDelete(props.me?.role)} onPick={props.onPick} onRename={props.onRename} onDelete={props.onDelete} />
          ))}
        </ul>
      </div>
    ) : null;

  return (
    <aside className="sidebar" id="history" aria-label={t(lang, 'menu')}>
      <div className="side-head">
        <a className="brand" href="/" lang="en">
          <span className="brand-mark" aria-hidden="true"><CarMark size={16} /></span>
          <span className="brand-name">VIN Central</span>
        </a>
        <span className="brand-sub">{t(lang, 'appName')}</span>
        <button type="button" className="icon-btn side-close" aria-label={t(lang, 'close')} onClick={props.onClose}><IconClose /></button>
      </div>
      <button type="button" ref={props.firstRef} className="btn new" onClick={props.onNew}><IconPlus size={16} /> {t(lang, 'newChat')}</button>
      <label className="search">
        <IconSearch size={15} />
        <input type="search" id="chat-search" value={q} placeholder={t(lang, 'search')} aria-label={t(lang, 'search')} onChange={(e) => setQ(e.target.value)} />
      </label>
      <nav className="convs" aria-label={t(lang, 'menu')}>
        {props.listFailed ? (
          <div className="pad">
            <p className="muted">{t(lang, 'listFailed')}</p>
            <button type="button" className="text-btn" onClick={props.onReload}>{t(lang, 'reload')}</button>
          </div>
        ) : (
          <>
            {group(t(lang, 'today'), today)}
            {group(t(lang, 'earlier'), earlier)}
            {!shown.length && <p className="muted pad">{needle ? t(lang, 'noMatches', { q: q.trim() }) : t(lang, 'noChats')}</p>}
          </>
        )}
      </nav>
      <div className="side-foot">
        {props.me && (
          <p className="who">
            <span className="who-mail">{props.me.email}</span>
            <span className="role">{roleLabel(lang, props.me.role)}</span>
          </p>
        )}
        {props.leftUsd !== null && <p className="muted small">{t(lang, 'leftToday', { x: `$${props.leftUsd.toFixed(2)}` })}</p>}
        <div className="seg" role="group" aria-label={t(lang, 'theme')}>
          {(['auto', 'light', 'dark'] as const).map((c) => (
            <button key={c} type="button" aria-pressed={props.theme === c} onClick={() => props.onTheme(c)}>
              {t(lang, c === 'auto' ? 'themeAuto' : c === 'light' ? 'themeLight' : 'themeDark')}
            </button>
          ))}
        </div>
        <a className="back" href="/"><IconBack size={15} /> {t(lang, 'backToApp')}</a>
      </div>
    </aside>
  );
}

function Row(props: {
  c: ConversationItem;
  lang: Lang;
  current: boolean;
  mayDelete: boolean;
  onPick: (id: string) => void;
  onRename: (id: string, title: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const { c, lang } = props;
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(c.title);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const wrap = useRef<HTMLLIElement | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const firstItem = useRef<HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  // the menu closes on a click elsewhere and on Escape (focus goes back to ⋯)
  useEffect(() => {
    if (!menu) return;
    firstItem.current?.focus();
    const away = (e: MouseEvent | TouchEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenu(false);
        moreRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('touchstart', away);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('touchstart', away);
      document.removeEventListener('keydown', esc, true);
    };
  }, [menu]);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const startRename = () => {
    setMenu(false);
    setName(c.title);
    setProblem(null);
    setEditing(true);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const v = name.replace(/\s+/g, ' ').trim();
    if (!v || v === c.title) {
      setEditing(false);
      return;
    }
    setSaving(true);
    const ok = await props.onRename(c.id, v);
    setSaving(false);
    if (ok) {
      setEditing(false);
      setProblem(null);
      window.setTimeout(() => moreRef.current?.focus(), 0);
    } else setProblem(t(lang, 'renameFailed'));
  };
  const remove = async () => {
    setMenu(false);
    if (!window.confirm(t(lang, 'deleteConfirm', { title: c.title }))) return;
    const ok = await props.onDelete(c.id);
    if (!ok) setProblem(t(lang, 'deleteFailed'));
  };

  return (
    <li ref={wrap} className={`${props.current ? 'current' : ''}${menu ? ' menu-open' : ''}`}>
      {editing ? (
        <form className="rename" onSubmit={save}>
          <input
            ref={input}
            value={name}
            maxLength={200}
            aria-label={t(lang, 'renameLabel')}
            disabled={saving}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setEditing(false); window.setTimeout(() => moreRef.current?.focus(), 0); } }}
          />
          <div className="rename-buttons">
            <button type="submit" className="btn small primary" disabled={saving}>{t(lang, 'save')}</button>
            <button type="button" className="btn small ghost" disabled={saving} onClick={() => setEditing(false)}>{t(lang, 'cancelEdit')}</button>
          </div>
        </form>
      ) : (
        <div className="row">
          <button type="button" className="conv" aria-current={props.current ? 'page' : undefined} onClick={() => props.onPick(c.id)}>{c.title}</button>
          <button
            type="button"
            ref={moreRef}
            className="conv-more"
            aria-label={t(lang, 'chatActions', { title: c.title })}
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            <IconMore size={18} />
          </button>
          {menu && (
            <div className="conv-menu">
              <button type="button" ref={firstItem} onClick={startRename}>{t(lang, 'rename')}</button>
              {props.mayDelete && <button type="button" className="danger" onClick={remove}>{t(lang, 'delete')}</button>}
            </div>
          )}
        </div>
      )}
      {problem && <p className="row-problem" role="alert">{problem}</p>}
    </li>
  );
}
