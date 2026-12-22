// 1.3.133 Chunkman: a maze chase through a data centre. Pure: the mazes, moving on the grid, where each
// bug heads, and the points. The mazes are the app's own: aisles between server racks (`#`), events to
// eat (`.`), golden chunks (`o`) that let Chunk fix the bugs, the bugs' repair bay (`B`) behind its door
// (`-`), Chunk's start (`P`), and the cable tunnels on the sides (`T`), which wrap around.
// The game (src/components/arcade/chunkman.ts) draws it and feeds it the run.

export type Dir = 'up' | 'down' | 'left' | 'right';
export const DIRS: Dir[] = ['up', 'left', 'down', 'right'];
export const DELTA: Record<Dir, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
export const OPPOSITE: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' };

export interface MazeDef { name: string; rows: string[] }

/** The racks and aisles. Every aisle connects, and none is a dead end (tests/arcadeMaze.test.ts). */
export const MAZES: MazeDef[] = [
  {
    name: 'SERVER ROOM',
    rows: [
      '#####################',
      '#o........#........o#',
      '#.##.###..#..###.##.#',
      '#.##.###.###.###.##.#',
      '#...................#',
      '#.#.###.#####.###.#.#',
      '#.#...#...#...#...#.#',
      '#.###.###.#.###.###.#',
      '#.....#.......#.....#',
      '###.#.#.##-##.#.#.###',
      'T...#...#BBB#...#...T',
      '###.#.#.#####.#.#.###',
      '#.....#.......#.....#',
      '#.###.#.#####.#.###.#',
      '#o........P........o#',
      '##.#.#.###.###.#.#.##',
      '#....#...#.#...#....#',
      '#.######.#.#.######.#',
      '#...................#',
      '#####################',
    ],
  },
  {
    name: 'COLD AISLE',
    rows: [
      '#####################',
      '#o........#........o#',
      '#.#####.#...#.#####.#',
      '#.#...#.#.#.#.#...#.#',
      '#...#.....#.....#...#',
      '###.#.###.#.###.#.###',
      '#.....#.......#.....#',
      '#.###.#.##-##.#.###.#',
      '#.#.....#BBB#.....#.#',
      'T...###.#####.###...T',
      '#.#...............#.#',
      '#.#.#.#.#####.#.#.#.#',
      '#...#.#...#...#.#...#',
      '###.#.###.#.###.#.###',
      '#o....#...P...#....o#',
      '#.###.#.#####.#.###.#',
      '#...#.....#.....#...#',
      '#.#.#.###.#.###.#.#.#',
      '#...................#',
      '#####################',
    ],
  },
];

export type Cell = 'wall' | 'dot' | 'power' | 'empty' | 'bay' | 'door';
export interface Maze {
  name: string;
  cols: number;
  rows: number;
  cells: Cell[][];
  start: [number, number];
  bay: Array<[number, number]>;
  door: [number, number];
  /** Rows whose ends wrap (the cable tunnels). */
  tunnels: number[];
  dots: number;
}

export function parseMaze(def: MazeDef): Maze {
  const rows = def.rows.length;
  const cols = def.rows[0]!.length;
  let start: [number, number] = [1, 1];
  let door: [number, number] = [1, 1];
  const bay: Array<[number, number]> = [];
  const tunnels: number[] = [];
  let dots = 0;
  const cells = def.rows.map((line, y) => [...line].map((ch, x): Cell => {
    if (ch === '#') return 'wall';
    if (ch === '.') { dots++; return 'dot'; }
    if (ch === 'o') { dots++; return 'power'; }
    if (ch === 'B') { bay.push([x, y]); return 'bay'; }
    if (ch === '-') { door = [x, y]; return 'door'; }
    if (ch === 'P') { start = [x, y]; return 'empty'; }
    if (ch === 'T') { if (!tunnels.includes(y)) tunnels.push(y); return 'empty'; }
    return 'empty';
  }));
  return { name: def.name, cols, rows, cells, start, bay, door, tunnels, dots };
}

/** The maze for a level (they take turns). */
export const mazeFor = (level: number) => parseMaze(MAZES[(Math.max(1, level) - 1) % MAZES.length]!);

/** The cell one step away, wrapping through a tunnel row. */
export function stepCell(m: Maze, x: number, y: number, d: Dir): [number, number] {
  const [dx, dy] = DELTA[d];
  let nx = x + dx;
  const ny = y + dy;
  if (m.tunnels.includes(ny)) nx = (nx + m.cols) % m.cols;
  return [nx, ny];
}

/** Whether a walker can enter (x, y). Chunk never goes through the bay's door; a bug only on its way in or out. */
export function open(m: Maze, x: number, y: number, bug = false): boolean {
  if (y < 0 || y >= m.rows || x < 0 || x >= m.cols) return false;
  const c = m.cells[y]![x]!;
  if (c === 'wall') return false;
  if (c === 'door' || c === 'bay') return bug;
  return true;
}

export const canGo = (m: Maze, x: number, y: number, d: Dir, bug = false) => {
  const [nx, ny] = stepCell(m, x, y, d);
  return open(m, nx, ny, bug);
};

/** The ways out of a cell (for the dead-end test, and for a bug choosing a turn). */
export const exits = (m: Maze, x: number, y: number, bug = false) => DIRS.filter((d) => canGo(m, x, y, d, bug));

/** Every cell Chunk can reach from the start (flood fill). */
export function reachable(m: Maze): Set<string> {
  const seen = new Set<string>([`${m.start[0]},${m.start[1]}`]);
  const todo: Array<[number, number]> = [m.start];
  while (todo.length) {
    const [x, y] = todo.pop()!;
    for (const d of exits(m, x, y)) {
      const [nx, ny] = stepCell(m, x, y, d);
      const k = `${nx},${ny}`;
      if (!seen.has(k)) { seen.add(k); todo.push([nx, ny]); }
    }
  }
  return seen;
}

/** The four bugs, each named after a way a chunk goes wrong, each with its own way of hunting Chunk. */
export type BugKind = 'timeout' | 'throttle' | 'oom' | 'retry';
export interface BugInfo { kind: BugKind; name: string; color: string; how: string }
export const BUGS: BugInfo[] = [
  { kind: 'timeout', name: 'TIMEOUT', color: '#f43f5e', how: 'heads straight for Chunk' },
  { kind: 'throttle', name: 'THROTTLE', color: '#f59e0b', how: 'cuts Chunk off, aiming three aisles ahead of him' },
  { kind: 'oom', name: 'OOM', color: '#a855f7', how: 'follows where Chunk was two seconds ago' },
  { kind: 'retry', name: 'RETRY', color: '#22c55e', how: 'wanders until Chunk comes near, then gives chase' },
];

/** The cell a bug heads for. `trail` is where Chunk was two seconds ago; `corner` is the bug's own corner (scatter). */
export function bugTarget(kind: BugKind, me: [number, number], chunk: [number, number], facing: Dir, trail: [number, number], scatter: boolean, corner: [number, number], wander: [number, number]): [number, number] {
  if (scatter) return corner;
  if (kind === 'timeout') return chunk;
  if (kind === 'throttle') {
    const [dx, dy] = DELTA[facing];
    return [chunk[0] + dx * 3, chunk[1] + dy * 3];
  }
  if (kind === 'oom') return trail;
  // retry: wanders until Chunk is within 6 cells
  return Math.hypot(me[0] - chunk[0], me[1] - chunk[1]) <= 6 ? chunk : wander;
}

/** The bugs' corners when they scatter: top left, top right, bottom left, bottom right. */
export const corners = (m: Maze): Array<[number, number]> => [[1, 1], [m.cols - 2, 1], [1, m.rows - 2], [m.cols - 2, m.rows - 2]];

/**
 * The turn a bug takes at a cell: never straight back (unless it's the only way), the exit that brings it
 * closest to its target; ties go in DIRS order. A frightened bug takes a random exit instead (`roll` 0..1).
 */
export function chooseDir(m: Maze, x: number, y: number, heading: Dir, target: [number, number], frightened: boolean, roll: number, bug = true): Dir {
  let ways = exits(m, x, y, bug).filter((d) => d !== OPPOSITE[heading]);
  if (!ways.length) ways = exits(m, x, y, bug);
  if (!ways.length) return heading;
  if (frightened) return ways[Math.floor(roll * ways.length) % ways.length]!;
  let best = ways[0]!;
  let bestD = Infinity;
  for (const d of ways) {
    const [nx, ny] = stepCell(m, x, y, d);
    const dist = (nx - target[0]) ** 2 + (ny - target[1]) ** 2;
    if (dist < bestD) { bestD = dist; best = d; }
  }
  return best;
}

// ------------------------------------------------------------------ points and pace

export const DOT_POINTS = 10;
export const POWER_POINTS = 50;
/** Fixing bugs in a row while one golden chunk lasts: 200, 400, 800, 1600. */
export const fixPoints = (inARow: number) => 200 * 2 ** Math.min(3, Math.max(0, inARow - 1));
/** A run chunk that finishes during play drops a golden chunk worth this. */
export const RUN_CHUNK_POINTS = 150;
/** How long a golden chunk lets Chunk fix bugs: shorter each level, never under 3 s. */
export const fixSeconds = (level: number) => Math.max(3, 8 - (level - 1) * 0.75);
/** Cells a second: Chunk, a bug, a frightened bug. A storm in the run makes the bugs faster. */
export function speeds(level: number, storm: boolean) {
  const k = Math.min(1.3, 1 + (level - 1) * 0.05);
  return { chunk: 7.2 * Math.min(1.15, k), bug: 6.6 * k * (storm ? 1.12 : 1), frightened: 4.2, eyes: 14 };
}
/** Chase and scatter take turns; later levels chase longer. */
export const scatterSeconds = (level: number) => Math.max(2, 6 - level);
export const chaseSeconds = (level: number) => 18 + level * 2;
