// Development post-merge setup only, approved with the incident-storage migration.
import pg from "pg";
import { readFile } from "node:fs/promises";

if (process.env.NODE_ENV === "production") {
  throw new Error("Quality incident setup is development-only; never run it during deployment.");
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await pool.query(await readFile(new URL("./quality-incidents.sql", import.meta.url), "utf8"));
  console.info("Additive quality incident storage ready; historical records unchanged.");
} finally { await pool.end(); }
