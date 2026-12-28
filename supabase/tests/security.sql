-- Proves row-level security holds. Run it with node supabase/tests/run-local.mjs, or on the real
-- database in the Supabase SQL editor or through execute_sql.
-- It always ends by raising an exception, so nothing it creates is ever kept.
do $test$
declare
  user_a uuid := gen_random_uuid();
  user_b uuid := gen_random_uuid();
  input_a uuid;
  entry_a uuid;
  meal_a uuid;
  built uuid := gen_random_uuid();
  built_food uuid := gen_random_uuid();
  n integer;
  names text;
  report text := '';
begin
  insert into auth.users (id, aud, role, email)
  values (user_a, 'authenticated', 'authenticated', user_a || '@morsel.test'),
         (user_b, 'authenticated', 'authenticated', user_b || '@morsel.test');

  select count(*) into n from public.profile where user_id in (user_a, user_b);
  report := report || format(E'%s profile rows created by trigger (want 2)\n', n);

  -- Every table, including any added later: row-level security on, and nothing for anon.
  select string_agg(c.relname, ', ') into names from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity;
  report := report || format(E'tables without row-level security: %s (want none)\n', coalesce(names, 'none'));
  select string_agg(c.relname, ', ') into names from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
    and has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate');
  report := report || format(E'tables anon can touch: %s (want none)\n', coalesce(names, 'none'));
  -- New projects open nothing by default, so what a policy allows also has to be granted.
  select string_agg(distinct c.relname, ', ') into names from pg_class c
  left join pg_policy p on p.polrelid = c.oid
  cross join lateral unnest(case p.polcmd when 'r' then '{select}' when 'a' then '{insert}' when 'w' then '{update}'
    when 'd' then '{delete}' when '*' then '{select,insert,update,delete}' else '{}' end::text[]) as needed
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not has_table_privilege('authenticated', c.oid, needed);
  report := report || format(E'tables the app has a policy for but no permission on: %s (want none)\n', coalesce(names, 'none'));
  select string_agg(distinct c.relname, ', ') into names from pg_class c, unnest('{select,insert,update,delete}'::text[]) as needed
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not has_table_privilege('service_role', c.oid, needed);
  report := report || format(E'tables the server functions have no permission on: %s (want none)\n', coalesce(names, 'none'));
  select string_agg(p.proname, ', ') into names from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and (p.proname like 'agent\_%' or p.proname in ('begin_run', 'release_stale_runs', 'dispatch_tick', 'queue_alerts', 'notify_tick', 'push_key'))
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  report := report || format(E'inside functions the app can call: %s (want none)\n', coalesce(names, 'none'));

  -- Cronometer history is only written by the import, so it's added here as the database owner.
  insert into public.imported_servings (user_id, diary_date, position, food_name) values (user_a, current_date, 1, 'Oats');

  -- User A adds data.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', user_a, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into public.inputs (raw_text, source, local_date, tz)
  values ('two eggs', 'app_text', current_date, 'America/Los_Angeles') returning id into input_a;
  insert into public.food_entries (name, diary_date, source, kcal, nutrients)
  values ('Egg', current_date, 'custom', 143, '{"1008": 143}') returning id into entry_a;
  insert into public.saved_meals (name) values ('Bowl') returning id into meal_a;
  insert into public.saved_meal_items (meal_id, name, grams, per_100g, source)
  values (meal_a, 'Rice', 100, '{"1008": 130}', 'custom');
  insert into public.day_status (diary_date, finished) values (current_date, true);
  insert into public.food_aliases (phrase, entry_id, default_grams) values ('my egg', entry_a, 50);
  insert into public.push_subscriptions (endpoint, p256dh, auth)
  values ('https://web.push.apple.com/test-' || user_a, repeat('p', 87), repeat('a', 22));
  select (select count(*) from public.saved_meals) + (select count(*) from public.saved_meal_items)
    + (select count(*) from public.day_status) + (select count(*) from public.food_aliases)
    + (select count(*) from public.imported_servings) into n;
  report := report || format(E'A sees %s of own meal, food, finished day, phrase and import (want 5)\n', n);
  select count(*) into n from public.inputs;
  report := report || format(E'A sees %s of own inputs (want 1)\n', n);

  begin
    insert into public.inputs (raw_text, source, status, local_date, tz)
    values ('sneaky', 'app_text', 'done', current_date, 'UTC');
    report := report || E'FAIL: A set status done on insert\n';
  exception when insufficient_privilege then
    report := report || E'ok: A cannot insert a finished input\n';
  end;

  select count(*) into n from public.range_totals(current_date, current_date, 'day');
  report := report || format(E'A range_totals rows %s (want 1)\n', n);
  select entries_with_data into n from public.nutrient_report(current_date, current_date) where nutrient_id = 1008;
  report := report || format(E'A energy entries_with_data %s (want 1)\n', n);
  select entries_with_data into n from public.nutrient_report(current_date, current_date) where nutrient_id = 1003;
  report := report || format(E'A protein entries_with_data %s (want 0, unknown stays unknown)\n', n);

  -- A past day filled in later has no clock time.
  insert into public.inputs (raw_text, source, local_date, local_time, tz)
  values ('chili', 'app_text', current_date - 3, null, 'America/Los_Angeles');
  get diagnostics n = row_count;
  report := report || format(E'A logged %s to a past day (want 1)\n', n);

  -- A meal made in the app. It's sent twice, as when the first answer never arrives.
  for i in 1..2 loop
    insert into public.saved_meals (id, name) values (built, 'Egg plate')
    on conflict (id) do update set id = excluded.id, name = excluded.name;
    insert into public.saved_meal_items (id, meal_id, position, name, quantity_text, grams, per_100g, food_id, micros_food_id, source, confidence, assumption)
    values (built_food, built, 0, 'Egg', '2 eggs', 100, '{"1008": 143}', null, null, 'custom', 'medium', 'large eggs')
    on conflict (id) do update set meal_id = excluded.meal_id, position = excluded.position, name = excluded.name, grams = excluded.grams,
      per_100g = excluded.per_100g, source = excluded.source, confidence = excluded.confidence, assumption = excluded.assumption;
  end loop;
  select count(*) into n from public.saved_meal_items where meal_id = built;
  report := report || format(E'A meal saved twice has %s food (want 1)\n', n);
  update public.food_entries set saved_meal_id = built, group_id = gen_random_uuid(), group_name = 'Egg plate', group_servings = 1
  where id = entry_a;
  get diagnostics n = row_count;
  report := report || format(E'A grouped %s logged food under it (want 1)\n', n);
  begin
    insert into public.saved_meals (name) values (' egg PLATE ');
    report := report || E'FAIL: two meals share a name\n';
  exception when unique_violation then
    report := report || E'ok: a meal name is used once\n';
  end;

  begin
    insert into public.alerts (user_id, kind, key, title, body) values (user_a, 'stuck', 'x', 'x', 'x');
    report := report || E'FAIL: A wrote a notification\n';
  exception when insufficient_privilege then
    report := report || E'ok: A cannot write a notification\n';
  end;

  -- User B must see none of it.
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', user_b, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into n from public.inputs;
  report := report || format(E'B sees %s of A inputs (want 0)\n', n);
  select count(*) into n from public.food_entries;
  report := report || format(E'B sees %s of A entries (want 0)\n', n);
  select count(*) into n from public.daily_totals;
  report := report || format(E'B sees %s of A daily totals (want 0)\n', n);
  select count(*) into n from public.range_totals(current_date, current_date, 'day');
  report := report || format(E'B range_totals rows %s (want 0)\n', n);
  select count(*) into n from public.saved_meals;
  report := report || format(E'B sees %s of A saved meals (want 0)\n', n);
  select count(*) into n from public.saved_meal_items;
  report := report || format(E'B sees %s of A saved meal foods (want 0)\n', n);
  select count(*) into n from public.day_status;
  report := report || format(E'B sees %s of A finished days (want 0)\n', n);
  select count(*) into n from public.food_aliases;
  report := report || format(E'B sees %s of A phrases (want 0)\n', n);
  select count(*) into n from public.imported_servings;
  report := report || format(E'B sees %s of A imported foods (want 0)\n', n);

  select count(*) into n from public.push_subscriptions;
  report := report || format(E'B sees %s of A phones (want 0)\n', n);

  begin
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
    values (user_a, 'https://web.push.apple.com/forged', repeat('p', 87), repeat('a', 22));
    report := report || E'FAIL: B added a phone to A''s account\n';
  exception when insufficient_privilege then
    report := report || E'ok: B cannot add a phone to A''s account\n';
  end;

  begin
    insert into public.saved_meals (id, name) values (built, 'Mine now')
    on conflict (id) do update set name = excluded.name;
    report := report || E'FAIL: B took over A''s saved meal\n';
  exception when insufficient_privilege then
    report := report || E'ok: B cannot take over A''s saved meal\n';
  end;

  begin
    insert into public.saved_meal_items (meal_id, name, grams, per_100g, source) values (built, 'Salt', 1, '{}', 'custom');
    report := report || E'FAIL: B added a food to A''s saved meal\n';
  exception when insufficient_privilege then
    report := report || E'ok: B cannot add a food to A''s saved meal\n';
  end;

  begin
    perform public.log_saved_meal(meal_a, current_date, 'lunch', 1);
    report := report || E'FAIL: B logged A''s saved meal\n';
  exception when raise_exception then
    report := report || E'ok: B cannot log A''s saved meal\n';
  end;

  begin
    insert into public.day_status (user_id, diary_date, finished) values (user_a, current_date - 1, true);
    report := report || E'FAIL: B marked A''s day done\n';
  exception when insufficient_privilege then
    report := report || E'ok: B cannot mark A''s day done\n';
  end;

  update public.inputs set raw_text = 'hacked' where id = input_a;
  get diagnostics n = row_count;
  report := report || format(E'B updated %s of A inputs (want 0)\n', n);

  begin
    insert into public.inputs (user_id, raw_text, source, local_date, tz)
    values (user_a, 'forged', 'app_text', current_date, 'UTC');
    report := report || E'FAIL: B wrote into A account\n';
  exception when insufficient_privilege then
    report := report || E'ok: B cannot write into A account\n';
  end;

  -- The app can't touch tokens or agent functions.
  begin
    perform 1 from public.api_tokens;
    report := report || E'FAIL: authenticated read api_tokens\n';
  exception when insufficient_privilege then
    report := report || E'ok: authenticated cannot read api_tokens\n';
  end;

  begin
    perform public.begin_run('process-inbox', 'manual', 'x');
    report := report || E'FAIL: authenticated called begin_run\n';
  exception when insufficient_privilege then
    report := report || E'ok: authenticated cannot call begin_run\n';
  end;

  begin
    perform public.agent_claim_inputs(gen_random_uuid(), 1);
    report := report || E'FAIL: authenticated called agent_claim_inputs\n';
  exception when insufficient_privilege then
    report := report || E'ok: authenticated cannot call agent_claim_inputs\n';
  end;

  -- A claimed input is locked from the app.
  reset role;
  update public.inputs set status = 'processing' where id = input_a;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', user_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.inputs set raw_text = 'changed' where id = input_a;
  get diagnostics n = row_count;
  report := report || format(E'A edited %s claimed inputs (want 0)\n', n);

  -- Anonymous visitors get nothing.
  reset role;
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  set local role anon;

  begin
    perform 1 from public.inputs;
    report := report || E'FAIL: anon read inputs\n';
  exception when insufficient_privilege then
    report := report || E'ok: anon cannot read inputs\n';
  end;

  begin
    perform 1 from public.nutrients;
    report := report || E'FAIL: anon read nutrients\n';
  exception when insufficient_privilege then
    report := report || E'ok: anon cannot read nutrients\n';
  end;

  begin
    perform public.range_totals(current_date, current_date, 'day');
    report := report || E'FAIL: anon called range_totals\n';
  exception when insufficient_privilege then
    report := report || E'ok: anon cannot call range_totals\n';
  end;

  reset role;
  raise exception E'REPORT\n%', report;
end
$test$;
