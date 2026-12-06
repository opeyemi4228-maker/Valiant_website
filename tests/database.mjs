import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
export const pg = new PGlite();
const source = await readFile(new URL('../scripts/db-setup.mjs', import.meta.url), 'utf8');
const schema = source.slice(source.indexOf('await sql.transaction(['), source.indexOf('console.log("Tables ready.")'));
for (const match of schema.matchAll(/sql`([\s\S]*?)`/g)) await pg.exec(match[1]);
const query = async (strings, ...values) => {
  const sql = strings.reduce((s, part, i) => s + (i ? `$${i}` : '') + part, '');
  return (await pg.query(sql, values.map(v => v === undefined ? null : v))).rows;
};
query.query = async (sql, args = []) => (await pg.query(sql, args)).rows;
export const db = () => query;
export const violatedConstraint = e => e.code === '23505' ? e.constraint ?? '' : null;
