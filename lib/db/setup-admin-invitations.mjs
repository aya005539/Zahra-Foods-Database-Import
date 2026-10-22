import pg from 'pg';
import { readFile } from 'node:fs/promises';
if (process.env.NODE_ENV === 'production' || ['1','true'].includes(process.env.REPLIT_DEPLOYMENT ?? '')
  || !process.env.REPLIT_DEV_DOMAIN?.endsWith('.replit.dev')) {
  throw new Error('Admin invitation setup is development-only.');
}
const pool = new pg.Pool({connectionString:process.env.DATABASE_URL});
try {
  await pool.query(await readFile(new URL('./admin-invitations.sql',import.meta.url),'utf8'));
  console.info('Additive admin invitation storage ready; existing access unchanged.');
} finally { await pool.end(); }
