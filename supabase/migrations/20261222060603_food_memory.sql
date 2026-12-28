-- Food memory. The agent now sees what was eaten before, with the usual amounts, so the same
-- food logs the same way each time. The diary itself is the memory: nothing is copied out of
-- it, so correcting or deleting an entry changes what's remembered.

-- 1. A saved meal's foods keep how sure they were and what was assumed. Logging one used to
-- turn every guess in it into a certainty.
alter table public.saved_meal_items
  add column confidence public.confidence not null default 'high',
  add column assumption text;

-- These two tables were made after the core schema took anon's access away, so they still had
-- it. Row-level security kept them closed, and now they match the rest.
revoke all on public.saved_meals, public.saved_meal_items from anon;

-- The app's Log it button carries them into the diary.
create or replace function public.log_saved_meal(p_meal uuid, p_date date, p_slot public.meal, p_servings numeric default 1)
returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_meal public.saved_meals;
  v_group uuid := gen_random_uuid();
begin
  if p_servings is null or p_servings <= 0 or p_servings > 10 then
    raise exception 'servings must be more than 0 and at most 10';
  end if;
  if p_date is null or p_slot is null then
    raise exception 'a date and a meal are required';
  end if;

  select * into v_meal from public.saved_meals where id = p_meal;
  if not found then
    raise exception 'saved meal not found';
  end if;

  insert into public.food_entries (
    food_id, micros_food_id, name, diary_date, meal, quantity_text, grams, per_100g, nutrients,
    kcal, protein_g, carbs_g, fat_g, fiber_g, source, confidence, assumption, reasoning,
    saved_meal_id, group_id, group_name, group_servings
  )
  select
    i.food_id, i.micros_food_id, i.name, p_date, p_slot,
    case when p_servings = 1 then i.quantity_text end,
    s.grams, i.per_100g, s.nutrients,
    (s.nutrients ->> '1008')::numeric, (s.nutrients ->> '1003')::numeric,
    (s.nutrients ->> '1005')::numeric, (s.nutrients ->> '1004')::numeric,
    (s.nutrients ->> '1079')::numeric,
    i.source, i.confidence, i.assumption, 'From your saved meal ' || v_meal.name,
    v_meal.id, v_group, v_meal.name, p_servings
  from public.saved_meal_items i
  cross join lateral (select round(i.grams * p_servings, 3) as grams) g
  cross join lateral (select g.grams, public.scale_nutrients(i.per_100g, g.grams) as nutrients) s
  where i.meal_id = v_meal.id
  order by i.position, i.created_at;

  if not found then
    raise exception '% has no foods to log', v_meal.name;
  end if;
  return v_group;
end $$;

-- 2. Setting an amount yourself also settles "Check this", since you've now checked it.
create or replace function public.edit_entry_grams(p_entry uuid, p_grams numeric)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  e public.food_entries;
  base jsonb;
  factor numeric;
  scaled jsonb;
begin
  if p_grams is null or p_grams <= 0 or p_grams > 5000 then
    raise exception 'grams must be more than 0 and at most 5000';
  end if;

  select * into e from public.food_entries where id = p_entry and voided_at is null;
  if not found then
    raise exception 'entry not found';
  end if;

  if e.per_100g is not null and e.per_100g <> '{}'::jsonb then
    base := e.per_100g;
    factor := p_grams / 100;
  elsif e.grams is not null then
    base := e.nutrients;
    factor := p_grams / e.grams;
  else
    raise exception 'this entry has no amount to scale from';
  end if;

  -- Unknown stays unknown: only numbers are scaled.
  select coalesce(jsonb_object_agg(kv.key, case
      when jsonb_typeof(kv.value) = 'number' then to_jsonb(round((kv.value #>> '{}')::numeric * factor, 3))
      else 'null'::jsonb
    end), '{}'::jsonb)
  into scaled
  from jsonb_each(base) kv;

  insert into public.corrections (entry_id, field, old_value, new_value)
  values (p_entry, 'grams', jsonb_build_object('grams', e.grams, 'assumption', e.assumption, 'confidence', e.confidence), to_jsonb(p_grams));

  update public.food_entries set
    grams = p_grams,
    nutrients = scaled,
    kcal = (scaled ->> '1008')::numeric,
    protein_g = (scaled ->> '1003')::numeric,
    carbs_g = (scaled ->> '1005')::numeric,
    fat_g = (scaled ->> '1004')::numeric,
    fiber_g = (scaled ->> '1079')::numeric,
    quantity_text = p_grams::text || ' g',
    assumption = null,
    confidence = case when e.confidence = 'low' then 'medium' else e.confidence end,
    manually_edited = true
  where id = p_entry;
end $$;

-- 3. What a phrase always means, in their own words: "my usual shake", "the usual chicken".
-- entry_id points at a logged food for one that isn't in foods, such as a restaurant item.
alter table public.food_aliases
  alter column food_id drop not null,
  add column entry_id uuid references public.food_entries (id) on delete cascade,
  add column note text,
  add constraint food_aliases_has_food check (food_id is not null or entry_id is not null);

-- A text's distinct word stems. Apostrophes go first, so "Nana's" and "Nanas" are the same word.
create function public.search_words(p_text text) returns text[]
language sql immutable set search_path = ''
as $$
  select tsvector_to_array(to_tsvector('english', translate(coalesce(p_text, ''), '''’', '')))
$$;

-- Foods they've eaten and foods already looked up. With a query, a food needs at least half
-- of its words, in the name or the brand, and the closest match comes first. Without one,
-- it's what they eat most, lately.
create function public.agent_known_foods(p_user uuid, p_query text default null, p_limit integer default 8)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with q as (
    select public.search_words(p_query) as words
  ),
  eaten as (
    select e.id, e.name, e.food_id, e.grams, e.quantity_text, e.diary_date, e.created_at, e.source,
      f.brand, coalesce(e.food_id::text, lower(btrim(e.name))) as food_key,
      exists (
        select 1 from public.corrections c where c.entry_id = e.id and c.field in ('grams', 'food')
      ) as you_set
    from public.food_entries e
    left join public.foods f on f.id = e.food_id
    where e.user_id = p_user and e.voided_at is null and e.grams > 0
      and e.per_100g is not null and e.per_100g <> '{}'::jsonb
  ),
  grouped as (
    select food_key, count(*)::integer as times, max(diary_date) as last_logged,
      -- Published numbers beat an estimate of the same food, then the latest wins.
      (array_agg(id order by (source = 'web') desc, diary_date desc, created_at desc))[1] as id,
      sum(1 / (1 + greatest(current_date - diary_date, 0) / 14.0)) as recency,
      public.search_words(string_agg(distinct name, ' ') || ' ' || coalesce(max(brand), '')) as words
    from eaten
    group by food_key
  ),
  yours as (
    select g.*, m.matched
    from grouped g
    cross join q
    cross join lateral (
      select cardinality(array(select unnest(q.words) intersect select unnest(g.words))) as matched
    ) m
    where p_query is null or (m.matched > 0 and m.matched * 2 >= cardinality(q.words))
    order by m.matched desc, g.recency desc
    limit p_limit
  ),
  saved as (
    select f.id, f.source, f.name, f.brand, f.portions, f.per_100g, m.matched,
      (select count(*) from eaten where eaten.food_id = f.id) as times
    from public.foods f
    cross join q
    cross join lateral (
      select cardinality(array(
        select unnest(q.words) intersect select unnest(public.search_words(f.name || ' ' || coalesce(f.brand, '')))
      )) as matched
    ) m
    where p_query is not null and m.matched > 0 and m.matched * 2 >= cardinality(q.words)
    order by m.matched desc, times desc, f.fetched_at desc
    limit p_limit
  ),
  -- Imported history has names and amounts but no nutrition by food, so it only shows which
  -- brand and how much.
  imported as (
    select s.food_name, count(*)::integer as times, max(s.diary_date) as last_logged,
      mode() within group (order by s.amount) as usual_amount, m.matched
    from public.imported_servings s
    cross join q
    cross join lateral (
      select cardinality(array(
        select unnest(q.words) intersect select unnest(public.search_words(s.food_name))
      )) as matched
    ) m
    where p_query is not null and s.user_id = p_user
      and m.matched > 0 and m.matched * 2 >= cardinality(q.words)
    group by s.food_name, m.matched
    order by m.matched desc, times desc
    limit 5
  )
  select jsonb_build_object(
    'yours', (
      select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'same_as', y.id,
        'name', e.name,
        'brand', f.brand,
        'source', e.source,
        'times', y.times,
        'last_logged', y.last_logged,
        'kcal', e.per_100g -> '1008',
        'protein_g', e.per_100g -> '1003',
        'amounts', a.amounts,
        'note', case when e.source in ('web', 'estimate') then left(e.assumption, 240) end
      )) order by y.matched desc, y.recency desc), '[]'::jsonb)
      from yours y
      join public.food_entries e on e.id = y.id
      left join public.foods f on f.id = e.food_id
      cross join lateral (
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'grams', t.grams, 'said', t.said, 'times', t.times, 'you_set', nullif(t.you_set, false)
        )) order by t.you_set desc, t.times desc, t.latest desc) as amounts
        from (
          select grams, count(*)::integer as times, bool_or(you_set) as you_set, max(created_at) as latest,
            (array_agg(quantity_text order by diary_date desc, created_at desc))[1] as said
          from eaten
          where eaten.food_key = y.food_key
          group by grams
          order by bool_or(you_set) desc, count(*) desc, max(created_at) desc
          limit 4
        ) t
      ) a
    ),
    'known', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'source', s.source, 'name', s.name, 'brand', s.brand, 'portions', s.portions,
        'kcal', s.per_100g -> '1008', 'protein_g', s.per_100g -> '1003', 'times', s.times
      ) order by s.matched desc, s.times desc), '[]'::jsonb)
      from saved s
    ),
    'cronometer', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', i.food_name, 'usual_amount', i.usual_amount, 'times', i.times, 'last_logged', i.last_logged
      ) order by i.matched desc, i.times desc), '[]'::jsonb)
      from imported i
    )
  )
$$;

revoke execute on function public.search_words(text) from public, anon, authenticated;
grant execute on function public.search_words(text) to service_role;
revoke execute on function public.agent_known_foods(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.agent_known_foods(uuid, text, integer) to service_role;

-- 4. Saves one input's results in a single transaction, as before. New: a saved meal's foods
-- keep their notes, and p_remember saves or forgets what a phrase means.
drop function public.agent_apply_result(uuid, uuid, public.input_status, jsonb, jsonb, jsonb, jsonb, uuid[], jsonb);
create function public.agent_apply_result(
  p_run uuid,
  p_input uuid,
  p_status public.input_status,
  p_foods jsonb,
  p_exercise jsonb,
  p_biometrics jsonb,
  p_notes jsonb,
  p_void_entries uuid[] default '{}',
  p_saved_meal jsonb default null,
  p_remember jsonb default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_input public.inputs%rowtype;
  v_save jsonb := p_saved_meal -> 'save';
  v_edit jsonb := p_saved_meal -> 'edit';
  v_saved uuid;
  v_group uuid;
  v_name text;
  v_edited uuid;
  v_next integer;
  v_entry_ids uuid[];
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

  -- Saving foods as a meal. A name already in use replaces that meal's foods, so saying it
  -- again is how a meal is redone by voice.
  if jsonb_typeof(v_save) = 'object' then
    v_name := btrim(v_save ->> 'name');
    if v_name is null or length(v_name) not between 1 and 80 then
      raise exception 'save_meal needs a name of 1 to 80 characters';
    end if;
    v_group := coalesce((v_save ->> 'group_id')::uuid, gen_random_uuid());

    insert into public.saved_meals (user_id, name) values (v_input.user_id, v_name)
    on conflict (user_id, lower(btrim(name))) do update set name = excluded.name, updated_at = now()
    returning id into v_saved;
    delete from public.saved_meal_items where meal_id = v_saved;

    insert into public.saved_meal_items (
      user_id, meal_id, position, food_id, micros_food_id, name, quantity_text, grams, per_100g, source,
      confidence, assumption
    )
    select v_input.user_id, v_saved, (e.ord - 1)::integer,
      (e.item ->> 'food_id')::uuid, (e.item ->> 'micros_food_id')::uuid, e.item ->> 'name',
      e.item ->> 'quantity_text', (e.item ->> 'grams')::numeric, e.item -> 'per_100g',
      (e.item ->> 'source')::public.food_source,
      coalesce((e.item ->> 'confidence')::public.confidence, 'high'), e.item ->> 'assumption'
    from jsonb_array_elements(coalesce(v_save -> 'items', '[]'::jsonb)) with ordinality as e(item, ord);

    -- Foods logged earlier, as in "save what I had for dinner as chicken bowl". Only entries
    -- with a per-100 g snapshot can be saved, which leaves out imported days.
    select coalesce(array_agg(fe.id order by fe.created_at, fe.id), '{}') into v_entry_ids
    from public.food_entries fe
    where fe.id in (select value::uuid from jsonb_array_elements_text(coalesce(v_save -> 'entry_ids', '[]'::jsonb)))
      and fe.user_id = v_input.user_id and fe.voided_at is null
      and fe.per_100g is not null and fe.per_100g <> '{}'::jsonb and fe.grams > 0;

    select count(*) into v_next from public.saved_meal_items where meal_id = v_saved;
    insert into public.saved_meal_items (
      user_id, meal_id, position, food_id, micros_food_id, name, quantity_text, grams, per_100g, source,
      confidence, assumption
    )
    select v_input.user_id, v_saved, v_next + (u.ord - 1)::integer, fe.food_id, fe.micros_food_id,
      fe.name, fe.quantity_text, fe.grams, fe.per_100g, fe.source, fe.confidence, fe.assumption
    from unnest(v_entry_ids) with ordinality as u(id, ord)
    join public.food_entries fe on fe.id = u.id;

    update public.food_entries
    set saved_meal_id = v_saved, group_id = v_group, group_name = v_name, group_servings = 1
    where id = any(v_entry_ids);

    if not exists (select 1 from public.saved_meal_items where meal_id = v_saved) then
      raise exception 'save_meal found no foods to save. Give it foods from this input, or entry_ids of foods already logged';
    end if;
  end if;

  -- Changing a saved meal by voice, as in "add olive oil to chicken bowl".
  if jsonb_typeof(v_edit) = 'object' then
    v_edited := (v_edit ->> 'id')::uuid;
    perform 1 from public.saved_meals where id = v_edited and user_id = v_input.user_id for update;
    if not found then
      raise exception 'saved meal % not found', v_edit ->> 'id';
    end if;

    delete from public.saved_meal_items
    where meal_id = v_edited
      and id in (select value::uuid from jsonb_array_elements_text(coalesce(v_edit -> 'remove', '[]'::jsonb)));

    update public.saved_meal_items i
    set grams = (g.value #>> '{}')::numeric, quantity_text = (g.value #>> '{}') || ' g',
      confidence = case when i.confidence = 'low' then 'medium' else i.confidence end, assumption = null
    from jsonb_each(coalesce(v_edit -> 'grams', '{}'::jsonb)) g
    where i.meal_id = v_edited and i.id = g.key::uuid;

    select coalesce(max(position) + 1, 0) into v_next from public.saved_meal_items where meal_id = v_edited;
    insert into public.saved_meal_items (
      user_id, meal_id, position, food_id, micros_food_id, name, quantity_text, grams, per_100g, source,
      confidence, assumption
    )
    select v_input.user_id, v_edited, v_next + (e.ord - 1)::integer,
      (e.item ->> 'food_id')::uuid, (e.item ->> 'micros_food_id')::uuid, e.item ->> 'name',
      e.item ->> 'quantity_text', (e.item ->> 'grams')::numeric, e.item -> 'per_100g',
      (e.item ->> 'source')::public.food_source,
      coalesce((e.item ->> 'confidence')::public.confidence, 'high'), e.item ->> 'assumption'
    from jsonb_array_elements(coalesce(v_edit -> 'add', '[]'::jsonb)) with ordinality as e(item, ord);

    update public.saved_meals
    set name = coalesce(nullif(btrim(v_edit ->> 'name'), ''), name), updated_at = now()
    where id = v_edited;

    if not exists (select 1 from public.saved_meal_items where meal_id = v_edited) then
      raise exception 'that would leave the meal with no foods. They can delete it in the app instead';
    end if;
  end if;

  insert into public.food_entries (
    id, user_id, input_id, run_id, food_id, micros_food_id, name, diary_date, eaten_at, meal,
    quantity_text, grams, per_100g, nutrients, kcal, protein_g, carbs_g, fat_g, fiber_g, source,
    confidence, assumption, reasoning, saved_meal_id, group_id, group_name, group_servings
  )
  select
    coalesce(r.id, gen_random_uuid()), v_input.user_id, p_input, p_run, r.food_id, r.micros_food_id, r.name,
    coalesce(r.diary_date, v_input.local_date), r.eaten_at, coalesce(r.meal, 'other'),
    r.quantity_text, r.grams, r.per_100g, r.nutrients, r.kcal, r.protein_g, r.carbs_g, r.fat_g,
    r.fiber_g, r.source, r.confidence, r.assumption, r.reasoning,
    -- A saved meal's foods name it. Foods just saved as a meal get the new meal's id.
    case
      when r.saved_meal_id is not null then (
        select m.id from public.saved_meals m where m.id = r.saved_meal_id and m.user_id = v_input.user_id
      )
      when r.group_id = v_group then v_saved
    end,
    r.group_id, r.group_name, r.group_servings
  from jsonb_to_recordset(p_foods) as r(
    id uuid, food_id uuid, micros_food_id uuid, name text, diary_date date, eaten_at timestamptz,
    meal public.meal, quantity_text text, grams numeric, per_100g jsonb, nutrients jsonb,
    kcal numeric, protein_g numeric, carbs_g numeric, fat_g numeric, fiber_g numeric,
    source public.food_source, confidence public.confidence, assumption text, reasoning text,
    saved_meal_id uuid, group_id uuid, group_name text, group_servings numeric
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

  -- What they said a phrase always means. Saying it again replaces it.
  if jsonb_typeof(p_remember) = 'array' then
    delete from public.food_aliases a
    using jsonb_to_recordset(p_remember) as r(phrase text, forget boolean)
    where a.user_id = v_input.user_id and r.forget and lower(a.phrase) = lower(btrim(r.phrase));

    if exists (
      select 1 from jsonb_to_recordset(p_remember) as r(entry_id uuid)
      where r.entry_id is not null and not exists (
        select 1 from public.food_entries fe
        where fe.id = r.entry_id and fe.user_id = v_input.user_id and fe.per_100g is not null
      )
    ) then
      raise exception 'remember points at an entry that is not theirs';
    end if;

    insert into public.food_aliases (user_id, phrase, food_id, entry_id, default_grams, note, learned_from)
    select v_input.user_id, btrim(r.phrase), r.food_id, r.entry_id, r.default_grams, nullif(btrim(r.note), ''), 'manual'
    from jsonb_to_recordset(p_remember) as r(
      phrase text, food_id uuid, entry_id uuid, default_grams numeric, note text, forget boolean
    )
    where not coalesce(r.forget, false)
    on conflict (user_id, lower(phrase)) do update set
      phrase = excluded.phrase, food_id = excluded.food_id, entry_id = excluded.entry_id,
      default_grams = excluded.default_grams, note = excluded.note, learned_from = excluded.learned_from,
      created_at = now();
  end if;

  update public.inputs set status = p_status, processed_at = now(), error = null where id = p_input;
  update public.agent_runs set inputs_done = inputs_done + 1 where id = p_run;
end $$;

revoke execute on function public.agent_apply_result(uuid, uuid, public.input_status, jsonb, jsonb, jsonb, jsonb, uuid[], jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.agent_apply_result(uuid, uuid, public.input_status, jsonb, jsonb, jsonb, jsonb, uuid[], jsonb, jsonb) to service_role;
