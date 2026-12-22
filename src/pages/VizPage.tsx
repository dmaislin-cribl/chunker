// Visualizations (1.3.117): the visualization library in one place. Pick the style each panel draws
// (saved for you, the same choice as each panel's own Style menu), and see every style on the same
// made-up run, moving on one clock. Follows Capra's Configuration template: PageHeader, then the
// 12-column grid with Capra form fields. Choices save as you pick them, like every per-user preference.
import { Breadcrumb, Breadcrumbs, Button, PageHeader, Pill, SelectField, Text, ToggleButtonGroup, type Key } from '@capra/core';
import { Pause, Play, Reload } from '@capra/icons';
import { useMemo, useRef, useState } from 'react';
import { DEMO_DEFAULTS, demoConfig, demoModel, simulatedRun, simWall, type DemoChoices } from '../../shared/app/flowModel';
import { vizScene } from '../../shared/run/runViz';
import { VIZ_PANELS, VIZ_STYLES, type VizPanelId, type VizStyleId } from '../../shared/app/vizStyles';
import { PageCrumbs } from '../components/ChunkMascot';
import FlowDiagram from '../components/flow/FlowDiagram';
import { useFlowClock } from '../components/flow/useFlowClock';
import HelpTip, { HelpHeading } from '../components/HelpTip';
import PageIntro from '../components/PageIntro';
import VizView from '../components/viz/VizStyles';
import { useVizStyle } from '../lib/vizStyle';

// 'system' (Runs, All runs) has no Style menu yet, so it isn't offered here.
const PANELS = (Object.keys(VIZ_PANELS) as VizPanelId[]).filter((p) => p !== 'system');
const STYLES = Object.keys(VIZ_STYLES) as VizStyleId[];
const LANES = [{ key: '2', text: '2' }, { key: '4', text: '4' }, { key: '8', text: '8' }];
const RANGES = [{ key: '7', text: '7 days' }, { key: '30', text: '30 days' }];

function PanelChoice({ panel }: { panel: VizPanelId }) {
  const [style, setStyle] = useVizStyle(panel);
  const p = VIZ_PANELS[panel];
  return (
    <SelectField label={p.label} value={style} helperText={`${p.where}. Default: ${VIZ_STYLES[p.default].label}.`}
      items={p.styles.map((s) => ({ id: s, label: VIZ_STYLES[s].label }))}
      onChange={(k: Key | null) => k && setStyle(String(k) as VizStyleId)} />
  );
}

export default function VizPage() {
  const ref = useRef<HTMLDivElement>(null);
  const [c, setC] = useState<DemoChoices>({ ...DEMO_DEFAULTS, method: 'lake', days: 7, chunkSeconds: 21_600, concurrency: 4 });
  const clock = useFlowClock(ref, 24_000, 0.4);
  const cfg = useMemo(() => demoConfig(c), [c]);
  const scene = useMemo(() => vizScene(simulatedRun(cfg, clock.t), simWall(clock.t)), [cfg, clock.t]);
  const model = useMemo(() => demoModel(c, clock.t), [c, clock.t]);
  const t = simWall(clock.t);
  const set = (patch: Partial<DemoChoices>) => { setC((x) => ({ ...x, ...patch })); clock.restart(); };
  const offeredOn = (s: VizStyleId) => PANELS.filter((p) => VIZ_PANELS[p].styles.includes(s)).map((p) => VIZ_PANELS[p].label).join(', ');

  const card = (s: VizStyleId) => (
    <div key={s} className={`panel stack-sm viz-gallery-card${s === 'classic' || s === 'river' ? ' wide' : ''}`}>
      <div className="row-between">
        <Text variant="body-md-semibold">{VIZ_STYLES[s].label}</Text>
        {STYLES.indexOf(s) === 0 && <Pill variant="muted" appearance="highlight" inline>Made-up data</Pill>}
      </div>
      <Text variant="body-sm-normal">{VIZ_STYLES[s].blurb}</Text>
      <Text variant="body-sm-normal" color="subtle">{`Offered on: ${offeredOn(s)}.`}</Text>
      {s === 'classic' ? <FlowDiagram model={model} size="full" /> : <VizView style={s} scene={scene} t={t} playing={clock.playing} />}
    </div>
  );

  return (
    <>
      <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Visualizations</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={<HelpTip placement="bottom" label="Visualizations" text="How each panel draws a run. Your choices are saved for you only, in the app's store; everyone else keeps their own." />} />
      <div className="content" ref={ref}>
        <PageIntro id="viz" />
        <div className="span-12 panel stack-md">
          <HelpHeading help="Each panel that shows a run's flow can draw it in one of these styles. The panel's own Style menu sets the same choice. Saved as you pick, for you only.">Your styles</HelpHeading>
          <div className="viz-gallery-fields">
            {PANELS.map((p) => <PanelChoice key={p} panel={p} />)}
          </div>
        </div>
        <div className="span-12 panel stack-md">
          <div className="row-between">
            <HelpHeading help="Every style below draws the same made-up run (no Cribl calls) on one clock, so you can compare them. Change the range or the parallel searches and every style redraws.">Every style on one example run</HelpHeading>
            <div className="row-tight">
              <ToggleButtonGroup size="sm" aria-label="Time range" disallowEmptySelection selectedKeys={new Set([String(c.days)])} onSelectionChange={(k) => set({ days: Number([...k][0]) })} items={RANGES} />
              <ToggleButtonGroup size="sm" aria-label="Parallel searches at a time" disallowEmptySelection selectedKeys={new Set([String(c.concurrency)])} onSelectionChange={(k) => set({ concurrency: Number([...k][0]) })} items={LANES} />
              <Button size="sm" variant="tertiary" leadingIcon={clock.playing ? Pause : Play} onClick={() => clock.setPlaying(!clock.playing)}>{clock.playing ? 'Pause' : 'Play'}</Button>
              <Button size="sm" variant="tertiary" leadingIcon={Reload} onClick={clock.restart}>Replay</Button>
            </div>
          </div>
          <div className="viz-gallery">{STYLES.map(card)}</div>
        </div>
      </div>
    </>
  );
}
