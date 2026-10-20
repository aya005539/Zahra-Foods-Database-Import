import pg from "pg";
import { readFile } from "node:fs/promises";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await pool.query(await readFile(new URL("./production-access.sql", import.meta.url), "utf8"));
  console.info("Additive identity/access schema ready; no factory records changed.");
} finally { await pool.end(); }
