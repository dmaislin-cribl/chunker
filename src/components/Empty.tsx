// 1.3.151: the app's one empty state. Capra's EmptyState with the illustration in the app's theme (its
// light version is a bright disc on a dark page) and EmptyFolder unless another is asked for. Use it for every
// empty list or page; ChunkEmpty (the mascot) stays for the Runs list.
import { EmptyState } from '@capra/core';
import type { ComponentProps } from 'react';
import { useDark } from '../lib/useDark';

type Props = Omit<ComponentProps<typeof EmptyState>, 'theme' | 'illustration'> & { illustration?: ComponentProps<typeof EmptyState>['illustration'] };

export default function Empty({ illustration = 'EmptyFolder', ...rest }: Props) {
  return <EmptyState {...rest} illustration={illustration} theme={useDark() ? 'dark' : 'light'} />;
}
