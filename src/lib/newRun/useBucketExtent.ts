// New run: where a bucket's objects are over all time (1.3.69, shared/sources/objectsRange.ts).
import { useEffect, useState } from 'react';
import { objectsExtentQuery, parseExtent, type ObjectsExtent } from '../../../shared/sources/objectsRange';
import { api } from '../clients';
import { quiet, noteQuiet } from '../../../shared/app/bestEffort';

export interface BucketExtent {
  key: string;
  x?: ObjectsExtent;
  running?: boolean;
}

/**
 * `bucketKey` is set when the range holds no objects: one listing over all time (canceled if the key
 * changes) finds where the bucket's objects are. `datasets`: the query's datasets.
 */
export function useBucketExtent(bucketKey: string | undefined, datasets: string[]): BucketExtent | undefined {
  const [bucketAll, setBucketAll] = useState<BucketExtent>();
  useEffect(() => {
    if (!bucketKey) return;
    let current = true;
    setBucketAll({ key: bucketKey, running: true });
    void (async () => {
      let id = '';
      try {
        id = await api.createJob(objectsExtentQuery(datasets), 0, Math.floor(Date.now() / 1000));
        const done = await api.waitForJob(id, { timeoutMs: 300_000, isCurrent: () => current });
        if (!done) return void api.cancelJob(id).catch(quiet('useBucketExtent'));
        const res = await api.results(id, 1);
        if (current) setBucketAll({ key: bucketKey, x: parseExtent(res.rows[0]) });
      } catch (quietErr) {
        noteQuiet('useBucketExtent', quietErr);
        if (id) void api.cancelJob(id).catch(quiet('useBucketExtent'));
        if (current) setBucketAll({ key: bucketKey });
      }
    })();
    return () => { current = false; };
  }, [bucketKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return bucketAll;
}
