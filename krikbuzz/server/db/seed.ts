import { loadConfig } from '../config.ts';
import { Pool } from './pg.ts';
import { migrate } from './migrate.ts';
import { ensureMatch } from '../services/game.ts';
import { ensureAdmin } from '../services/auth.ts';

const config = loadConfig();
await migrate(config.DATABASE_URL);
const pool = new Pool(config.DATABASE_URL, 2);
await ensureMatch(pool, 'demo', config.OVERS_PER_INNINGS);
if (config.ADMIN_EMAIL && config.ADMIN_PASSWORD) await ensureAdmin(pool, config.ADMIN_EMAIL, config.ADMIN_PASSWORD);
console.log(`seeded demo match${config.ADMIN_EMAIL && config.ADMIN_PASSWORD ? ' and admin' : ''}`);
pool.close();
