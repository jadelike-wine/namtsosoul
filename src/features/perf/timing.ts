/**
 * Per-request segment timing for TTFB work.
 *
 * Middleware creates one collector and puts it on `locals.timing`; loaders
 * mark their serial segments into it. The collector itself is pure (the
 * clock is injectable) so it unit-tests without Workers bindings.
 *
 * Exposure policy: segment names describe internal structure, so the
 * `Server-Timing` header is emitted only in local dev or when the request
 * explicitly asks with `?__timing=1`. Production traffic instead gets a
 * sampled structured log line (see middleware) — enough to see segment
 * distributions without publishing internals on every response.
 */

export interface TimingSegment {
  name: string;
  durMs: number;
}

export interface RequestTiming {
  /** Record a finished segment's duration. Names must be header-safe tokens. */
  mark(name: string, durMs: number): void;
  /** Time an async segment, recording it even when it throws. */
  time<T>(name: string, run: () => Promise<T>): Promise<T>;
  /** Segments in completion order, durations rounded to 0.1ms. */
  segments(): TimingSegment[];
  /** `Server-Timing` header value, e.g. `shell;dur=12.3, graph;dur=45`. */
  header(): string;
}

const round1 = (ms: number): number => Math.round(ms * 10) / 10;

export function createRequestTiming(
  now: () => number = () => performance.now(),
): RequestTiming {
  const recorded: TimingSegment[] = [];
  const timing: RequestTiming = {
    mark(name, durMs) {
      if (!Number.isFinite(durMs) || durMs < 0) return;
      recorded.push({ name, durMs: round1(durMs) });
    },
    async time(name, run) {
      const start = now();
      try {
        return await run();
      } finally {
        timing.mark(name, now() - start);
      }
    },
    segments() {
      return [...recorded];
    },
    header() {
      return recorded.map((s) => `${s.name};dur=${s.durMs}`).join(', ');
    },
  };
  return timing;
}

/** Whether this request may see the Server-Timing header. */
export function timingExposed(url: URL, isDev: boolean): boolean {
  return isDev || url.searchParams.get('__timing') === '1';
}

/**
 * Deterministic-ish sampling for the structured timing log: ~1 in 20
 * requests. `random` is injectable for tests.
 */
export function timingSampled(random: () => number = Math.random): boolean {
  return random() < 0.05;
}

/** Time `run` when a collector is present; otherwise just run it. */
export async function timed<T>(
  timing: RequestTiming | undefined,
  name: string,
  run: () => Promise<T>,
): Promise<T> {
  return timing ? timing.time(name, run) : run();
}
