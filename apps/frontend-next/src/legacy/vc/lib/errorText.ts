import { activeLang } from '../../../kit/i18n';
import type { Lang } from '../../../kit/i18n';
import { ApiError } from '../api/client';

/**
 * What a ported screen says when a request failed (fefix1).
 *
 * `ApiError.message` is the server's English sentence. The screens showed it as it came, so a Georgian reader got
 * English in every error toast. In English it is still shown (it is often the most precise thing to say). In Georgian
 * the error is said from what it is (its kind, status and code, docs/contracts/error-and-states.md), and anything
 * without a better sentence reads as the screen's own fallback, e.g. "Could not save.". Georgian drafts are [native].
 */
export function errorText(e: unknown, fallback: { en: string; ka: string }, lang: Lang = activeLang()): string {
  if (lang !== 'ka') return e instanceof ApiError && e.message ? e.message : fallback.en;
  if (!(e instanceof ApiError)) return fallback.ka;
  const code = e.code ?? '';
  if (/provider_not_configured|not_configured/.test(code)) return 'ეს წყარო ამ სერვერზე გამორთულია.';
  if (/cap|quota|budget|spend/.test(code)) return 'ფასიანი წყაროების ხარჯის ლიმიტი ამოიწურა. უფასო წყაროები ისევ მუშაობს.';
  switch (e.kind) {
    case 'timeout': return 'სერვერმა დროულად არ უპასუხა. სცადეთ თავიდან.';
    case 'unreachable': return 'სერვერთან კავშირი ვერ დამყარდა. შეამოწმეთ ინტერნეტი და სცადეთ თავიდან.';
    case 'busy': return 'სისტემა ახლა დატვირთულია. სცადეთ ცოტა ხანში.';
    case 'unavailable': return 'სერვისი ახლა მიუწვდომელია. სცადეთ ცოტა ხანში.';
    case 'forbidden': return 'ეს თქვენი როლისთვის ხელმისაწვდომი არ არის.';
    case 'notfound': return 'ვერ მოიძებნა.';
    case 'auth': return 'სესია დასრულდა. შედით ხელახლა.';
    default: break;
  }
  if (e.status === 400 || e.status === 422) return 'გაგზავნილი მონაცემები არ იქნა მიღებული. შეამოწმეთ და სცადეთ თავიდან.';
  if (e.status === 409) return 'ეს უკვე არსებობს ან უკვე მიმდინარეობს.';
  return fallback.ka;
}

/** The parts the kit's ApiProblem / FailState read, from a legacy ApiError (its `cause` is the kit's own error). */
export function problemOf(e: unknown): { error: string; cause: unknown } {
  const cause = e instanceof ApiError && (e as { cause?: unknown }).cause !== undefined ? (e as { cause?: unknown }).cause : e;
  return { error: String(e instanceof Error ? `${e.name}: ${e.message}` : e), cause };
}
