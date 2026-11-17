import { baked, getJson } from '../http';
import { memoRequest } from '../memo';
import type { Lang } from '../i18n';
import { plainNamesDeep } from './plainNames';
import type {
  Bi, CardFull, GlossaryResponse, Health, LangPick, ModelsResponse, RegistrySource,
} from './types';

/**
 * The registry, fetched from whichever API the app has. Both apps serve the same routes:
 *
 *   GET /api/models               cards_index + vocabulary + per-model status (once, at boot)
 *   GET /api/models/{id}?live=false   card text only (tips)
 *   GET /api/models/{id}              card + live data/accuracy (15-minute server cache)
 *   GET /api/glossary             all terms, en + ka (once, at boot)
 *   GET /api/health               { ok, snapshot, narrator: { available, reason } }
 *
 * Baked presentation copy (window.__DEMO_DATA__, written by backend/scripts/export_static.py):
 *   models   = the /api/models?cards=true response (its `cards` carry the live blocks)
 *   glossary = the /api/glossary response
 *   health   = optional; absent means { ok: true, narrator: { available: false } }
 * Missing keys degrade to text without accuracy; the sheets say so.
 */
export function httpSource(apiBase = ''): RegistrySource {
  const s = rawHttpSource(apiBase);
  // Readers see plain names, not the providers' (plainNames.ts): applied to every registry text on the way in.
  return {
    ...s,
    models: async (signal) => plainNamesDeep(await s.models(signal)),
    card: async (id, live, signal) => plainNamesDeep(await s.card(id, live, signal)),
    glossary: async (signal) => plainNamesDeep(await s.glossary(signal)),
  };
}

function rawHttpSource(apiBase = ''): RegistrySource {
  const base = apiBase.replace(/\/$/, '');
  return {
    baked: () => !!baked(),
    async models(signal) {
      const d = baked();
      if (d) {
        if (!d.models) throw new Error('The registry is not in this saved copy.');
        return d.models as ModelsResponse;
      }
      return getJson<ModelsResponse>(`${base}/api/models`, { signal });
    },
    async card(id, live, signal) {
      const d = baked();
      if (d) {
        const hit = (d.models?.cards as CardFull[] | undefined)?.find((c) => c.id === id);
        if (!hit) throw new Error(`The card ${id} is not in this saved copy.`);
        return hit;
      }
      // One fetch per card per tab (text: 30 minutes; live blocks: 5 minutes, the server caches 15), shared by every
      // sheet and list that shows it, so Learn > methods does not spend the gateway's rate limit (kit/memo.ts).
      const url = `${base}/api/models/${encodeURIComponent(id)}?live=${live}`;
      return memoRequest(url, live ? 5 * 60_000 : 30 * 60_000,
                         () => getJson<CardFull>(url, { timeoutMs: live ? 30_000 : undefined }), signal);
    },
    async glossary(signal) {
      const d = baked();
      if (d) {
        if (!d.glossary) throw new Error('The glossary is not in this saved copy.');
        return d.glossary as GlossaryResponse;
      }
      return getJson<GlossaryResponse>(`${base}/api/glossary`, { signal });
    },
    async health(signal) {
      const d = baked();
      if (d) return (d.health as Health | undefined) ?? { ok: true, narrator: { available: false, reason: 'saved copy' } };
      return getJson<Health>(`${base}/api/health`, { signal, timeoutMs: 8_000 });
    },
  };
}

/**
 * Registry text in the reader's language. Registry text never goes through the ka
 * dictionaries: it carries its own `ka`. Missing ka -> the English, with `fallback: true`
 * so the caller shows the small "(English only)" marker.
 */
export function pick(b: Bi | null | undefined, lang: Lang): LangPick {
  if (!b) return { text: '', fallback: false, lang: 'en' };
  if (lang === 'ka') {
    if (b.ka && b.ka.trim()) return { text: b.ka, fallback: false, lang: 'ka' };
    return { text: b.en, fallback: true, lang: 'en' };
  }
  return { text: b.en, fallback: false, lang: 'en' };
}
