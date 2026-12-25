import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Connection, transaction } from './pg.ts';
import { loadConfig } from '../config.ts';

export async function migrate(url: string): Promise<string[]> {
  const c = await Connection.open(url);
  const applied: string[] = [];
  try {
    // Serialise concurrent boots of several instances.
    await c.query('SELECT pg_advisory_lock(7460001)');
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const dir = new URL('./migrations/', import.meta.url);
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if ((await c.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name])).length) continue;
      await transaction(c, async () => {
        await c.script(readFileSync(new URL(name, dir), 'utf8'));
        await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      });
      applied.push(name);
    }
  } finally { c.close(); }
  return applied;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const applied = await migrate(loadConfig().DATABASE_URL);
  console.log(applied.length ? `applied: ${applied.join(', ')}` : 'database is up to date');
}
