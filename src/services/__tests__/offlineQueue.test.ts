import { describe, expect, it } from 'vitest';
import { KeyValueStore, OfflineReceiptQueue } from '../offlineQueue';

function createMemoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => {
      data.set(k, v);
    },
  };
}

describe('OfflineReceiptQueue', () => {
  it('enqueues offline receipts, processes successes, and retains failed jobs with retry metadata', async () => {
    const queue = new OfflineReceiptQueue(createMemoryStore());

    const job1 = await queue.enqueue({
      householdId: null,
      workspaceCurrency: 'PHP',
      imageUris: ['file:///receipt-1.jpg'],
    });
    const job2 = await queue.enqueue({
      householdId: 'hh-1',
      workspaceCurrency: 'USD',
      imageUris: ['file:///receipt-2a.jpg', 'file:///receipt-2b.jpg'],
    });

    expect((await queue.list()).map((j) => j.id)).toEqual([job1.id, job2.id]);

    const outcome = await queue.processAll(async (job) => {
      if (job.id === job2.id) {
        throw new Error('Temporary network timeout');
      }
      return { scanned: job.id };
    });

    expect(outcome.succeeded).toHaveLength(1);
    expect(outcome.succeeded[0].result).toEqual({ scanned: job1.id });
    expect(outcome.failed).toHaveLength(1);
    expect(outcome.failed[0].attempts).toBe(1);
    expect(outcome.failed[0].lastError).toBe('Temporary network timeout');

    const remaining = await queue.list();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(job2.id);
  });
});
