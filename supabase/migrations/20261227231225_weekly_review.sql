-- The weekly review. On Monday from 10 am, Claude writes a short summary of the week before, from
-- numbers worked out here. A week with fewer than 3 finished days is skipped without a word.

-- The table has been empty since the start. body holds the points, one to a line, and metrics the
-- numbers they came from.
alter table public.insights
  add column headline text not null check (length(headline) between 1 and 120),
  add column suggestion text not null check (length(suggestion) between 1 and 300);

-- Whose week a review run is for. Null on every other run.
alter table public.agent_runs
  add column review_user uuid references auth.users (id) on delete set null,
  add column review_week date;

alter table public.alerts drop constraint alerts_kind_check;
alter table public.alerts add constraint alerts_kind_check check (kind in ('evening', 'stuck', 'weekly'));

-- The finished-day rule, with whose day it is, so Cron can use it as well as the app. The rule
-- itself hasn't changed. It still reads only what the caller may see.
create function public.all_logged_days(p_start date, p_end date)
returns table (user_id uuid, diary_date date, finished boolean)
language sql stable security invoker set search_path = ''
as $$
  select d.user_id, d.diary_date,
    coalesce(s.finished, d.diary_date < d.today and (t.kcal is null or d.kcal >= 0.6 * t.kcal))
  from (
    select f.user_id, f.diary_date, coalesce(sum(f.kcal), 0) as kcal,
      (now() at time zone coalesce(
        (select p.timezone from public.profile p where p.user_id = f.user_id), 'America/Los_Angeles'
      ) - interval '4 hours')::date as today
    from public.food_entries f
    where f.voided_at is null and f.diary_date between p_start and p_end
    group by f.user_id, f.diary_date
  ) d
  left join public.day_status s on s.user_id = d.user_id and s.diary_date = d.diary_date
  left join lateral (
    select coalesce(tg.min_amount, tg.max_amount) as kcal
    from public.targets tg
    where tg.user_id = d.user_id and tg.nutrient_id = 1008 and tg.effective_from <= d.diary_date
    order by tg.effective_from desc
    limit 1
  ) t on true
$$;

create or replace function public.logged_days(p_start date, p_end date)
returns table (diary_date date, finished boolean)
language sql stable security invoker set search_path = ''
as $$
  select l.diary_date, l.finished from public.all_logged_days(p_start, p_end) l
$$;

-- The review that's due: last week's, once nothing is waiting to be read. Only from 10 am to 8 pm,
-- so its notification never lands at night. If Claude is out on Monday, it's tried until Sunday,
-- but at most 3 times once Claude has started. p_now is only there so tests can pick the time.
create function public.review_due(p_now timestamptz default now())
returns table (user_id uuid, week_start date)
language sql stable security definer set search_path = ''
as $$
  select w.user_id, w.week_start
  from (
    select p.user_id, (p_now at time zone p.timezone)::time as clock,
      date_trunc('week', p_now at time zone p.timezone - interval '4 hours')::date - 7 as week_start
    from public.profile p
  ) w
  where w.clock >= '10:00' and w.clock < '20:00'
    and not exists (
      select 1 from public.insights i where i.user_id = w.user_id and i.period_start = w.week_start
    )
    and not exists (
      select 1 from public.inputs i where i.user_id = w.user_id and i.status in ('pending', 'processing')
    )
    and (
      select count(*) from public.agent_runs r
      where r.review_user = w.user_id and r.review_week = w.week_start and r.last_seen_at is not null
    ) < 3
    and (
      select count(*) from public.all_logged_days(w.week_start, w.week_start + 6) l
      where l.user_id = w.user_id and l.finished
    ) >= 3
  order by w.week_start, w.user_id
$$;

-- Logs always come first. A review only starts when nothing is waiting.
create or replace function public.dispatch_tick() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_oldest timestamptz;
  v_newest timestamptz;
begin
  perform public.release_stale_runs();

  if exists (select 1 from public.agent_runs where status in ('starting', 'running')) then
    return;
  end if;

  select min(logged_at), max(logged_at) into v_oldest, v_newest
  from public.inputs where status = 'pending';

  if v_oldest is null then
    if exists (select 1 from public.review_due()) then
      perform public.call_dispatch('weekly-review');
    end if;
    return;
  end if;
  if v_newest > now() - interval '5 minutes' and v_oldest > now() - interval '15 minutes' then
    return;
  end if;

  perform public.call_dispatch('process-inbox');
end $$;

-- New: a review run needs a review that's due, and remembers which. Failures are counted for each
-- kind of run apart, so a review that fails can't hold up a log.
create or replace function public.begin_run(p_mode text, p_fired_by text, p_token_sha256 text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_run uuid;
  v_failures integer;
  v_last_failure timestamptz;
  v_user uuid;
  v_week date;
begin
  perform pg_advisory_xact_lock(hashtext('morsel-begin-run'));
  perform public.release_stale_runs();

  if exists (select 1 from public.agent_runs where status in ('starting', 'running')) then
    return jsonb_build_object('started', false, 'reason', 'a run is already active');
  end if;

  if p_mode = 'process-inbox' and not exists (select 1 from public.inputs where status = 'pending') then
    return jsonb_build_object('started', false, 'reason', 'nothing is waiting');
  end if;

  if p_mode = 'weekly-review' then
    select d.user_id, d.week_start into v_user, v_week from public.review_due() d limit 1;
    if v_user is null then
      return jsonb_build_object('started', false, 'reason', 'no review is due');
    end if;
  end if;

  if (
    select count(*) from public.agent_runs
    where started_at > now() - interval '24 hours' and last_seen_at is not null
  ) >= 24 then
    return jsonb_build_object('started', false, 'reason', 'daily cap of 24 runs reached');
  end if;

  select count(*) filter (where r.last_seen_at is not null), max(r.started_at) into v_failures, v_last_failure
  from public.agent_runs r
  where r.mode = p_mode and r.status in ('failed', 'stale')
    and r.started_at > coalesce(
      (select max(s.started_at) from public.agent_runs s where s.mode = p_mode and s.status = 'done'),
      '-infinity'::timestamptz
    );

  -- A minute less than the wait, because Cron ticks land seconds before it's up.
  if p_fired_by = 'cron' and v_last_failure
    > now() - make_interval(mins => least(15 * 2 ^ greatest(v_failures - 1, 0), 240)::integer - 1) then
    return jsonb_build_object('started', false, 'reason', 'backing off after a failed run');
  end if;

  insert into public.agent_runs (mode, fired_by, review_user, review_week)
  values (p_mode, p_fired_by, v_user, v_week) returning id into v_run;
  insert into public.api_tokens (name, token_sha256, expires_at)
  values ('run:' || v_run, p_token_sha256, now() + interval '45 minutes');

  return jsonb_build_object('started', true, 'run_id', v_run);
end $$;

-- New: a run that finishes was here, even if it never claimed anything. Without that, a review run
-- that quit early wouldn't count as a try, and another would start 5 minutes later, for ever.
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
      finished_at = now(),
      last_seen_at = now()
  where id = p_run and status in ('starting', 'running');

  delete from public.api_tokens where name = 'run:' || p_run;
end $$;

-- Marks a review run as working and says whose week it is. Like agent_claim_inputs, one that
-- started late can still do it.
create function public.agent_claim_review(p_run uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.agent_runs;
begin
  update public.agent_runs set status = 'running', last_seen_at = now(), finished_at = null, error = null
  where id = p_run and mode = 'weekly-review' and review_user is not null
    and (status in ('starting', 'running') or (status = 'stale' and last_seen_at is null))
  returning * into v_run;
  if not found then
    raise exception 'run % has no review to write', p_run;
  end if;
  return jsonb_build_object('user_id', v_run.review_user, 'week_start', v_run.review_week);
end $$;

-- One week, read exactly as its owner sees it in the app: same reports, same finished days, same
-- targets. It takes on the app's own role and their sign-in for the length of the call, so it
-- can't see anyone else's food.
create function public.agent_week(p_user uuid, p_start date) returns jsonb
language plpgsql security invoker
set search_path = '' set role = 'authenticated'
as $$
declare
  -- Put back at the end. Supabase doesn't let a function declare this setting for itself.
  v_claims text := coalesce(current_setting('request.jwt.claims', true), '');
  v_week jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  v_week := jsonb_build_object(
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'date', l.diary_date, 'finished', l.finished,
        'kcal', (select sum(f.kcal) from public.food_entries f where f.voided_at is null and f.diary_date = l.diary_date)
      ) order by l.diary_date), '[]'::jsonb)
      from public.logged_days(p_start, p_start + 6) l
    ),
    -- The 4 weeks before, to compare with.
    'before', (
      select jsonb_build_object('logged', count(*), 'finished', count(*) filter (where l.finished))
      from public.logged_days(p_start - 28, p_start - 1) l
    ),
    'nutrients', (
      select jsonb_agg(jsonb_build_object(
        'id', r.nutrient_id, 'name', r.name, 'unit', r.unit, 'average', r.avg_per_day, 'before', b.avg_per_day,
        'with_data', r.entries_with_data, 'entries', r.entries_total,
        'before_with_data', b.entries_with_data, 'before_entries', b.entries_total, 'min', r.target_min, 'max', r.target_max,
        'total', c.total, 'foods', c.foods
      ) order by r.sort_order)
      from public.nutrient_report(p_start, p_start + 6) r
      join public.nutrient_report(p_start - 28, p_start - 1) b using (nutrient_id)
      cross join lateral (
        select sum(x.amount) as total, coalesce(jsonb_agg(jsonb_build_object(
          'name', x.food_name, 'amount', x.amount, 'times', x.entries
        ) order by x.place) filter (where x.place <= 3), '[]'::jsonb) as foods
        from (
          select n.*, row_number() over (order by n.amount desc, n.food_name) as place
          from public.nutrient_contributors(r.nutrient_id, p_start, p_start + 6, 1000) n
        ) x
      ) c
      where r.target_min is not null or r.target_max is not null
    )
  );
  perform set_config('request.jwt.claims', v_claims, true);
  return v_week;
end $$;

-- Saves the review and queues its notification. A week gets one, and it's never rewritten.
create function public.agent_save_review(p_run uuid, p_headline text, p_points text[], p_suggestion text, p_metrics jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.agent_runs;
begin
  select * into v_run from public.agent_runs
  where id = p_run and mode = 'weekly-review' and status = 'running' and review_user is not null;
  if not found then
    raise exception 'run % has no review to write', p_run;
  end if;

  insert into public.insights (user_id, period_start, period_end, headline, body, suggestion, metrics, run_id)
  values (
    v_run.review_user, v_run.review_week, v_run.review_week + 6, p_headline,
    array_to_string(p_points, E'\n'), p_suggestion, p_metrics, p_run
  )
  on conflict (user_id, period_start) do nothing;
  if not found then
    raise exception 'that week already has a review';
  end if;

  insert into public.alerts (user_id, kind, key, title, body, url)
  select v_run.review_user, 'weekly', v_run.review_week::text, 'Your week', p_headline, '/?review=1'
  where exists (select 1 from public.push_subscriptions s where s.user_id = v_run.review_user)
  on conflict (user_id, kind, key) do nothing;
end $$;

revoke execute on function public.all_logged_days(date, date) from public, anon;
grant execute on function public.all_logged_days(date, date) to authenticated, service_role;

revoke execute on function public.review_due(timestamptz) from public, anon, authenticated;
revoke execute on function public.agent_claim_review(uuid) from public, anon, authenticated;
revoke execute on function public.agent_week(uuid, date) from public, anon, authenticated;
revoke execute on function public.agent_save_review(uuid, text, text[], text, jsonb) from public, anon, authenticated;
grant execute on function public.review_due(timestamptz) to service_role;
grant execute on function public.agent_claim_review(uuid) to service_role;
grant execute on function public.agent_week(uuid, date) to service_role;
grant execute on function public.agent_save_review(uuid, text, text[], text, jsonb) to service_role;
