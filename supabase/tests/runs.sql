-- Proves the run guards, the second look at guesses, the weekly review and the notification rules. Run it like
-- security.sql: it always ends by raising an exception, so nothing it makes is kept.
--
-- It works on a made-up person, but the guards look at every run, so real runs are moved out of
-- the way first. That's undone with the rest.
do $test$
declare
  me uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  run uuid;
  run2 uuid;
  log1 uuid;
  guess uuid;
  same uuid;
  mine uuid;
  item uuid;
  result jsonb;
  n integer;
  txt text;
  bad text := '';
  checks integer := 0;
  -- 10:05 pm in Los Angeles, on a day nobody has logged.
  evening timestamptz := '2031-03-05 22:05 America/Los_Angeles';
  zone text;
  last_call bigint;
  monday date;
  morning timestamptz;
  item_json jsonb;
begin
  insert into auth.users (id, aud, role, email)
  values (me, 'authenticated', 'authenticated', me || '@morsel.test'), (other, 'authenticated', 'authenticated', other || '@morsel.test');
  update public.inputs set status = 'cancelled' where status in ('pending', 'processing', 'failed');
  delete from public.agent_runs;
  delete from public.push_subscriptions;

  insert into public.inputs (user_id, raw_text, source, local_date, tz, logged_at)
  values (me, 'a protein bar', 'app_text', '2031-03-05', 'America/Los_Angeles', now() - interval '20 minutes') returning id into log1;

  -- A run that never starts is over after 5 minutes, and tried again at 15.
  result := public.begin_run('process-inbox', 'cron', repeat('a', 64));
  run := (result ->> 'run_id')::uuid;
  update public.agent_runs set started_at = now() - interval '4 minutes' where id = run;
  perform public.release_stale_runs();
  select status::text into txt from public.agent_runs where id = run;
  checks := checks + 1; if txt <> 'starting' then bad := bad || E'\nstale too early: ' || txt; end if;
  update public.agent_runs set started_at = now() - interval '6 minutes' where id = run;
  perform public.release_stale_runs();
  select status || ', ' || error into txt from public.agent_runs where id = run;
  checks := checks + 1; if txt <> 'stale, Claude didn''t start' then bad := bad || E'\n6 minutes: ' || txt; end if;
  result := public.begin_run('process-inbox', 'cron', repeat('b', 64));
  checks := checks + 1; if result ->> 'reason' <> 'backing off after a failed run' then bad := bad || E'\nretried too soon: ' || result; end if;
  result := public.begin_run('process-inbox', 'manual', repeat('b', 64));
  checks := checks + 1; if not (result ->> 'started')::boolean then bad := bad || E'\nthe button was held back: ' || result; end if;
  delete from public.agent_runs where id = (result ->> 'run_id')::uuid;

  -- The tenth dead run in a row still waits only 15 minutes, and none count toward the 24.
  for i in 1..30 loop
    insert into public.agent_runs (mode, status, fired_by, started_at) values ('process-inbox', 'stale', 'cron', now() - make_interval(mins => 14 + i));
  end loop;
  update public.agent_runs set started_at = now() - interval '14 minutes 58 seconds' where id = run;
  result := public.begin_run('process-inbox', 'cron', repeat('c', 64));
  checks := checks + 1; if not (result ->> 'started')::boolean then bad := bad || E'\ndead runs held it back: ' || result; end if;
  run2 := (result ->> 'run_id')::uuid;

  -- The first run wakes up late and still does the work.
  select count(*) into n from public.api_tokens where name = 'run:' || run;
  checks := checks + 1; if n <> 1 then bad := bad || E'\nlate run lost its token'; end if;
  select count(*) into n from public.agent_claim_inputs(run, 20);
  checks := checks + 1; if n <> 1 then bad := bad || E'\nlate run claimed ' || n; end if;
  select status::text into txt from public.agent_runs where id = run;
  checks := checks + 1; if txt <> 'running' then bad := bad || E'\nlate run is ' || txt; end if;
  select count(*) into n from public.agent_claim_inputs(run2, 20);
  checks := checks + 1; if n <> 0 then bad := bad || E'\ntwo runs claimed one log'; end if;

  -- One that stops part way gives the log back after 10 quiet minutes, and loses its token.
  update public.agent_runs set last_seen_at = now() - interval '9 minutes' where id = run;
  perform public.release_stale_runs();
  select status::text into txt from public.inputs where id = log1;
  checks := checks + 1; if txt <> 'processing' then bad := bad || E'\ntaken back too early: ' || txt; end if;
  update public.agent_runs set last_seen_at = now() - interval '11 minutes' where id = run;
  perform public.release_stale_runs();
  select status::text into txt from public.inputs where id = log1;
  checks := checks + 1; if txt <> 'pending' then bad := bad || E'\nnot given back: ' || txt; end if;
  select count(*) into n from public.api_tokens where name = 'run:' || run;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nstopped run kept its token'; end if;
  begin
    perform public.agent_claim_inputs(run, 20);
    bad := bad || E'\na stopped run could claim again';
  exception when raise_exception then checks := checks + 1;
  end;

  -- Runs that started and then failed wait longer each time: 15, 30, 60 minutes.
  delete from public.agent_runs;
  insert into public.agent_runs (mode, status, fired_by, started_at, last_seen_at)
  select 'process-inbox', 'failed', 'cron', now() - make_interval(mins => m), now() - make_interval(mins => m) from unnest(array[50, 100, 150]) m;
  result := public.begin_run('process-inbox', 'cron', repeat('d', 64));
  checks := checks + 1; if result ->> 'reason' <> 'backing off after a failed run' then bad := bad || E'\nno longer wait after failures: ' || result; end if;
  update public.agent_runs set started_at = started_at - interval '10 minutes';
  result := public.begin_run('process-inbox', 'cron', repeat('d', 64));
  checks := checks + 1; if not (result ->> 'started')::boolean then bad := bad || E'\nwaited past an hour: ' || result; end if;
  run := (result ->> 'run_id')::uuid;
  perform public.agent_claim_inputs(run, 20);

  -- The second look. Two copies of one guess, one with an amount set by hand, and a saved meal.
  insert into public.food_entries (user_id, name, diary_date, grams, per_100g, nutrients, kcal, source, confidence)
  values (me, 'Store bar', '2031-03-04', 40, '{"1008": 450}', '{"1008": 180}', 180, 'estimate', 'low') returning id into same;
  insert into public.food_entries (user_id, name, diary_date, grams, per_100g, nutrients, kcal, source, confidence, manually_edited)
  values (me, 'store bar', '2031-03-03', 80, '{"1008": 450}', '{"1008": 360}', 360, 'estimate', 'low', true) returning id into mine;
  insert into public.food_entries (user_id, name, diary_date, grams, per_100g, nutrients, kcal, source, confidence, created_at)
  values (me, 'Store bar ', '2031-03-05', 40, '{"1008": 450}', '{"1008": 180}', 180, 'estimate', 'low', now() + interval '1 minute') returning id into guess;
  insert into public.saved_meals (user_id, name) values (me, 'Snack box') returning id into item;
  insert into public.saved_meal_items (user_id, meal_id, name, grams, per_100g, source, confidence)
  values (me, item, 'Store bar', 40, '{"1008": 450}', 'estimate', 'low') returning id into item;

  result := public.agent_rechecks(me, 3);
  checks := checks + 1; if jsonb_array_length(result) <> 1 or (result -> 0 ->> 'entry_id')::uuid <> guess then bad := bad || E'\nguesses listed: ' || result; end if;
  begin
    perform public.agent_settle_entry(gen_random_uuid(), guess, null);
    bad := bad || E'\na run settled an entry it has nothing to do with';
  exception when raise_exception then checks := checks + 1;
  end;
  n := public.agent_settle_entry(run, guess, jsonb_build_object(
    'name', 'Store bar, almond', 'grams', 45, 'per_100g', '{"1008": 400, "1003": 20}'::jsonb, 'source', 'web', 'confidence', 'high', 'assumption', 'label'
  ));
  select string_agg(format('%s %s g %s kcal %s', name, grams, kcal, confidence), '; ' order by diary_date) into txt
  from public.food_entries where user_id = me;
  checks := checks + 1;
  if n <> 2 or txt <> 'store bar 80 g 360 kcal low; Store bar, almond 45 g 180.000 kcal high; Store bar, almond 45 g 180.000 kcal high' then
    bad := bad || format(E'\nsettled %s: %s', n, txt);
  end if;
  select format('%s %s %s', name, grams, confidence) into txt from public.saved_meal_items where id = item;
  checks := checks + 1; if txt <> 'Store bar, almond 45 high' then bad := bad || E'\nsaved meal kept the guess: ' || txt; end if;
  select count(*) into n from public.corrections where user_id = me and field = 'recheck' and (old_value ->> 'kcal')::numeric = 180;
  checks := checks + 1; if n <> 2 then bad := bad || E'\nold values saved: ' || n; end if;

  -- A guess that stands is never offered again, nor is a copy of it.
  insert into public.food_entries (user_id, name, diary_date, grams, per_100g, nutrients, kcal, source, confidence)
  values (me, 'Stew', '2031-03-05', 300, '{"1008": 90}', '{"1008": 270}', 270, 'estimate', 'low') returning id into guess;
  perform public.agent_settle_entry(run, guess, null);
  insert into public.food_entries (user_id, name, diary_date, grams, per_100g, nutrients, kcal, source, confidence)
  values (me, 'Stew', '2031-03-06', 200, '{"1008": 90}', '{"1008": 180}', 180, 'estimate', 'low');
  checks := checks + 1; if public.agent_rechecks(me, 3) <> '[]'::jsonb then bad := bad || E'\nlooked at twice: ' || public.agent_rechecks(me, 3); end if;
  begin
    perform public.agent_settle_entry(run, guess, null);
    bad := bad || E'\nsettled twice';
  exception when raise_exception then checks := checks + 1;
  end;

  -- Notifications. Nobody asked for any yet.
  update public.inputs set status = 'done' where user_id = me;
  perform public.queue_alerts(evening);
  select count(*) into n from public.alerts where user_id in (me, other);
  checks := checks + 1; if n <> 0 then bad := bad || E'\nsent without being turned on'; end if;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (me, 'https://web.push.apple.com/' || me, repeat('p', 87), repeat('a', 22));
  insert into public.targets (user_id, nutrient_id, effective_from, min_amount) values (me, 1008, '2031-01-01', 2000);
  perform public.queue_alerts(evening - interval '10 minutes');
  perform public.queue_alerts(evening + interval '2 hours');
  select count(*) into n from public.alerts where user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nsent outside the evening'; end if;

  -- March 5 has 450 kcal: a bar in "other" and the stew. A log still waiting holds it back.
  update public.food_entries set meal = 'dinner' where id = guess;
  update public.inputs set status = 'pending', received_at = evening where id = log1;
  perform public.queue_alerts(evening);
  select count(*) into n from public.alerts where user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nsent while a log was waiting'; end if;
  update public.inputs set status = 'done' where id = log1;
  perform public.queue_alerts(evening);
  perform public.queue_alerts(evening + interval '5 minutes');
  select count(*), max(title || ' ' || body || ' ' || url) into n, txt from public.alerts where user_id = me;
  checks := checks + 1;
  if n <> 1 or txt <> 'Anything missing today? So far: dinner, something else. Tap to add the rest. /?log=1' then
    bad := bad || format(E'\nevening: %s, %s', n, txt);
  end if;
  delete from public.alerts;
  update public.food_entries set kcal = 1300 where id = guess;
  perform public.queue_alerts(evening);
  select count(*) into n from public.alerts where user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nsent on a full day'; end if;
  perform public.queue_alerts(evening + interval '1 month');
  select body into txt from public.alerts where user_id = me;
  checks := checks + 1; if txt is distinct from 'Nothing is logged yet. Tap to say what you ate.' then bad := bad || E'\nempty day: ' || coalesce(txt, 'nothing'); end if;
  delete from public.alerts;

  -- A stuck log is told once, not at night, and another can't follow within 20 hours.
  update public.inputs set status = 'pending', received_at = '2031-03-05 12:00 America/Los_Angeles' where id = log1;
  perform public.queue_alerts('2031-03-05 14:55 America/Los_Angeles');
  perform public.queue_alerts('2031-03-06 03:00 America/Los_Angeles');
  select count(*) into n from public.alerts where user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nstuck sent too early or at night'; end if;
  perform public.queue_alerts('2031-03-05 15:05 America/Los_Angeles');
  insert into public.inputs (user_id, raw_text, source, local_date, tz, received_at)
  values (me, 'soup', 'app_text', '2031-03-05', 'America/Los_Angeles', '2031-03-05 12:10 America/Los_Angeles');
  perform public.queue_alerts('2031-03-05 16:00 America/Los_Angeles');
  select count(*), max(title) into n, txt from public.alerts where user_id = me;
  checks := checks + 1; if n <> 1 or txt <> 'A log is still waiting' then bad := bad || format(E'\nstuck: %s, %s', n, txt); end if;
  perform public.queue_alerts('2031-03-06 13:00 America/Los_Angeles');
  select count(*) into n from public.alerts where user_id = me;
  checks := checks + 1; if n <> 2 then bad := bad || E'\nthe next stuck log was never told: ' || n; end if;

  -- The weekly review. Last week by the diary's clock, at 10:30 on its Monday, with 2 finished days.
  delete from public.agent_runs;
  delete from public.alerts;
  update public.inputs set status = 'done' where user_id = me;
  -- They live where it's about 2 pm right now, so what runs on the real clock can be tested too.
  zone := 'Etc/GMT' || to_char(extract(hour from now() at time zone 'UTC')::integer - 14, 'FMSG00');
  update public.profile set timezone = zone where user_id = me;
  monday := date_trunc('week', now() at time zone zone - interval '4 hours')::date;
  morning := (monday + time '10:30') at time zone zone;
  insert into public.targets (user_id, nutrient_id, effective_from, min_amount) values (me, 1008, '2000-01-01', 2000)
  on conflict (user_id, nutrient_id, effective_from) do update set min_amount = 2000, max_amount = null;
  insert into public.food_entries (user_id, name, diary_date, source, kcal, protein_g, nutrients)
  values (me, 'Stew', monday - 7, 'custom', 2000, 100, '{"1008": 2000, "1003": 100, "1093": 4000}'),
    (me, 'Stew', monday - 6, 'custom', 1800, 90, '{"1008": 1800, "1003": 90, "1093": 3000}'),
    (me, 'Toast', monday - 5, 'custom', 300, 5, '{"1008": 300, "1003": 5}'),
    (me, 'Soup', monday - 10, 'custom', 1600, 60, '{"1008": 1600, "1003": 60, "1093": 2000}'),
    (other, 'Cake', monday - 7, 'custom', 5000, 10, '{"1008": 5000, "1003": 10, "1093": 9000}');
  select count(*) into n from public.review_due(morning) d where d.user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nreviewed 2 finished days'; end if;
  insert into public.food_entries (user_id, name, diary_date, source, kcal, protein_g, nutrients)
  values (me, 'Rice', monday - 5, 'custom', 1300, 30, '{"1008": 1300, "1003": 30}');
  select string_agg(d.week_start::text, ', ') into txt from public.review_due(morning) d where d.user_id = me;
  checks := checks + 1; if txt is distinct from (monday - 7)::text then bad := bad || E'\ndue: ' || coalesce(txt, 'nothing'); end if;
  select count(*) into n from public.review_due(morning - interval '1 hour') d where d.user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\ndue at 9:30 am'; end if;
  select count(*) into n from public.review_due(morning + interval '10 hours') d where d.user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\ndue at 8:30 pm'; end if;
  select count(*) into n from public.review_due(morning + interval '6 days') d where d.user_id = me;
  checks := checks + 1; if n <> 1 then bad := bad || E'\nnot tried again by Sunday'; end if;
  update public.inputs set status = 'pending' where id = log1;
  select count(*) into n from public.review_due(morning) d where d.user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nreviewed with a log waiting'; end if;
  update public.inputs set status = 'done' where id = log1;

  -- The numbers are theirs alone, and over finished days only.
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  perform set_config('role', 'service_role', true);
  result := public.agent_week(me, monday - 7);
  select current_user || ' ' || current_setting('request.jwt.claims') into txt;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  checks := checks + 1; if txt <> 'service_role {"role": "service_role"}' then bad := bad || E'\nleft signed in as ' || txt; end if;
  checks := checks + 1; if jsonb_array_length(result -> 'days') <> 3 or (result -> 'before' ->> 'finished')::integer <> 1 then
    bad := bad || E'\nweek days: ' || (result -> 'days') || (result -> 'before'); end if;
  select x into item_json from jsonb_array_elements(result -> 'nutrients') x where x ->> 'id' = '1093';
  checks := checks + 1;
  if (item_json ->> 'average')::numeric <> 3500 or (item_json ->> 'before')::numeric <> 2000 or (item_json ->> 'total')::numeric <> 7000
    or (item_json ->> 'with_data')::integer <> 2 or (item_json ->> 'entries')::integer <> 4 or item_json -> 'foods' -> 0 ->> 'name' <> 'Stew' then
    bad := bad || E'\nweek sodium: ' || item_json; end if;
  select x into item_json from jsonb_array_elements(result -> 'nutrients') x where x ->> 'id' = '1008';
  checks := checks + 1; if (item_json ->> 'average')::numeric <> 1800 or (item_json ->> 'min')::numeric <> 2000 then
    bad := bad || E'\nweek calories: ' || item_json; end if;

  -- What the 5-minute tick asks for: nothing while a run is going, then a log, then a review.
  select coalesce(max(q.id), 0) into last_call from net.http_request_queue q;
  insert into public.agent_runs (mode, fired_by) values ('process-inbox', 'cron') returning id into run2;
  perform public.dispatch_tick();
  select count(*) into n from net.http_request_queue q where q.id > last_call;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nticked during a run'; end if;
  delete from public.agent_runs where id = run2;
  update public.inputs set status = 'pending', logged_at = now() - interval '20 minutes' where id = log1;
  perform public.dispatch_tick();
  update public.inputs set status = 'done' where id = log1;
  perform public.dispatch_tick();
  select string_agg(convert_from(q.body, 'utf8')::jsonb ->> 'mode', ', ' order by q.id) into txt from net.http_request_queue q where q.id > last_call;
  checks := checks + 1; if txt is distinct from 'process-inbox, weekly-review' then bad := bad || E'\nticks asked for: ' || coalesce(txt, 'nothing'); end if;
  result := public.begin_run('weekly-review', 'cron', repeat('d', 64));
  select r.review_user || ' ' || r.review_week into txt from public.agent_runs r where r.id = (result ->> 'run_id')::uuid;
  checks := checks + 1; if txt is distinct from me || ' ' || (monday - 7) then bad := bad || E'\nreview run: ' || result; end if;
  delete from public.agent_runs;

  -- A review run writes one review, once, and only its own week.
  insert into public.agent_runs (mode, fired_by, review_user, review_week) values ('weekly-review', 'cron', me, monday - 7) returning id into run;
  result := public.agent_claim_review(run);
  checks := checks + 1; if result ->> 'week_start' <> (monday - 7)::text or (result ->> 'user_id')::uuid <> me then bad := bad || E'\nclaimed ' || result; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (me, 'https://web.push.apple.com/weekly-' || me, repeat('p', 87), repeat('a', 22)) on conflict do nothing;
  perform public.agent_save_review(run, 'A salty week.', array['One.', 'Two.'], 'Try less.', '{"a": 1}');
  select body || '|' || headline || '|' || period_end into txt from public.insights where user_id = me;
  checks := checks + 1; if txt is distinct from E'One.\nTwo.|A salty week.|' || (monday - 1) then bad := bad || E'\nsaved: ' || coalesce(txt, 'nothing'); end if;
  select count(*), max(kind || ' ' || title || ' ' || body || ' ' || url) into n, txt from public.alerts where user_id = me;
  checks := checks + 1; if n <> 1 or txt <> 'weekly Your week A salty week. /?review=1' then bad := bad || format(E'\nreview alert: %s, %s', n, txt); end if;
  begin
    perform public.agent_save_review(run, 'Again.', array['One.'], 'Try.', '{}');
    checks := checks + 1; bad := bad || E'\na week was reviewed twice';
  exception when raise_exception then checks := checks + 1;
  end;
  select count(*) into n from public.review_due(morning) d where d.user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\ndue again after it was written'; end if;
  last_call := (select max(q.id) from net.http_request_queue q);
  update public.agent_runs set status = 'done' where id = run;
  perform public.dispatch_tick();
  select count(*) into n from net.http_request_queue q where q.id > last_call;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nticked with nothing to do'; end if;

  -- A run for logs can't write one, and 3 tries is the end of it.
  insert into public.agent_runs (mode, fired_by) values ('process-inbox', 'cron') returning id into run2;
  begin
    perform public.agent_claim_review(run2);
    checks := checks + 1; bad := bad || E'\na log run claimed a review';
  exception when raise_exception then checks := checks + 1;
  end;
  delete from public.insights where user_id = me;
  update public.agent_runs set status = 'failed' where id = run;
  insert into public.agent_runs (mode, status, fired_by, review_user, review_week, last_seen_at)
  values ('weekly-review', 'stale', 'cron', me, monday - 7, null), ('weekly-review', 'failed', 'cron', me, monday - 7, now());
  select count(*) into n from public.review_due(morning) d where d.user_id = me;
  checks := checks + 1; if n <> 1 then bad := bad || E'\ngave up after 2 tries'; end if;
  -- The third one says it's finished without having read the week. It counts all the same.
  insert into public.agent_runs (mode, fired_by, review_user, review_week)
  values ('weekly-review', 'cron', me, monday - 7) returning id into run;
  perform public.agent_finish_run(run, false, 'did nothing');
  select count(*) into n from public.review_due(morning) d where d.user_id = me;
  checks := checks + 1; if n <> 0 then bad := bad || E'\nstill trying after 3'; end if;

  -- A review that keeps failing doesn't hold up a log.
  delete from public.agent_runs where status in ('starting', 'running');
  update public.inputs set status = 'pending' where id = log1;
  result := public.begin_run('process-inbox', 'cron', repeat('e', 64));
  checks := checks + 1; if not (result ->> 'started')::boolean then bad := bad || E'\na failed review held up a log: ' || result; end if;

  raise exception E'REPORT\n% checks. %', checks, case when bad = '' then 'All passed.' else 'FAILED:' || bad end;
end
$test$;
