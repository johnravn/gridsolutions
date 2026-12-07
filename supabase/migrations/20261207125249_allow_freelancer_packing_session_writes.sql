-- Allow freelancers to confirm packing (INSERT). Reset (DELETE) and UPDATE stay staff-only.

DROP POLICY IF EXISTS "Users can create packing sessions for their company jobs"
  ON public.job_packing_sessions;
CREATE POLICY "Users can create packing sessions for their company jobs"
  ON public.job_packing_sessions
  AS PERMISSIVE
  FOR INSERT
  TO public
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.jobs j
      JOIN public.company_users cu ON cu.company_id = j.company_id
      WHERE j.id = job_packing_sessions.job_id
        AND cu.user_id = (select auth.uid())
        AND cu.role = ANY (
          ARRAY[
            'owner'::company_role,
            'super_user'::company_role,
            'employee'::company_role,
            'freelancer'::company_role
          ]
        )
    )
  );
