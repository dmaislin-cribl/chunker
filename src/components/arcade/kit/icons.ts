// 1.3.131 arcade kit: the icons the games draw. Capra's own (the page renders them hidden and reads
// their paths, GameIcons.tsx) plus the two dataset kinds Capra has no icon for, drawn here on the same grid.

/** An icon's outline: its SVG path and viewBox, as the Capra icon renders it. */
export interface GameIcon {
  d: string;
  viewBox: string;
  rule?: 'nonzero' | 'evenodd';
}

/** An icon ready to fill on a canvas. */
export interface PathIcon {
  path: Path2D;
  x: number;
  y: number;
  w: number;
  h: number;
  rule: CanvasFillRule;
}
export type Icons = Record<string, PathIcon>;

const OWN_ICONS: Record<string, GameIcon> = {
  bucket: {
    viewBox: '0 0 20 20',
    rule: 'evenodd',
    d: 'M2.5 4.25A1.75 1.75 0 0 1 4.25 2.5h11.5a1.75 1.75 0 0 1 1.75 1.75v.75h-15zM3.1 6.5h13.8l-1.6 9.9A2 2 0 0 1 13.33 18H6.67a2 2 0 0 1-1.97-1.6zM4.35 10.25h11.3l-.24 1.5H4.6z',
  },
  blob: {
    viewBox: '0 0 20 20',
    rule: 'evenodd',
    d: 'M5.75 17a4.25 4.25 0 0 1-.6-8.46 5.25 5.25 0 0 1 10.15-1.3A4.5 4.5 0 0 1 14.75 17zM6.9 12.9a1.15 1.15 0 1 0 2.3 0 1.15 1.15 0 1 0-2.3 0zM10.8 12.9a1.15 1.15 0 1 0 2.3 0 1.15 1.15 0 1 0-2.3 0z',
  },
};

/** Icons as Path2D, scaled from their viewBox when drawn. A path the browser can't read is left out (its food falls back to a label). */
export function pathIcons(capra: Record<string, GameIcon> = {}): Icons {
  const out: Icons = {};
  for (const [name, ic] of Object.entries({ ...capra, ...OWN_ICONS })) {
    try {
      const vb = String(ic.viewBox || '0 0 20 20').split(/[\s,]+/).map(Number);
      out[name] = { path: new Path2D(ic.d), x: vb[0] || 0, y: vb[1] || 0, w: vb[2] || 20, h: vb[3] || 20, rule: ic.rule === 'evenodd' ? 'evenodd' : 'nonzero' };
    } catch {
      // left out
    }
  }
  return out;
}

/** A dataset as food: what it is called and how it is drawn. */
export interface Food {
  id: string;
  label: string;
  icon: string;
  color: string;
}

/** Each Cribl Search dataset kind, as Chunkalicious feeds them. */
export const FOODS: Food[] = [
  { id: 'lake', label: 'LAKE', icon: 'Lake', color: '#2563eb' },
  { id: 'lakehouse', label: 'LAKEHOUSE', icon: 'Lakehouse', color: '#0d9488' },
  { id: 's3', label: 'S3 BUCKET', icon: 'bucket', color: '#ea580c' },
  { id: 'blob', label: 'AZURE BLOB', icon: 'blob', color: '#0284c7' },
  { id: 'http', label: 'HTTP API', icon: 'ApiOutlined', color: '#7c3aed' },
  { id: 'metrics', label: 'CRIBL_METRICS', icon: 'Metrics', color: '#16a34a' },
  { id: 'view', label: 'DATASET VIEW', icon: 'Eye', color: '#db2777' },
];

/** The food kind a dataset name looks like (Lakehouse before Lake; S3 and CloudTrail are buckets). */
export function foodFor(name: string): Food {
  const n = name.toLowerCase();
  const pick = (id: string) => FOODS.find((f) => f.id === id)!;
  if (/lakehouse/.test(n)) return pick('lakehouse');
  if (/metric/.test(n)) return pick('metrics');
  if (/blob|azure/.test(n)) return pick('blob');
  if (/s3|bucket|cloudtrail|vpc|flow/.test(n)) return pick('s3');
  if (/http|api/.test(n)) return pick('http');
  if (/view/.test(n)) return pick('view');
  return pick('lake');
}
