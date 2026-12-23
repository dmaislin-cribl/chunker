import { Alert, Breadcrumb, Breadcrumbs, Button, Link, PageHeader, Spinner, Step, Stepper, Text } from '@capra/core';
import { libTestId } from '../../shared/bench/benchmark';
import LibSearchModal from '../components/bench/LibSearchModal';
import { PageCrumbs } from '../components/ChunkMascot';
import PageIntro from '../components/PageIntro';
import AccessCheck from '../components/AccessCheck';
import type { AccessArea } from '../../shared/app/accessCheck';
import HeaderActions from '../components/HeaderActions';
import SaveTemplateModal from '../components/bench/SaveTemplateModal';
import { ModeSwitch } from '../components/newrun/SectionHead';
import { useNewBenchmark, STEPS } from './newBenchmark/useNewBenchmark';
import { datasetsStep, searchesStep, copiesStep, reviewStep } from './newBenchmark/steps';

/** 1.3.148: what a benchmark reads and writes: datasets, searches, Lake and Lakehouse copies. */
const BENCH_AREAS: readonly AccessArea[] = ['datasets', 'jobs', 'lake', 'lakehouse'];

/**
 * New benchmark (1.3.117): pick a source and a window, choose the copies and the searches, start.
 * 1.3.127: pick every dataset to compare (or come from Runs with runs selected, each giving its source
 * or its destination), then the searches; copies are optional.
 */
export default function NewBenchmarkPage() {
  const v = useNewBenchmark();
  const { addTest, currentDraft, fields, goTo, libOpen, library, loadTemplates, looking, n, name, navigate, next, picks, range, setLibOpen, setLibrary, setTplFrom, setTplSave, source, spec, start, starting, step, stepHead, stepTop, stepVariant, tplFrom, tplSave, tried, tried0 } = v;
  const body = [datasetsStep(v), searchesStep(v), copiesStep(v), reviewStep(v)];

  return (
    <>
      <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb href="/benchmarks">Benchmarks</Breadcrumb><Breadcrumb>New benchmark</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={<HeaderActions><Button size="sm" variant="tertiary" onClick={() => navigate('/benchmarks/sample')}>See the sample report</Button></HeaderActions>} />
      <div className="content">
        <PageIntro id="newBenchmark" />
        <AccessCheck areas={BENCH_AREAS} />
        <div className="span-12 stack-md">
          <Stepper aria-label="Benchmark setup">
            {STEPS.map((t, i) => <Step key={t} title={t} variant={tried === i && i === step ? 'blocked' : stepVariant(i)} />)}
          </Stepper>
          {step > 0 && (
            <div className="row-tight" data-bench-back>
              <Text variant="body-sm-normal" color="subtle">Back to:</Text>
              {STEPS.slice(0, step).map((t, i) => <Link key={t} as="button" type="button" onClick={() => goTo(i)}>{`${i + 1}. ${t}`}</Link>)}
            </div>
          )}
          <div className="panel stack-md" ref={stepTop}>
            <div className="row-between step-focus" ref={stepHead} tabIndex={-1} aria-label={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}>
              <Text as="h2" variant="heading-sm">{`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}</Text>
              <ModeSwitch id="benchmark" label="New benchmark: Easy or Expert" />
            </div>
            {tried0.length > 0 && step < 3 && (
              <div data-step-problems><Alert appearance="danger" layout="inline" title={tried0.length === 1 ? tried0[0]! : 'Before you go on'}>{tried0.length > 1 && <ul className="plain-list">{tried0.map((p) => <li key={p}>{p}</li>)}</ul>}</Alert></div>
            )}
            {body[step]}
          </div>
          <div className="row-between wizard-bar">
            <div><Button variant="secondary" onClick={() => goTo(step - 1)} disabled={step === 0}>Previous</Button></div>
            <div className="row-tight">
              <Button variant="tertiary" onClick={() => navigate('/benchmarks')}>Cancel</Button>
              <Button variant="secondary" onClick={() => setTplSave(true)} disabled={!picks.length}>Save as template…</Button>
              {step < STEPS.length - 1
                ? <Button variant="primary" onClick={next}>Next</Button>
                : <Button variant="primary" onClick={start} pending={starting}>Start benchmark</Button>}
            </div>
          </div>
          {!!looking && <Spinner />}
        </div>
      </div>
      {tplSave && (
        <SaveTemplateModal draft={currentDraft()} step={step} defaultName={name.trim() || spec.name} from={tplFrom}
          onClose={() => setTplSave(false)} onSaved={(t) => { setTplFrom(t); void loadTemplates(); }} />
      )}
      {libOpen && source && (
        <LibSearchModal draft={libOpen} taken={library.map((l) => l.id)} preview={{ datasetId: source, fields, n, seconds: range.latest - range.earliest }}
          onClose={() => setLibOpen(undefined)}
          onSaved={(l) => {
            setLibrary((x) => [...x.filter((y) => y.id !== l.id), l]);
            // An edited copy takes its built-in search's place in the order.
            addTest(libTestId(l.id), l.basedOn);
          }} />
      )}
    </>
  );
}

