import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";

export function database(migrations = readdirSync("migrations").sort()) {
  const sql = new DatabaseSync(":memory:");
  for (const file of migrations) sql.exec(readFileSync(`migrations/${file}`, "utf8"));
  const db = {
    prepare(query: string) {
      const stmt = sql.prepare(query);
      let params: SQLInputValue[] = [];
      return {
        bind(...args: SQLInputValue[]) {
          params = args;
          return this;
        },
        async first(column?: string) {
          const row = stmt.get(...params);
          return (column ? row?.[column] : row) ?? null;
        },
        async all() {
          return { results: stmt.all(...params) };
        },
        run() {
          return { meta: stmt.run(...params) };
        },
      };
    },
    async batch(statements: { run(): unknown }[]) {
      sql.exec("BEGIN");
      try {
        const results = statements.map((s) => s.run());
        sql.exec("COMMIT");
        return results;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as D1Database;
  return { db, sql };
}
