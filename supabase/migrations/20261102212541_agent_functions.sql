-- Hands stuck work back and clears expired tokens. Safe to call at any time.
create function public.release_stale_runs() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.agent_runs
  set status = 'stale', finished_at = now(), error = coalesce(error, 'no finish after 30 minutes')
  where status in ('starting', 'running') and started_at < now() - interval '30 minutes';

  update public.inputs
  set status = case when attempts >= 3 then 'failed'::public.input_status else 'pending'::public.input_status end,
      error = case when attempts >= 3 then 'gave up after 3 attempts' else error end,
      claimed_by = null,
      claimed_at = null
  where status = 'processing' and claimed_at < now() - interval '30 minutes';

  delete from public.api_tokens where expires_at < now();
end $$;

-- The guards from PLAN.md section 6. /fire has no duplicate protection, so this locks first.
create function public.begin_run(p_mode text, p_fired_by text, p_token_sha256 text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_run uuid;
  v_failures integer;
  v_last_failure timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('morsel-begin-run'));
  perform public.release_stale_runs();

  if exists (select 1 from public.agent_runs where status in ('starting', 'running')) then
    return jsonb_build_object('started', false, 'reason', 'a run is already active');
  end if;

  if p_mode = 'process-inbox' and not exists (select 1 from public.inputs where status = 'pending') then
    return jsonb_build_object('started', false, 'reason', 'nothing is waiting');
  end if;

  if (select count(*) from public.agent_runs where started_at > now() - interval '24 hours') >= 24 then
    return jsonb_build_object('started', false, 'reason', 'daily cap of 24 runs reached');
  end if;

  select count(*), max(r.started_at) into v_failures, v_last_failure
  from public.agent_runs r
  where r.status in ('failed', 'stale')
    and r.started_at > coalesce(
      (select max(s.started_at) from public.agent_runs s where s.status = 'done'),
      '-infinity'::timestamptz
    );

  if p_fired_by = 'cron' and v_failures > 0
    and v_last_failure > now() - make_interval(mins => least(15 * 2 ^ (v_failures - 1), 240)::integer) then
    return jsonb_build_object('started', false, 'reason', 'backing off after a failed run');
  end if;

  insert into public.agent_runs (mode, fired_by) values (p_mode, p_fired_by) returning id into v_run;
  insert into public.api_tokens (name, token_sha256, expires_at)
  values ('run:' || v_run, p_token_sha256, now() + interval '45 minutes');

  return jsonb_build_object('started', true, 'run_id', v_run);
end $$;

create function public.record_fire(p_run uuid, p_session_url text, p_error text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_error is null then
    update public.agent_runs set session_url = p_session_url where id = p_run;
  else
    update public.agent_runs
    set status = 'failed', finished_at = now(), error = p_error
    where id = p_run;
    delete from public.api_tokens where name = 'run:' || p_run;
  end if;
end $$;

-- Atomic, so two runs can never claim the same entry.
create function public.agent_claim_inputs(p_run uuid, p_limit integer default 20)
returns setof public.inputs
language plpgsql security definer set search_path = ''
as $$
declare
  v_claimed integer;
begin
  update public.agent_runs set status = 'running' where id = p_run and status in ('starting', 'running');
  if not found then
    raise exception 'run % is not active', p_run;
  end if;

  return query
  update public.inputs i
  set status = 'processing', claimed_by = p_run, claimed_at = now(), attempts = i.attempts + 1
  where i.id in (
    select p.id from public.inputs p
    where p.status = 'pending'
    order by p.logged_at
    limit p_limit
    for update skip locked
  )
  returning i.*;

  get diagnostics v_claimed = row_count;
  update public.agent_runs set inputs_claimed = inputs_claimed + v_claimed where id = p_run;
end $$;

-- Saves one input's results in a single transaction. Amounts arrive already calculated by agent-api.
create function public.agent_apply_result(
  p_run uuid,
  p_input uuid,
  p_status public.input_status,
  p_foods jsonb,
  p_exercise jsonb,
  p_biometrics jsonb,
  p_notes jsonb,
  p_void_entries uuid[] default '{}'
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_input public.inputs%rowtype;
begin
  if p_status not in ('done', 'review') then
    raise exception 'result status must be done or review, got %', p_status;
  end if;

  select * into v_input from public.inputs where id = p_input for update;
  if not found or v_input.status <> 'processing' or v_input.claimed_by is distinct from p_run then
    raise exception 'input % is not claimed by run %', p_input, p_run;
  end if;

  -- Reprocessing replaces earlier results, but your manual edits stay.
  update public.food_entries set voided_at = now()
  where input_id = p_input and voided_at is null and not manually_edited;
  update public.exercise_entries set voided_at = now() where input_id = p_input and voided_at is null;
  update public.biometrics set voided_at = now() where input_id = p_input and voided_at is null;
  update public.notes set voided_at = now() where input_id = p_input and voided_at is null;

  update public.food_entries set voided_at = now()
  where id = any(p_void_entries) and user_id = v_input.user_id and voided_at is null;

  insert into public.food_entries (
    user_id, input_id, run_id, food_id, name, diary_date, eaten_at, meal, quantity_text, grams,
    per_100g, nutrients, kcal, protein_g, carbs_g, fat_g, fiber_g, source, confidence, assumption, reasoning
  )
  select
    v_input.user_id, p_input, p_run, r.food_id, r.name, coalesce(r.diary_date, v_input.local_date),
    r.eaten_at, coalesce(r.meal, 'other'), r.quantity_text, r.grams, r.per_100g, r.nutrients,
    r.kcal, r.protein_g, r.carbs_g, r.fat_g, r.fiber_g, r.source, r.confidence, r.assumption, r.reasoning
  from jsonb_to_recordset(p_foods) as r(
    food_id uuid, name text, diary_date date, eaten_at timestamptz, meal public.meal,
    quantity_text text, grams numeric, per_100g jsonb, nutrients jsonb, kcal numeric,
    protein_g numeric, carbs_g numeric, fat_g numeric, fiber_g numeric,
    source public.food_source, confidence public.confidence, assumption text, reasoning text
  );

  insert into public.exercise_entries (user_id, input_id, run_id, diary_date, name, duration_min, kcal_burned, confidence, assumption)
  select v_input.user_id, p_input, p_run, coalesce(r.diary_date, v_input.local_date), r.name, r.duration_min,
    r.kcal_burned, coalesce(r.confidence, 'medium'), r.assumption
  from jsonb_to_recordset(p_exercise) as r(
    diary_date date, name text, duration_min numeric, kcal_burned numeric,
    confidence public.confidence, assumption text
  );

  insert into public.biometrics (user_id, input_id, run_id, diary_date, metric, value, unit)
  select v_input.user_id, p_input, p_run, coalesce(r.diary_date, v_input.local_date), r.metric, r.value, r.unit
  from jsonb_to_recordset(p_biometrics) as r(diary_date date, metric text, value numeric, unit text);

  insert into public.notes (user_id, input_id, run_id, diary_date, body)
  select v_input.user_id, p_input, p_run, coalesce(r.diary_date, v_input.local_date), r.body
  from jsonb_to_recordset(p_notes) as r(diary_date date, body text);

  update public.inputs set status = p_status, processed_at = now(), error = null where id = p_input;
  update public.agent_runs set inputs_done = inputs_done + 1 where id = p_run;
end $$;

create function public.agent_fail_input(p_run uuid, p_input uuid, p_error text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.inputs
  set status = case when attempts >= 3 then 'failed'::public.input_status else 'pending'::public.input_status end,
      error = p_error,
      claimed_by = null,
      claimed_at = null
  where id = p_input and status = 'processing' and claimed_by = p_run;

  if not found then
    raise exception 'input % is not claimed by run %', p_input, p_run;
  end if;
  update public.agent_runs set inputs_failed = inputs_failed + 1 where id = p_run;
end $$;

create function public.agent_finish_run(p_run uuid, p_failed boolean, p_summary text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.inputs
  set status = 'pending', claimed_by = null, claimed_at = null
  where status = 'processing' and claimed_by = p_run;

  update public.agent_runs
  set status = case when p_failed then 'failed'::public.run_status else 'done'::public.run_status end,
      summary = p_summary,
      finished_at = now()
  where id = p_run and status in ('starting', 'running');

  delete from public.api_tokens where name = 'run:' || p_run;
end $$;

-- Runs from Cron every 5 minutes. Pure SQL, so an idle tick costs no Claude usage.
create function public.dispatch_tick() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_oldest timestamptz;
  v_newest timestamptz;
begin
  perform public.release_stale_runs();

  select min(logged_at), max(logged_at) into v_oldest, v_newest
  from public.inputs where status = 'pending';

  if v_oldest is null then
    return;
  end if;
  if v_newest > now() - interval '5 minutes' and v_oldest > now() - interval '15 minutes' then
    return;
  end if;
  if exists (select 1 from public.agent_runs where status in ('starting', 'running')) then
    return;
  end if;

  perform public.call_dispatch('process-inbox');
end $$;

create function public.call_dispatch(p_mode text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'dispatch_secret')
    ),
    body := jsonb_build_object('mode', p_mode),
    timeout_milliseconds := 15000
  );
end $$;

-- None of these are reachable from the app. Only Edge Functions and Cron can call them.
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.touch_updated_at()',
    'public.release_stale_runs()',
    'public.begin_run(text, text, text)',
    'public.record_fire(uuid, text, text)',
    'public.agent_claim_inputs(uuid, integer)',
    'public.agent_apply_result(uuid, uuid, public.input_status, jsonb, jsonb, jsonb, jsonb, uuid[])',
    'public.agent_fail_input(uuid, uuid, text)',
    'public.agent_finish_run(uuid, boolean, text)',
    'public.dispatch_tick()',
    'public.call_dispatch(text)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;

select cron.schedule('morsel-dispatch', '*/5 * * * *', 'select public.dispatch_tick()');
select cron.schedule('morsel-weekly-review', '0 3 * * 1', $$select public.call_dispatch('weekly-review')$$);
