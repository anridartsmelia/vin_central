import type { FeatureRoute } from '../../shell/registry';

/**
 * The chat assistant: #/assistant (a new conversation) and #/assistant/<conversation id>. Every signed-in role
 * (expert and up); what it may read is decided per role on the server. The menu entry is built in (shell/menu.ts PRIMARY,
 * gated by the access-policy route assistant.status). Area 'learn' only for the shell's bookkeeping: it has no gate.
 */
// The assistant is its own app at /chat/ (apps/assistant-web); this route only sends the reader there.
const routes: FeatureRoute[] = [
  { pattern: '/assistant/:id?', page: () => import('./ToChat'), key: 'assistant', area: 'learn', minRole: 'expert' },
];
export default routes;
