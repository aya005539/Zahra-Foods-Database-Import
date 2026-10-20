import { z } from "zod/v4";
import { pool } from "@workspace/db";
import { loadAccess } from "./production-access";
import { RegistrationError } from "./batch-registration";

export const registrationLotQuery = z.object({
  query: z.string().trim().max(200).default(""),
  page: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().max(1000000)).optional(),
}).strict();

export async function lookupRegistrationLots(subject: string, query = "", page = 1, db: Pick<typeof pool, "query"> = pool) {
  if (!(await loadAccess(subject, db)).canRecord) throw new RegistrationError(403, { form: "Recording permission required." });
  // Recheck live recording access in the data statement. Lots are a shared catalog,
  // not line-owned stock; first-use lots must not depend on trace visibility.
  const { rows } = await db.query(`SELECT lot_id AS "lotId",ingredient_name AS "ingredientName",
    supplier,received_date::text AS "receivedDate",expiry_date::text AS "expiryDate"
    FROM raw_ingredient_lots WHERE
    EXISTS (SELECT 1 FROM app_users u WHERE u.auth_subject=$1 AND u.is_active
      AND (u.role='admin' OR (u.role IN ('production','supervisor') AND EXISTS (
        SELECT 1 FROM user_line_assignments a WHERE a.user_id=u.user_id))))
    AND (strpos(lower(lot_id),lower($2))>0 OR strpos(lower(ingredient_name),lower($2))>0)
    ORDER BY lot_id LIMIT 21 OFFSET $3`, [subject, query, (page - 1) * 20]);
  return { items: rows.slice(0,20), page, hasMore: rows.length > 20 };
}
