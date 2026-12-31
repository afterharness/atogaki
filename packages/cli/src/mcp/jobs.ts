import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

/** Something that takes longer than a tool call may. */
export interface Job<T> {
  id: string;
  state: "queued" | "running" | "done" | "failed" | "stopped";
  /** From 0 to 100. */
  percent: number;
  /** What it is working on, so that no two jobs write the same file. */
  target: string;
  result?: T;
  error?: string;
}

/** What a job gets to work with. */
export interface Work {
  signal: AbortSignal;
  report: (percent: number) => void;
}

const isOver = ({ state }: Job<unknown>) => state === "done" || state === "failed" || state === "stopped";

/** Work that goes on between calls, one job at a time, since a render already keeps the whole computer busy. */
export class Jobs<T> {
  readonly #jobs = new Map<string, { job: Job<T>; control: AbortController; over: Promise<void> }>();
  #last: Promise<void> = Promise.resolve();

  /** A job that is running or waiting, if there is one. */
  get current(): Job<T> | undefined {
    return [...this.#jobs.values()].find(({ job }) => !isOver(job))?.job;
  }

  /** @throws when a job that is not over yet has the same target. */
  start(target: string, work: (tools: Work) => Promise<T>): Job<T> {
    const rival = [...this.#jobs.values()].find(({ job }) => job.target === target && !isOver(job));
    if (rival) throw new Error(`job ${rival.job.id} is already making ${target}`);
    const job: Job<T> = { id: randomUUID().slice(0, 8), state: "queued", percent: 0, target };
    const control = new AbortController();
    const { signal } = control;
    const over = this.#last.then(async () => {
      if (signal.aborted) return;
      job.state = "running";
      try {
        job.result = await work({ signal, report: (percent) => void (job.percent = Math.max(job.percent, Math.floor(percent))) });
        Object.assign(job, { state: "done", percent: 100 });
      } catch (error) {
        if (signal.aborted) job.state = "stopped";
        else Object.assign(job, { state: "failed", error: error instanceof Error ? error.message : String(error) });
      }
    });
    this.#last = over;
    this.#jobs.set(job.id, { job, control, over });
    return job;
  }

  /**
   * Gives a job once it is over, or as it is when the time is up.
   * @throws when there is no such job. Jobs do not outlive this process.
   */
  async wait(id: string, milliseconds: number, signal?: AbortSignal): Promise<Job<T>> {
    const { job, over } = this.#find(id);
    if (!isOver(job)) await untilOr(over, milliseconds, signal);
    return job;
  }

  /** Stops a job that is not over, and waits until it has cleaned up. @throws when there is no such job. */
  async stop(id: string): Promise<Job<T>> {
    const { job, control, over } = this.#find(id);
    if (isOver(job)) return job;
    control.abort(new Error("stopped"));
    if (job.state === "queued") job.state = "stopped";
    else await over;
    return job;
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.#jobs.keys()].map((id) => this.stop(id)));
  }

  #find(id: string) {
    const found = this.#jobs.get(id);
    if (!found) throw new Error(`there is no job ${id}; jobs end when the connection does`);
    return found;
  }
}

/** Waits for something, but not longer than this, nor when nobody waits for the answer any more. */
export async function untilOr(event: Promise<unknown>, milliseconds: number, signal?: AbortSignal): Promise<void> {
  const control = new AbortController();
  const signals = [control.signal, ...(signal ? [signal] : [])];
  const timer = sleep(milliseconds, undefined, { signal: AbortSignal.any(signals) }).catch(() => undefined);
  await Promise.race([event, timer]);
  control.abort();
}
