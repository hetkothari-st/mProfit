/**
 * Bounds the Prisma connection pool.
 *
 * Prisma's default pool is `num_cpus * 2 + 1`. Inside a container `num_cpus` is the HOST's core
 * count, so the default can be 30-60+ connections per process. Postgres on Railway allows ~100 in
 * total, and the API and the worker service each open their own pool, so the defaults can exhaust
 * the server under launch load ("too many clients") instead of just queueing briefly.
 *
 * Every user-scoped query also runs in its own short transaction (RLS), so each request holds a
 * connection only for milliseconds; a small pool serves many concurrent users.
 *
 * Precedence: connection_limit / pool_timeout already in DATABASE_URL > env overrides > defaults.
 */
export interface PoolOptions {
  role: 'all' | 'web' | 'worker';
  poolSize: number | undefined;
  poolTimeoutS: number;
}

/** Workers run few, long jobs; HTTP processes need headroom for concurrent requests. */
export function defaultPoolSize(role: PoolOptions['role']): number {
  return role === 'worker' ? 10 : 20;
}

export function withPoolParams(databaseUrl: string, opts: PoolOptions): string {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    // Not a parseable URL (should not happen: env validates it). Leave it for Prisma to report.
    return databaseUrl;
  }
  if (!url.searchParams.has('connection_limit')) {
    url.searchParams.set('connection_limit', String(opts.poolSize ?? defaultPoolSize(opts.role)));
  }
  if (!url.searchParams.has('pool_timeout')) {
    url.searchParams.set('pool_timeout', String(opts.poolTimeoutS));
  }
  return url.toString();
}
