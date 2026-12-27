export interface SqlQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

export interface DbClient {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<SqlQueryResult<T>>;
  release(): void;
}

export interface DbPool {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<SqlQueryResult<T>>;
  connect(): Promise<DbClient>;
  end(): Promise<void>;
}

let cachedPool: DbPool | null = null;

export function isDatabaseConfigured(): boolean {
  const url = (process.env.DATABASE_URL || '').trim();
  return url.startsWith('postgres://') || url.startsWith('postgresql://');
}

/**
 * Lazily loads `pg` only when DATABASE_URL is configured.
 * This keeps the existing Google Sheets / Local Demo Mode working
 * without requiring PostgreSQL or the `pg` package during MVP testing.
 */
export async function getDbPool(): Promise<DbPool> {
  if (!isDatabaseConfigured()) {
    throw new Error('DATABASE_URL is not configured on the server.');
  }
  if (cachedPool) return cachedPool;

  const pgModuleName = 'pg';
  const pg = (await import(/* @vite-ignore */ pgModuleName)) as {
    Pool: new (opts: { connectionString: string; max?: number }) => DbPool;
  };
  cachedPool = new pg.Pool({
    connectionString: process.env.DATABASE_URL as string,
    max: Number(process.env.DB_POOL_MAX) || 10,
  });
  return cachedPool;
}

export async function closeDbPool(): Promise<void> {
  if (cachedPool) {
    await cachedPool.end();
    cachedPool = null;
  }
}
