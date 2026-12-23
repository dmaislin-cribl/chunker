// 1.3.146: one colour per job status (JobStatusPill in src/components/common.tsx), used by the Jobs
// page, the job viewer, a benchmark's Search jobs and its searches table.
import { describe, expect, it } from 'vitest';
import { jobAppearance } from '../src/components/common';

describe('job status colours', () => {
  it('maps Cribl job and benchmark search states', () => {
    expect(['completed', 'done'].map(jobAppearance)).toEqual(['success', 'success']);
    expect(['failed', 'timeout', 'failed: out of time'].map(jobAppearance)).toEqual(['danger', 'danger', 'danger']);
    expect(['canceled', 'cancelled'].map(jobAppearance)).toEqual(['warning', 'warning']);
    expect(['running', 'queued', 'new'].map(jobAppearance)).toEqual(['info', 'info', 'info']);
    expect(['pending', 'expired', ''].map(jobAppearance)).toEqual(['default', 'default', 'default']);
  });
});
