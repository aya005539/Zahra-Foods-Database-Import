import pg from "pg";
import { readFile } from "node:fs/promises";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await pool.query(await readFile(new URL("./batch-registration.sql", import.meta.url), "utf8"));
  await pool.query(await readFile(new URL("./finished-lots.sql", import.meta.url), "utf8"));
  console.info("Additive batch registration schema ready; historical records unchanged.");
} finally { await pool.end(); }
