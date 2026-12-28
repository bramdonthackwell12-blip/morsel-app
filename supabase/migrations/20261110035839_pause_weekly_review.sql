-- The weekly-review skill isn't built yet, so this job started a cloud run every Sunday
-- evening that had nothing to do. Phase 6 schedules it again once the skill exists:
--   select cron.schedule('morsel-weekly-review', '0 3 * * 1', $$select public.call_dispatch('weekly-review')$$);
select cron.unschedule('morsel-weekly-review');
