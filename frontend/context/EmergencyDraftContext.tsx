import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { emptyDraft, type RequestDraft } from '@/utils/emergency';

interface DraftApi {
  draft: RequestDraft;
  update: (patch: Partial<RequestDraft>) => void;
  reset: () => void;
}

const DraftContext = createContext<DraftApi>({ draft: emptyDraft(), update: () => undefined, reset: () => undefined });

/** Holds the emergency request while the person moves between type, details and location screens. Lives in memory only. */
export function EmergencyDraftProvider({ children }: { children: React.ReactNode }) {
  const [draft, setDraft] = useState<RequestDraft>(emptyDraft);
  const update = useCallback((patch: Partial<RequestDraft>) => setDraft((d) => ({ ...d, ...patch })), []);
  const reset = useCallback(() => setDraft(emptyDraft()), []);
  const value = useMemo(() => ({ draft, update, reset }), [draft, update, reset]);
  return <DraftContext.Provider value={value}>{children}</DraftContext.Provider>;
}

export const useEmergencyDraft = (): DraftApi => useContext(DraftContext);
