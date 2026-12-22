// New run: the Generic HTTP providers behind the query's datasets (shared/sources/httpProvider.ts).
import { useEffect, useState } from 'react';
import type { SearchDataset } from '../../../shared/api';
import type { HttpProvider } from '../../../shared/sources/httpProvider';
import { api } from '../clients';

/** Provider by id; null while it is being read (or when it couldn't be). */
export function useHttpProviders(queryHttp: SearchDataset[]): Record<string, HttpProvider | null> {
  // Generic HTTP providers' endpoints, read once each, so the advice can name the API's own arguments.
  const [providers, setProviders] = useState<Record<string, HttpProvider | null>>({});
  useEffect(() => {
    for (const d of queryHttp) {
      if (!d.provider || d.provider in providers) continue;
      const id = d.provider;
      setProviders((p) => ({ ...p, [id]: null }));
      api.httpProvider(id).then((pv) => pv && setProviders((p) => ({ ...p, [id]: pv })), () => undefined);
    }
  }, [queryHttp]); // eslint-disable-line react-hooks/exhaustive-deps
  return providers;
}
