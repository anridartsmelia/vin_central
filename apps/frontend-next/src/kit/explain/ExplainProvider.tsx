import type { ReactNode } from 'react';
import { ExplainContextProvider } from './context';
import SheetHost from './SheetHost';
import type { RegistrySource } from './types';

/**
 * <ExplainProvider source? apiBase?>: boot fetch of /api/models + /api/glossary + /api/health,
 * the sheet stack (mirrored in ?sheet=), Explain mode, the narrator flag. Renders the open
 * sheet. Mount once inside LangProvider (spec 6).
 */
export default function ExplainProvider({ source, apiBase, children }: {
  source?: RegistrySource; apiBase?: string; children: ReactNode;
}) {
  return (
    <ExplainContextProvider source={source} apiBase={apiBase} sheetHost={<SheetHost />}>
      {children}
    </ExplainContextProvider>
  );
}
