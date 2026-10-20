import { pool } from "@workspace/db";
import type { AccessContext } from "@workspace/api-zod";

export function capabilities(role: string | null, active: boolean, lineCount: number, correction: boolean) {
  const scoped = active && lineCount > 0;
  const admin = active && role === "admin";
  return {
    canManageAccess: admin,
    canRecord: admin || (scoped && (role === "production" || role === "supervisor")),
    canApprove: admin || (scoped && role === "supervisor"),
    canCorrectApproved: admin || (scoped && correction),
  };
}

export async function loadAccess(subject: string, queryable: Pick<typeof pool, "query"> = pool): Promise<AccessContext> {
  const { rows } = await queryable.query(
    `SELECT user_id, role, is_active, can_correct_approved, access_version
     FROM app_users WHERE auth_subject=$1`, [subject]);
  const user = rows[0];
  const lines = user?.is_active && user.role === "admin" ? (await queryable.query(
    `SELECT line_id AS id, COALESCE(line_name,'Line ' || line_id) AS name
     FROM production_lines ORDER BY line_id`)).rows : user?.is_active ? (await queryable.query(
    `SELECT p.line_id AS id, COALESCE(p.line_name,'Line ' || p.line_id) AS name
     FROM production_lines p JOIN user_line_assignments a ON p.line_id=a.line_id
     WHERE a.user_id=$1 ORDER BY p.line_id`, [user.user_id])).rows : [];
  return {
    subject, role: user?.role ?? null, active: user?.is_active ?? false,
    lines, version: user?.access_version ?? 0,
    ...capabilities(user?.role ?? null, user?.is_active ?? false, lines.length, user?.can_correct_approved ?? false),
  };
}

export class AccessDenied extends Error {}
export function removesLastAdministrator(currentRole: string | null, currentActive: boolean,
  nextRole: string, nextActive: boolean, activeAdminCount: number) {
  return currentRole === "admin" && currentActive && (nextRole !== "admin" || !nextActive) && activeAdminCount <= 1;
}
/** Future production mutations must call this inside their DB transaction,
 * loading current access and checking the persisted record's line (not a client claim). */
export function requireProductionLine(access: AccessContext, lineId: number, action: "view" | "record" | "approve" | "correct" = "view") {
  const line = access.active && access.lines.find(line => line.id === lineId);
  const permitted = action === "view" || (action === "record" && access.canRecord)
    || (action === "approve" && access.canApprove) || (action === "correct" && access.canCorrectApproved);
  if (!line || !permitted) throw new AccessDenied("Not authorized for this production line or action.");
  return line;
}
