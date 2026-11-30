const SQLJS_MAPPER_PATCHED = Symbol.for('clinicez.sqljs.customResultMapperPatched');

function normalizeSqlJsFieldValue(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    if (typeof Buffer !== 'undefined') {
      return value instanceof Buffer ? value : Buffer.from(value);
    }
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder().decode(value);
    }
  }
  return value;
}

/**
 * Workaround for upstream drizzle-orm/sql-js bug (v0.45.2):
 * 1. `SQLJsSession.prototype.prepareQuery` omits the 5th `customResultMapper` parameter
 *    when instantiating `PreparedQuery`, causing `db.query.<table>.findFirst()` and
 *    `findMany()` on Web to return raw `stmt.getAsObject()` rows with snake_case SQL
 *    column names and unmapped values (booleans as 0/1, timestamps as epoch numbers).
 * 2. `PreparedQuery.prototype.get` evaluates `if (!row || row.length === 0 && fields.length > 0)`,
 *    throwing a `TypeError` when `fields` is `undefined` (relational queries) and 0 rows
 *    match (`stmt.get()` returns `[]`).
 *
 * Patching the `SQLJsSession` prototype idempotently fixes `db.query.*`, `originalDb.query.*`,
 * and `tx.query.*` across all sql.js sessions without modifying `node_modules`.
 */
export function patchSqlJsSession<T>(drizzleDb: T): T {
  const session = (drizzleDb as any)?.session ?? (drizzleDb as any)?._?.session;
  if (!session || typeof session.prepareQuery !== 'function') {
    return drizzleDb;
  }

  const sessionProto = Object.getPrototypeOf(session);
  if (!sessionProto || sessionProto[SQLJS_MAPPER_PATCHED]) {
    return drizzleDb;
  }

  const origPrepareQuery = sessionProto.prepareQuery;
  sessionProto.prepareQuery = function patchedPrepareQuery(
    query: unknown,
    fields: unknown,
    executeMethod: unknown,
    isResponseInArrayMode: unknown,
    customResultMapper?: (rows: unknown[][], mapColumnValue?: (value: unknown) => unknown) => unknown,
  ) {
    const prepared = origPrepareQuery.call(
      this,
      query,
      fields,
      executeMethod,
      isResponseInArrayMode,
      customResultMapper,
    );

    if (customResultMapper && prepared) {
      if (prepared.customResultMapper === undefined) {
        prepared.customResultMapper = customResultMapper;
      }

      if (!fields && typeof prepared.values === 'function') {
        prepared.get = function patchedGet(placeholderValues?: Record<string, unknown>) {
          const rows = this.values(placeholderValues);
          if (!rows || rows.length === 0) {
            return undefined;
          }
          return customResultMapper([rows[0]], normalizeSqlJsFieldValue);
        };
      }
    }

    return prepared;
  };

  sessionProto[SQLJS_MAPPER_PATCHED] = true;
  return drizzleDb;
}
