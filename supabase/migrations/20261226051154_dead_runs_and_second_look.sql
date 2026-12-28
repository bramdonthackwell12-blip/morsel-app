-- Two changes to how logs get read.
--
-- 1. A run that never starts is noticed in 5 minutes, not 30, and tried again every 15 minutes
--    instead of waiting up to 4 hours. Nearly every run that dies never started.
-- 2. "Check this" is gone. A food Morsel had to guess gets one more look by itself, in a later
--    run, and then stays as it is.

-- When the run last called agent-api. Null means Claude never started work on it.
alter table public.agent_runs add column last_seen_at timestamptz;
update public.agent_runs set last_seen_at = coalesce(finished_at, started_at)
where status = 'done' or inputs_claimed > 0;

-- When a log reached the database. logged_at is when it was said, which is earlier for one
-- saved on the phone with no signal.
alter table public.inputs add column received_at timestamptz not null default now();
update public.inputs set received_at = logged_at;

-- A healthy run claims its work within seconds and is done in about 40, so 5 minutes with no
-- start, or 10 of silence once started, means it's dead.
create or replace function public.release_stale_runs() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.agent_runs
  set status = 'stale', finished_at = now(),
    error = coalesce(error, case when last_seen_at is null then 'Claude didn''t start' else 'Claude stopped part way' end)
  where status in ('starting', 'running')
    and coalesce(last_seen_at, started_at)
      < now() - case when last_seen_at is null then interval '5 minutes' else interval '10 minutes' end;

  -- Anything still held by a run that's over goes back at once.
  update public.inputs i
  set status = case when attempts >= 3 then 'failed'::public.input_status else 'pending'::public.input_status end,
      error = case when attempts >= 3 then 'gave up after 3 attempts' else error end,
      claimed_by = null,
      claimed_at = null
  where i.status = 'processing' and not exists (
    select 1 from public.agent_runs r where r.id = i.claimed_by and r.status in ('starting', 'running')
  );

  -- A run that never started keeps its token until it expires. Two runs have started 10 and 22
  -- minutes late, and the work is still theirs to do if nobody else took it.
  delete from public.api_tokens t
  using public.agent_runs r
  where t.name = 'run:' || r.id and r.status = 'stale' and r.last_seen_at is not null;

  delete from public.api_tokens where expires_at < now();
end $$;

-- The guards. New: a run that never started doesn't use up the day's 24, and is retried every
-- 15 minutes. One that started and then failed still waits longer each time, as the log itself
-- may be the trouble.
create or replace function public.begin_run(p_mode text, p_fired_by text, p_token_sha256 text)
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

  if (
    select count(*) from public.agent_runs
    where started_at > now() - interval '24 hours' and last_seen_at is not null
  ) >= 24 then
    return jsonb_build_object('started', false, 'reason', 'daily cap of 24 runs reached');
  end if;

  select count(*) filter (where r.last_seen_at is not null), max(r.started_at) into v_failures, v_last_failure
  from public.agent_runs r
  where r.status in ('failed', 'stale')
    and r.started_at > coalesce(
      (select max(s.started_at) from public.agent_runs s where s.status = 'done'),
      '-infinity'::timestamptz
    );

  -- A minute less than the wait, because Cron ticks land seconds before it's up.
  if p_fired_by = 'cron' and v_last_failure
    > now() - make_interval(mins => least(15 * 2 ^ greatest(v_failures - 1, 0), 240)::integer - 1) then
    return jsonb_build_object('started', false, 'reason', 'backing off after a failed run');
  end if;

  insert into public.agent_runs (mode, fired_by) values (p_mode, p_fired_by) returning id into v_run;
  insert into public.api_tokens (name, token_sha256, expires_at)
  values ('run:' || v_run, p_token_sha256, now() + interval '45 minutes');

  return jsonb_build_object('started', true, 'run_id', v_run);
end $$;

-- Atomic, so two runs can never claim the same entry. A run that started late picks up here.
create or replace function public.agent_claim_inputs(p_run uuid, p_limit integer default 20)
returns setof public.inputs
language plpgsql security definer set search_path = ''
as $$
declare
  v_claimed integer;
begin
  update public.agent_runs set status = 'running', last_seen_at = now(), finished_at = null, error = null
  where id = p_run and (status in ('starting', 'running') or (status = 'stale' and last_seen_at is null));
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

-- When a guess had its second look. Set once, so nothing is ever looked at a third time and
-- numbers can't drift.
alter table public.food_entries add column rechecked_at timestamptz;

-- The guesses that still need a second look, newest first. The same food logged several times
-- counts as one guess, and a copy of one already looked at doesn't come back.
create function public.agent_rechecks(p_user uuid, p_limit integer default 3) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'entry_id', g.id, 'name', g.name, 'grams', g.grams, 'quantity_text', g.quantity_text, 'kcal', g.kcal,
    'source', g.source, 'assumption', g.assumption, 'they_said', g.raw_text, 'diary_date', g.diary_date
  )) order by g.created_at desc), '[]'::jsonb)
  from (
    select * from (
      select distinct on (lower(btrim(e.name)), e.per_100g)
        e.id, e.name, e.grams, e.quantity_text, e.kcal, e.source, e.assumption, left(i.raw_text, 500) as raw_text,
        e.diary_date, e.created_at
      from public.food_entries e
      left join public.inputs i on i.id = e.input_id
      where e.user_id = p_user and e.voided_at is null and e.confidence = 'low' and e.rechecked_at is null
        and not e.manually_edited and e.source not in ('import', 'custom')
        and e.grams > 0 and e.per_100g is not null and e.per_100g <> '{}'::jsonb
        and not exists (
          select 1 from public.food_entries p
          where p.user_id = e.user_id and p.rechecked_at is not null
            and lower(btrim(p.name)) = lower(btrim(e.name)) and p.per_100g = e.per_100g
        )
      order by lower(btrim(e.name)), e.per_100g, e.created_at desc
    ) guesses
    order by created_at desc
    limit p_limit
  ) g
$$;

-- Ends a second look. With p_food the guess is replaced everywhere it was used, including in
-- saved meals, and every old value goes to corrections. Without it the guess stands. Amounts set
-- by hand are never touched. Returns how many diary entries changed.
create function public.agent_settle_entry(p_run uuid, p_entry uuid, p_food jsonb default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_guess public.food_entries;
  v_entry public.food_entries;
  v_grams numeric := (p_food ->> 'grams')::numeric;
  v_per_100g jsonb := p_food -> 'per_100g';
  v_changed integer := 0;
begin
  select * into v_guess from public.food_entries where id = p_entry for update;
  if not found or v_guess.voided_at is not null then
    raise exception 'entry % not found', p_entry;
  end if;
  if not exists (
    select 1 from public.inputs i where i.claimed_by = p_run and i.user_id = v_guess.user_id
  ) then
    raise exception 'entry % is not theirs', p_entry;
  end if;
  if v_guess.confidence <> 'low' or v_guess.manually_edited or v_guess.rechecked_at is not null then
    raise exception 'entry % doesn''t need a second look', p_entry;
  end if;

  if p_food is null then
    update public.food_entries set rechecked_at = now() where id = p_entry;
    return 0;
  end if;
  if v_per_100g is null or jsonb_typeof(v_per_100g) <> 'object' or v_per_100g = '{}'::jsonb or not (v_grams > 0) then
    raise exception 'a new food needs per_100g and grams';
  end if;

  for v_entry in
    select * from public.food_entries e
    where e.user_id = v_guess.user_id and e.voided_at is null and e.confidence = 'low' and not e.manually_edited
      and lower(btrim(e.name)) = lower(btrim(v_guess.name)) and e.per_100g = v_guess.per_100g
    for update
  loop
    insert into public.corrections (user_id, entry_id, field, old_value, new_value)
    values (
      v_entry.user_id, v_entry.id, 'recheck',
      jsonb_build_object(
        'name', v_entry.name, 'food_id', v_entry.food_id, 'micros_food_id', v_entry.micros_food_id,
        'grams', v_entry.grams, 'kcal', v_entry.kcal, 'per_100g', v_entry.per_100g, 'source', v_entry.source,
        'confidence', v_entry.confidence, 'assumption', v_entry.assumption
      ),
      p_food - 'per_100g'
    );

    update public.food_entries e set
      name = coalesce(nullif(btrim(p_food ->> 'name'), ''), e.name),
      food_id = (p_food ->> 'food_id')::uuid,
      micros_food_id = (p_food ->> 'micros_food_id')::uuid,
      grams = s.grams,
      per_100g = v_per_100g,
      nutrients = s.nutrients,
      kcal = (s.nutrients ->> '1008')::numeric,
      protein_g = (s.nutrients ->> '1003')::numeric,
      carbs_g = (s.nutrients ->> '1005')::numeric,
      fat_g = (s.nutrients ->> '1004')::numeric,
      fiber_g = (s.nutrients ->> '1079')::numeric,
      source = (p_food ->> 'source')::public.food_source,
      confidence = (p_food ->> 'confidence')::public.confidence,
      assumption = p_food ->> 'assumption',
      reasoning = p_food ->> 'reasoning',
      rechecked_at = now()
    from (
      select g.grams, public.scale_nutrients(v_per_100g, g.grams) as nutrients
      -- The same guessed amount was the same serving, so it moves too. A different one was theirs.
      from (select case when v_entry.grams = v_guess.grams then v_grams else v_entry.grams end as grams) g
    ) s
    where e.id = v_entry.id;
    v_changed := v_changed + 1;
  end loop;

  update public.saved_meal_items i set
    name = coalesce(nullif(btrim(p_food ->> 'name'), ''), i.name),
    food_id = (p_food ->> 'food_id')::uuid,
    micros_food_id = (p_food ->> 'micros_food_id')::uuid,
    grams = case when i.grams = v_guess.grams then v_grams else i.grams end,
    per_100g = v_per_100g,
    source = (p_food ->> 'source')::public.food_source,
    confidence = (p_food ->> 'confidence')::public.confidence,
    assumption = p_food ->> 'assumption'
  where i.user_id = v_guess.user_id and i.confidence = 'low'
    and lower(btrim(i.name)) = lower(btrim(v_guess.name)) and i.per_100g = v_guess.per_100g;

  return v_changed;
end $$;

revoke execute on function public.agent_rechecks(uuid, integer) from public, anon, authenticated;
grant execute on function public.agent_rechecks(uuid, integer) to service_role;
revoke execute on function public.agent_settle_entry(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.agent_settle_entry(uuid, uuid, jsonb) to service_role;
