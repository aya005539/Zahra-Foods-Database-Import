BEGIN;
CREATE TABLE IF NOT EXISTS public.admin_email_invitations (
  invitation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  created_by uuid NOT NULL REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_subject text,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  revoke_reason text,
  CHECK (expires_at > created_at),
  CHECK ((accepted_at IS NULL) = (accepted_subject IS NULL)),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
  CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_invitation_pending_email
  ON public.admin_email_invitations(email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS admin_invitation_created
  ON public.admin_email_invitations(created_at DESC,invitation_id DESC);
COMMIT;
