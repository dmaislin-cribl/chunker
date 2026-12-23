// 1.3.148: what the app can't reach, checked when a wizard opens (shared/app/accessCheck.ts). Silent while
// it checks and when everything answered; one Alert listing each refusal and what it stops otherwise.
import { Alert, Text } from '@capra/core';
import { useEffect } from 'react';
import { noteQuiet } from '../../shared/app/bestEffort';
import { accessProblems, type AccessArea } from '../../shared/app/accessCheck';
import { checkAccess } from '../lib/backend';
import { useAppState } from '../lib/hooks';
import { useResource } from '../lib/useResource';

export default function AccessCheck({ areas }: { areas: readonly AccessArea[] }) {
  const { backend } = useAppState();
  // Only once the engine answered: EngineBanner already says when it doesn't.
  const on = !!backend?.available;
  const r = useResource((force) => checkAccess(areas, force), [areas.join(','), on], { on });
  const problems = accessProblems(r.data ?? []);
  // A check that couldn't run says nothing here (the wizard still works); Health lists it with the quiet failures.
  useEffect(() => { if (r.error) noteQuiet('access-check', new Error(r.error)); }, [r.error]);
  if (!on || !problems.length) return null;
  const danger = problems.some((p) => p.tone === 'danger');
  return (
    <div className="span-12" data-access-check>
      <Alert appearance={danger ? 'danger' : 'warning'} title={danger ? 'The app can\'t reach what it needs in Cribl' : 'Some of Cribl is out of the app\'s reach'}
        action={{ label: r.loading ? 'Checking…' : 'Check again', onClick: () => r.refresh(true) }}>
        <ul className="stack-xs">
          {problems.map((p) => (
            <li key={p.id} data-access-problem={p.id}>
              <Text variant="body-sm-semibold">{p.title}</Text>{' '}<Text variant="body-sm-normal">{p.text}</Text>
            </li>
          ))}
        </ul>
      </Alert>
    </div>
  );
}
