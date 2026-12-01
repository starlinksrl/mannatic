import { Pool, QueryResult, QueryResultRow } from 'pg';

declare global {
  // eslint-disable-next-line no-var
  var __mannaticPgPool: Pool | undefined;
}

function getPool(): Pool {
  if (global.__mannaticPgPool) {
    return global.__mannaticPgPool;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured.');
  }

  const pool = new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });

  pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err);
  });

  if (process.env.NODE_ENV !== 'production') {
    global.__mannaticPgPool = pool;
  } else {
    global.__mannaticPgPool = pool;
  }

  return pool;
}

export async function dbQuery<T extends QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<QueryResult<T>> {
  const pool = getPool();
  return pool.query<T>(text, params);
}

export async function dbQueryOne<T extends QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<T | null> {
  const res = await dbQuery<T>(text, params);
  return res.rows[0] ?? null;
}

export async function dbQueryAll<T extends QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<T[]> {
  const res = await dbQuery<T>(text, params);
  return res.rows;
}

/**
 * Helper generico per INSERT sicuro con colonne dinamiche da oggetto snake_case.
 * Converte automaticamente oggetti/array destinati a colonne JSONB.
 */
export async function dbInsert<T extends QueryResultRow = any>(
  table: string,
  data: Record<string, any>,
  jsonbCols: string[] = []
): Promise<T> {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  const cols = keys.map((k) => `"${k}"`).join(', ');
  const placeholders = keys.map((_, idx) => `$${idx + 1}`).join(', ');
  const values = keys.map((k) => {
    const val = data[k];
    if (val === null) return null;
    if (jsonbCols.includes(k) || (typeof val === 'object' && !(val instanceof Date))) {
      return JSON.stringify(val);
    }
    return val;
  });

  const sql = `INSERT INTO "${table}" (${cols}) VALUES (${placeholders}) RETURNING *`;
  const res = await dbQuery<T>(sql, values);
  return res.rows[0];
}

/**
 * Helper generico per UPDATE sicuro su una riga per id.
 */
export async function dbUpdateById<T extends QueryResultRow = any>(
  table: string,
  id: string,
  data: Record<string, any>,
  jsonbCols: string[] = []
): Promise<T | null> {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined && k !== 'id');
  if (keys.length === 0) {
    return dbQueryOne<T>(`SELECT * FROM "${table}" WHERE id = $1`, [id]);
  }
  const setClause = keys.map((k, idx) => `"${k}" = $${idx + 1}`).join(', ');
  const values = keys.map((k) => {
    const val = data[k];
    if (val === null) return null;
    if (jsonbCols.includes(k) || (typeof val === 'object' && !(val instanceof Date))) {
      return JSON.stringify(val);
    }
    return val;
  });
  values.push(id);

  const sql = `UPDATE "${table}" SET ${setClause} WHERE id = $${values.length} RETURNING *`;
  const res = await dbQuery<T>(sql, values);
  return res.rows[0] ?? null;
}
