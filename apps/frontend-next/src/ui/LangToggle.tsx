import { useLang } from '../kit/i18n';

/**
 * Two buttons, no dropdown.
 *
 * With exactly two languages a select costs a click to open and a click to
 * choose, and hides the option you are not on. Both are visible, the current
 * one is marked, and each is labelled in its own language — a reader looking
 * for Georgian is looking for "ქართული", not for the word "Georgian" written
 * in a language they are trying to leave.
 *
 * In the header (spec 3.1) there is room for "EN | ქართული" at 375px next to the app
 * name, "?" and settings; "English" in full would push the row past the screen edge.
 * The English button still reads "English" to a screen reader.
 */
// A language's own name, never translated: Georgian readers of this button hear "English".
const ENGLISH = 'English';

export default function LangToggle() {
  const { lang, set } = useLang();
  return (
    <div className="langtoggle dl-langtoggle" role="group" aria-label="Language / ენა" data-tour="shell.lang">
      <button type="button" onClick={() => set('en')} lang="en" aria-label={ENGLISH}
              aria-pressed={lang === 'en'}
              className={lang === 'en' ? 'on' : ''}>EN</button>
      <button type="button" onClick={() => set('ka')} lang="ka"
              aria-pressed={lang === 'ka'}
              className={lang === 'ka' ? 'on' : ''}>ქართული</button>
    </div>
  );
}
