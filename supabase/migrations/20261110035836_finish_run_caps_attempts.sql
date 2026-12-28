-- Entries a run claimed but never submitted or failed went back to pending with no limit, so
-- one the agent kept skipping would start a new run on every Cron tick. They now follow the
-- same 3-attempt rule as agent_fail_input and release_stale_runs.
create or replace function public.agent_finish_run(p_run uuid, p_failed boolean, p_summary text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.inputs
  set status = case when attempts >= 3 then 'failed'::public.input_status else 'pending'::public.input_status end,
      error = case when attempts >= 3 then 'gave up after 3 attempts' else error end,
      claimed_by = null,
      claimed_at = null
  where status = 'processing' and claimed_by = p_run;

  update public.agent_runs
  set status = case when p_failed then 'failed'::public.run_status else 'done'::public.run_status end,
      summary = p_summary,
      finished_at = now()
  where id = p_run and status in ('starting', 'running');

  delete from public.api_tokens where name = 'run:' || p_run;
end $$;
