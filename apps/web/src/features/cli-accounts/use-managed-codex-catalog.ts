import { useEffect, useState } from 'react';
import type { PaneCliModelSettings } from '@space/contracts';

type Catalog = {
  status: 'managed' | 'legacy' | 'unavailable';
  models: PaneCliModelSettings['models'];
  lastAttemptAt?: string | null;
  lastRefreshedAt?: string | null;
};
const unavailable: Catalog = {status:'unavailable',models:[]};
export function useManagedCodexCatalog(active: boolean) {
  const [catalog,setCatalog] = useState<Catalog | null>(null);
  useEffect(() => {
    if (!active) { setCatalog(null); return; }
    const abort = new AbortController();
    void fetch('/api/admin/gateway/codex-pane-catalog',{signal:abort.signal,cache:'no-store'}).then(async r => {
      if (!r.ok) return unavailable;
      const data = await r.json();
      return ['managed','legacy','unavailable'].includes(data?.status) && Array.isArray(data.models) ? data as Catalog : unavailable;
    }).catch(() => unavailable).then(result => { if (!abort.signal.aborted) setCatalog(result); });
    return () => abort.abort();
  },[active]);
  return active ? catalog : null;
}
