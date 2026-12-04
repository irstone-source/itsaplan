import { HttpError } from './lib';

// One fixed window per (bucket, key), started by its first hit. Kept in this process, so
// with several api replicas each one counts on its own, as key-rate-limit.ts does.
const windows = new Map<string, { start: number; count: number }>();

export function hitPublicLimit(bucket: string, key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const id = `${bucket}\u0000${key}`;
  let window = windows.get(id);
  if (!window || now - window.start >= windowMs) {
    if (windows.size > 10_000) {
      for (const [k, w] of windows) if (now - w.start >= windowMs) windows.delete(k);
    }
    window = { start: now, count: 0 };
    windows.set(id, window);
  }
  if (window.count >= limit) {
    const seconds = Math.max(1, Math.ceil((window.start + windowMs - now) / 1000));
    throw new HttpError(429, `Too many requests. Try again in ${seconds} s.`, 'RATE_LIMITED', {
      'retry-after': String(seconds),
    });
  }
  window.count += 1;
}

export function clientAddress(
  request: Request,
  server: { requestIP(r: Request): { address: string } | null } | null,
): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;
  return server?.requestIP(request)?.address ?? 'unknown';
}
