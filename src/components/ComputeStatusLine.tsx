// Whether Search v2 compute is running or asleep, shown where you choose v2 datasets and their fields,
// so a slow first search doesn't look broken. While a search waits for compute it says so instead.
import { Alert, Text } from '@capra/core';
import { PROVISIONING_TEXT } from '../../shared/api';
import { computeText } from '../../shared/plan/compute';
import { useComputeStatus } from '../lib/compute';
import { useProvisioning } from '../lib/provisioning';

export default function ComputeStatusLine({ v2 }: { v2: string[] }) {
  const status = useComputeStatus(v2.length > 0);
  const provisioning = useProvisioning();
  if (!v2.length) return null;
  const which = v2.length === 1 ? `${v2[0]} is a v2 dataset` : `${v2.join(', ')} are v2 datasets`;
  if (provisioning) {
    return (
      <Alert appearance="info" layout="inline" title={`Cribl Search: ${PROVISIONING_TEXT[provisioning]}`}>
        <Text variant="body-sm-normal">{`Cribl is starting Search v2 compute for this search. ${provisioning === 'warm' ? 'A stopped machine is restarting: about 15 seconds.' : 'A new machine is starting: this can take a few minutes.'} Nothing is wrong; it carries on by itself.`}</Text>
      </Alert>
    );
  }
  if (!status) return null;
  const t = computeText(status);
  return t.ready
    ? <Text variant="body-sm-normal" color="subtle" role="status">{`${which}. ${t.title}. ${t.text}`}</Text>
    : (
      <Alert appearance="info" layout="inline" title={t.title}>
        <Text variant="body-sm-normal">{`${which}. ${t.text}`}</Text>
      </Alert>
    );
}
