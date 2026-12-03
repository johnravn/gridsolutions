-- When a transport/equipment/crew time period is deleted, offer lines should
-- keep their commercial data but lose the period link (nullable FK).
-- Previously ON DELETE RESTRICT blocked Transport-tab vehicle booking deletes
-- that remove an unused transport period while offer_transport_items still
-- referenced it (#279). SET NULL matches ManageTimePeriodsDialog, which nulls
-- these refs before deleting a period.

ALTER TABLE public.offer_equipment_items
  DROP CONSTRAINT IF EXISTS offer_equipment_items_time_period_id_fkey;

ALTER TABLE public.offer_equipment_items
  ADD CONSTRAINT offer_equipment_items_time_period_id_fkey
  FOREIGN KEY (time_period_id)
  REFERENCES public.time_periods(id)
  ON DELETE SET NULL;

ALTER TABLE public.offer_crew_items
  DROP CONSTRAINT IF EXISTS offer_crew_items_time_period_id_fkey;

ALTER TABLE public.offer_crew_items
  ADD CONSTRAINT offer_crew_items_time_period_id_fkey
  FOREIGN KEY (time_period_id)
  REFERENCES public.time_periods(id)
  ON DELETE SET NULL;

ALTER TABLE public.offer_transport_items
  DROP CONSTRAINT IF EXISTS offer_transport_items_time_period_id_fkey;

ALTER TABLE public.offer_transport_items
  ADD CONSTRAINT offer_transport_items_time_period_id_fkey
  FOREIGN KEY (time_period_id)
  REFERENCES public.time_periods(id)
  ON DELETE SET NULL;

COMMENT ON COLUMN public.offer_equipment_items.time_period_id IS
  'Job equipment time period this offer line is booked against. Cleared (SET NULL) if the period is deleted.';
COMMENT ON COLUMN public.offer_crew_items.time_period_id IS
  'Job crew time period (role) this offer line is tied to. Cleared (SET NULL) if the period is deleted.';
COMMENT ON COLUMN public.offer_transport_items.time_period_id IS
  'Job transport time period this offer line is tied to. Cleared (SET NULL) if the period is deleted.';
