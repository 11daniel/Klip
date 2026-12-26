import AsyncStorage from '@react-native-async-storage/async-storage';

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export interface QueuedReceiptJob {
  id: string;
  createdAt: string;
  householdId: string | null;
  workspaceCurrency: string;
  imageUris: string[];
  status: 'pending' | 'processing' | 'failed';
  attempts: number;
  lastError: string | null;
}

const STORAGE_KEY = 'klip:offline_receipt_queue_v1';

export class OfflineReceiptQueue {
  constructor(private readonly store: KeyValueStore = AsyncStorage) {}

  async list(): Promise<QueuedReceiptJob[]> {
    const raw = await this.store.getItem(STORAGE_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private async save(jobs: QueuedReceiptJob[]): Promise<void> {
    await this.store.setItem(STORAGE_KEY, JSON.stringify(jobs));
  }

  async enqueue(input: {
    householdId: string | null;
    workspaceCurrency: string;
    imageUris: string[];
  }): Promise<QueuedReceiptJob> {
    const jobs = await this.list();
    const job: QueuedReceiptJob = {
      id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
      householdId: input.householdId,
      workspaceCurrency: input.workspaceCurrency,
      imageUris: input.imageUris,
      status: 'pending',
      attempts: 0,
      lastError: null,
    };
    jobs.push(job);
    await this.save(jobs);
    return job;
  }

  async remove(jobId: string): Promise<void> {
    const jobs = await this.list();
    await this.save(jobs.filter((j) => j.id !== jobId));
  }

  async processAll<T>(
    processor: (job: QueuedReceiptJob) => Promise<T>
  ): Promise<{ succeeded: Array<{ job: QueuedReceiptJob; result: T }>; failed: QueuedReceiptJob[] }> {
    const jobs = await this.list();
    const succeeded: Array<{ job: QueuedReceiptJob; result: T }> = [];
    const remaining: QueuedReceiptJob[] = [];

    for (const job of jobs) {
      try {
        const result = await processor(job);
        succeeded.push({ job, result });
      } catch (err) {
        remaining.push({
          ...job,
          status: 'failed',
          attempts: job.attempts + 1,
          lastError: err instanceof Error ? err.message : 'Upload failed',
        });
      }
    }

    await this.save(remaining);
    return { succeeded, failed: remaining };
  }
}

export const offlineReceiptQueue = new OfflineReceiptQueue();
