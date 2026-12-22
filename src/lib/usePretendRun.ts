// 1.3.129: the pretend run behind the Arcade (menu item and a run's Simulated data feed).
import { useCallback, useEffect, useRef, useState } from 'react';
import { newSim, simCommand, simLive, simSnapshot, stepSim, type SimCommand, type SimState } from '../../shared/arcade/arcadeSim';
import type { Run, RunConfig } from '../../shared/types';
import { appInterval, appVisible } from './popout';

export const TICK_MS = 500;

/** Kept per shape for this app visit: the Arcade page's own, and one per real run it copies. */
const kept = new Map<string, { sim: SimState; speed: number }>();

/**
 * A pretend run that plays by itself (shared/arcade/arcadeSim.ts), ticking while the app (or a pop-out) shows.
 * `like`: a real run's config to copy the shape of (Simulated data on a run's arcade).
 */
export function usePretendRun(key = 'arcade', like?: RunConfig) {
  const make = () => newSim(Date.now(), like ? { like } : {});
  if (!kept.has(key)) kept.set(key, { sim: make(), speed: 1 });
  const k = kept.get(key)!;
  const sim = useRef(k.sim);
  const [speed, setSpeedState] = useState(k.speed);
  const [run, setRun] = useState<Run>(() => simSnapshot(sim.current));
  const [live, setLive] = useState(() => simLive(sim.current));
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const show = useCallback(() => {
    setRun(simSnapshot(sim.current));
    setLive(simLive(sim.current));
  }, []);
  useEffect(() => appInterval(() => {
    if (!appVisible()) return;
    stepSim(sim.current, TICK_MS * speedRef.current);
    show();
  }, TICK_MS), [show]);
  const command = (cmd: SimCommand) => { simCommand(sim.current, cmd); show(); };
  const restart = () => {
    sim.current = make();
    kept.set(key, { sim: sim.current, speed: speedRef.current });
    show();
  };
  const setSpeed = (n: number) => { setSpeedState(n); const e = kept.get(key); if (e) e.speed = n; };
  return { run, live, command, restart, speed, setSpeed };
}

