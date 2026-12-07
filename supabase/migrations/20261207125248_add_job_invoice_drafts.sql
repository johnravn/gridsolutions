-- At most one Conta invoice create draft per job (preview form snapshot).

CREATE TABLE IF NOT EXISTS public.job_invoice_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  updated_by_user_id uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  draft_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id)
);

CREATE INDEX IF NOT EXISTS idx_job_invoice_drafts_company_id
  ON public.job_invoice_drafts(company_id);

ALTER TABLE public.job_invoice_drafts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view invoice drafts for their company jobs"
  ON public.job_invoice_drafts;
CREATE POLICY "Users can view invoice drafts for their company jobs"
  ON public.job_invoice_drafts
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.jobs j
      JOIN public.company_users cu ON cu.company_id = j.company_id
      WHERE j.id = job_invoice_drafts.job_id
        AND cu.user_id = (select auth.uid())
    )
    OR EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.user_id = (select auth.uid())
        AND profiles.superuser = true
    )
  );

DROP POLICY IF EXISTS "Users can create invoice drafts for their company jobs"
  ON public.job_invoice_drafts;
CREATE POLICY "Users can create invoice drafts for their company jobs"
  ON public.job_invoice_drafts
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.jobs j
      JOIN public.company_users cu ON cu.company_id = j.company_id
      WHERE j.id = job_invoice_drafts.job_id
        AND cu.user_id = (select auth.uid())
        AND cu.role = ANY (
          ARRAY[
            'owner'::company_role,
            'super_user'::company_role,
            'employee'::company_role
          ]
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.user_id = (select auth.uid())
        AND profiles.superuser = true
    )
  );

DROP POLICY IF EXISTS "Users can update invoice drafts for their company jobs"
  ON public.job_invoice_drafts;
CREATE POLICY "Users can update invoice drafts for their company jobs"
  ON public.job_invoice_drafts
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1
      FROM public.jobs j
      JOIN public.company_users cu ON cu.company_id = j.company_id
      WHERE j.id = job_invoice_drafts.job_id
        AND cu.user_id = (select auth.uid())
        AND cu.role = ANY (
          ARRAY[
            'owner'::company_role,
            'super_user'::company_role,
            'employee'::company_role
          ]
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.user_id = (select auth.uid())
        AND profiles.superuser = true
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.jobs j
      JOIN public.company_users cu ON cu.company_id = j.company_id
      WHERE j.id = job_invoice_drafts.job_id
        AND cu.user_id = (select auth.uid())
        AND cu.role = ANY (
          ARRAY[
            'owner'::company_role,
            'super_user'::company_role,
            'employee'::company_role
          ]
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.user_id = (select auth.uid())
        AND profiles.superuser = true
    )
  );

DROP POLICY IF EXISTS "Users can delete invoice drafts for their company jobs"
  ON public.job_invoice_drafts;
CREATE POLICY "Users can delete invoice drafts for their company jobs"
  ON public.job_invoice_drafts
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1
      FROM public.jobs j
      JOIN public.company_users cu ON cu.company_id = j.company_id
      WHERE j.id = job_invoice_drafts.job_id
        AND cu.user_id = (select auth.uid())
        AND cu.role = ANY (
          ARRAY[
            'owner'::company_role,
            'super_user'::company_role,
            'employee'::company_role
          ]
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.user_id = (select auth.uid())
        AND profiles.superuser = true
    )
  );

DROP TRIGGER IF EXISTS job_invoice_drafts_updated_at ON public.job_invoice_drafts;
CREATE TRIGGER job_invoice_drafts_updated_at
  BEFORE UPDATE ON public.job_invoice_drafts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.job_invoice_drafts IS
  'At most one Conta invoice create draft per job (preview form snapshot).';
COMMENT ON COLUMN public.job_invoice_drafts.draft_data IS
  'JSON snapshot of InvoiceTab preview fields (message, refs, lines, VAT, etc.).';
