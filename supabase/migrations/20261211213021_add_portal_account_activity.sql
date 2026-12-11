CREATE TABLE firehouse.portal_account_activity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  department_id uuid NOT NULL REFERENCES public.departments(id),
  account_user_id uuid NOT NULL,
  account_email text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sign_in', 'pin_setup', 'pin_reset', 'pin_unlock')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX portal_account_activity_department_id_idx
  ON firehouse.portal_account_activity (department_id, id DESC);

ALTER TABLE firehouse.portal_account_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE firehouse.portal_account_activity FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE firehouse.portal_account_activity_id_seq FROM PUBLIC, anon, authenticated, service_role;
