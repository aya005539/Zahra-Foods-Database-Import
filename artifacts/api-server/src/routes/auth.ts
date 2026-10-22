import { Router, type IRouter } from "express";
import * as oidc from "openid-client";
import { pool } from "@workspace/db";
import { acceptInvitation } from "../lib/admin-invitations";
import { GetCurrentAuthUserResponse } from "@workspace/api-zod";
import { createSession, clearSession, getSessionId, getOidcConfig, SESSION_COOKIE, SESSION_TTL } from "../lib/auth";

const router: IRouter = Router();
const cookie = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };
function returnPath(value: unknown) {
  // Only app routes; no protocol-relative paths, backslashes or control chars.
  return typeof value === "string" && /^\/(?!\/)[a-zA-Z0-9/_-]*$/.test(value) ? value : "/";
}
router.get("/auth/user", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(GetCurrentAuthUserResponse.parse({ user: req.user ?? null }));
});
router.get("/login", async (req, res) => {
  const config = await getOidcConfig();
  const verifier = oidc.randomPKCECodeVerifier();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  for (const [name, value] of Object.entries({
    code_verifier: verifier, state, nonce, return_to: returnPath(req.query.returnTo),
  })) res.cookie(name, value, { ...cookie, maxAge: 600000 });
  res.redirect(oidc.buildAuthorizationUrl(config, {
    redirect_uri: `https://${req.get("host")}/api/callback`,
    scope: "openid email profile offline_access", state, nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256", prompt: "login consent",
  }).href);
});
router.get("/callback", async (req, res) => {
  const { code_verifier, state, nonce, return_to } = req.cookies ?? {};
  for (const name of ["code_verifier", "state", "nonce", "return_to"]) res.clearCookie(name, cookie);
  if (!code_verifier || !state || !nonce) {
    res.status(400).send("Login expired. Return to the application and log in again."); return;
  }
  const config = await getOidcConfig();
  let tokens;
  try {
    tokens = await oidc.authorizationCodeGrant(config,
      new URL(`https://${req.get("host")}/api/callback${req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : ""}`),
      { pkceCodeVerifier: code_verifier, expectedState: state, expectedNonce: nonce, idTokenExpected: true });
  } catch {
    res.status(401).send("Login could not be verified. Return to the application and try again."); return;
  }
  const claims = tokens.claims()!;
  const stringOrNull = (value: unknown) => typeof value === "string" ? value : null;
  const identity = {
    id: claims.sub, email: stringOrNull(claims.email),
    firstName: stringOrNull(claims.first_name), lastName: stringOrNull(claims.last_name),
    profileImageUrl: stringOrNull(claims.profile_image_url ?? claims.picture),
  };
  // A prior explicit admin invitation is the only email-based access path.
  // Identity, invitation consumption and access audit commit atomically.
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(73160421)");
    await db.query(`INSERT INTO users(id,email,first_name,last_name,profile_image_url)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET email=$2,first_name=$3,
      last_name=$4,profile_image_url=$5,updated_at=now()`,
      [identity.id,identity.email,identity.firstName,identity.lastName,identity.profileImageUrl]);
    await acceptInvitation(claims,db);
    await db.query("COMMIT");
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  finally { db.release(); }
  await clearSession(res, getSessionId(req));
  const sid = await createSession({
    user: identity, access_token: tokens.access_token, refresh_token: tokens.refresh_token,
    expires_at: tokens.expiresIn() ? Math.floor(Date.now() / 1000) + tokens.expiresIn()! : claims.exp,
  });
  res.cookie(SESSION_COOKIE, sid, { ...cookie, maxAge: SESSION_TTL });
  res.redirect(returnPath(return_to));
});
router.get("/logout", async (req, res) => {
  await clearSession(res, getSessionId(req));
  const config = await getOidcConfig();
  res.redirect(oidc.buildEndSessionUrl(config, {
    client_id: process.env.REPL_ID!,
    post_logout_redirect_uri: `https://${req.get("host")}${returnPath(req.query.returnTo)}`,
  }).href);
});
export default router;
