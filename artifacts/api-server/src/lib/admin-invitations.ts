import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { CreateAdminInvitationBody, CancelAdminInvitationBody, ListAdminInvitationsResponse, CreateAdminInvitationResponse } from "@workspace/api-zod";
import { loadAccess } from "./production-access";

type DB = Pick<typeof pool, "query">;
export class InvitationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const normalizedEmail = (email: string) => email.trim().toLowerCase();
const projection = `invitation_id AS id,email,reason,created_at::text AS "createdAt",
  expires_at::text AS "expiresAt",accepted_at::text AS "acceptedAt",accepted_subject AS "acceptedSubject",
  CASE WHEN accepted_at IS NOT NULL THEN 'accepted' WHEN revoked_at IS NOT NULL THEN 'revoked'
    WHEN expires_at<=now() THEN 'expired' ELSE 'pending' END AS status`;
async function admin(subject: string, db: DB) {
  if (!(await loadAccess(subject,db)).canManageAccess) throw new InvitationError(403,"Administrator required.");
}
async function audit(db: DB, subject: string, action: string, id: string, before: unknown, after: unknown, reason: string) {
  await db.query(`INSERT INTO audit_logs(actor_id,actor_kind,entity_type,entity_key,action,before_values,after_values,reason,request_id)
    SELECT user_id,'user','admin_email_invitation',$2::jsonb,$3,$4::jsonb,$5::jsonb,$6,$7
    FROM app_users WHERE auth_subject=$1`,
  [subject,JSON.stringify({invitationId:id}),action,JSON.stringify(before),JSON.stringify(after),reason,randomUUID()]);
}
export async function listInvitations(subject: string, page = 1, db: DB = pool) {
  await admin(subject,db);
  const {rows} = await db.query(`SELECT ${projection} FROM admin_email_invitations
    ORDER BY created_at DESC,invitation_id DESC LIMIT 21 OFFSET $1`,[(page-1)*20]);
  return ListAdminInvitationsResponse.parse({items:rows.slice(0,20),page,hasMore:rows.length>20});
}
/** Caller owns transaction; share the access-administration lock for create/cancel/accept. */
export async function createInvitation(subject: string, input: unknown, db: DB) {
  const parsed = CreateAdminInvitationBody.strict().safeParse(input);
  if (!parsed.success || !parsed.data.reason.trim()) throw new InvitationError(400,"Enter a valid email and a reason.");
  const email = normalizedEmail(parsed.data.email);
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  await admin(subject,db);
  if ((await db.query(`SELECT 1 FROM users u JOIN app_users a ON a.auth_subject=u.id
    WHERE lower(btrim(u.email))=$1`,[email])).rowCount) {
    throw new InvitationError(409,"This email already has an access record. Use the staff directory to change its access.");
  }
  if ((await db.query(`SELECT 1 FROM admin_email_invitations WHERE email=$1
    AND accepted_at IS NULL AND revoked_at IS NULL`,[email])).rowCount) {
    throw new InvitationError(409,"An invitation already exists for this email. Cancel it before creating another.");
  }
  const row = (await db.query(`INSERT INTO admin_email_invitations(email,created_by,reason)
    SELECT $2,user_id,$3 FROM app_users WHERE auth_subject=$1 RETURNING ${projection}`,
  [subject,email,parsed.data.reason.trim()])).rows[0];
  await audit(db,subject,"create",row.id,null,row,parsed.data.reason.trim());
  return CreateAdminInvitationResponse.parse(row);
}
export async function cancelInvitation(subject: string,id: string,input: unknown,db: DB) {
  const parsed = CancelAdminInvitationBody.strict().safeParse(input);
  if (!parsed.success || !parsed.data.reason.trim()) throw new InvitationError(400,"Enter a cancellation reason.");
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  await admin(subject,db);
  const before = (await db.query(`SELECT ${projection} FROM admin_email_invitations WHERE invitation_id=$1 FOR UPDATE`,[id])).rows[0];
  if (!before) throw new InvitationError(404,"Invitation not found.");
  if (before.status === "accepted" || before.status === "revoked") throw new InvitationError(409,"Invitation is no longer pending. Manage accepted users in the staff directory.");
  const after = (await db.query(`UPDATE admin_email_invitations SET revoked_at=now(),
    revoked_by=(SELECT user_id FROM app_users WHERE auth_subject=$2),revoke_reason=$3
    WHERE invitation_id=$1 RETURNING ${projection}`,[id,subject,parsed.data.reason.trim()])).rows[0];
  await audit(db,subject,"cancel",id,before,after,parsed.data.reason.trim());
  return CreateAdminInvitationResponse.parse(after);
}

/** ONLY call with validated OIDC ID-token claims, never profile/body/session email. */
export async function acceptInvitation(claims: {sub: string;email?: unknown;email_verified?: unknown}, db: DB) {
  if (claims.email_verified !== true || typeof claims.email !== "string") return false;
  const email = normalizedEmail(claims.email);
  if (!CreateAdminInvitationBody.safeParse({email,reason:"Sign-in"}).success) return false;
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  // Explicit prior decisions (including disabled accounts) always win.
  if ((await db.query("SELECT 1 FROM app_users WHERE auth_subject=$1",[claims.sub])).rowCount) return false;
  // Do not infer identity across two sign-in subjects sharing an email.
  if ((await db.query("SELECT 1 FROM users WHERE lower(btrim(email))=$1 AND id<>$2",[email,claims.sub])).rowCount) return false;
  const invitation = (await db.query(`SELECT i.*,a.auth_subject AS inviter FROM admin_email_invitations i
    JOIN app_users a ON a.user_id=i.created_by
    WHERE i.email=$1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
      AND a.role='admin' AND a.is_active FOR UPDATE OF i`,[email])).rows[0];
  if (!invitation) return false;
  const saved = (await db.query(`INSERT INTO app_users(auth_subject,display_name,role,is_active,can_correct_approved)
    SELECT id,COALESCE(NULLIF(concat_ws(' ',first_name,last_name),''),id),'admin',true,false
    FROM users WHERE id=$1 RETURNING *`,[claims.sub])).rows[0];
  if (!saved) throw new InvitationError(409,"Verified sign-in identity is missing.");
  await db.query(`UPDATE admin_email_invitations SET accepted_at=now(),accepted_subject=$2 WHERE invitation_id=$1`,
    [invitation.invitation_id,claims.sub]);
  await audit(db,invitation.inviter,"update",invitation.invitation_id,
    {email,status:"pending"},{email,status:"accepted",subject:claims.sub},invitation.reason);
  await db.query(`INSERT INTO audit_logs(actor_id,actor_kind,entity_type,entity_key,action,before_values,after_values,reason,request_id)
    VALUES($1,'user','production_access',$2::jsonb,'create','null'::jsonb,$3::jsonb,$4,$5)`,
    [invitation.created_by,JSON.stringify({subject:claims.sub,invitationId:invitation.invitation_id}),
      JSON.stringify({...saved,lineIds:[]}),invitation.reason,randomUUID()]);
  return true;
}
