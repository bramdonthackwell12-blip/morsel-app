-- Saved meals: a name for foods you eat together, such as "chicken bowl", so they can be
-- logged again by name or with one tap. Logging one copies its foods into the diary as
-- ordinary entries grouped under its name, so every report keeps working unchanged.

create table public.saved_meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index saved_meals_name_idx on public.saved_meals (user_id, lower(btrim(name)));
create trigger saved_meals_touch before update on public.saved_meals
  for each row execute function public.touch_updated_at();

-- Each food keeps its own per-100 g snapshot, like a diary entry, so a meal logs the same
-- numbers every time, even if the food database changes.
create table public.saved_meal_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  meal_id uuid not null references public.saved_meals (id) on delete cascade,
  position integer not null default 0,
  food_id uuid references public.foods (id) on delete set null,
  micros_food_id uuid references public.foods (id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 200),
  quantity_text text,
  grams numeric not null check (grams > 0 and grams <= 5000),
  per_100g jsonb not null check (jsonb_typeof(per_100g) = 'object'),
  source public.food_source not null,
  created_at timestamptz not null default now()
);
create index saved_meal_items_meal_idx on public.saved_meal_items (meal_id, position);

-- A logged meal's entries share a group_id. They keep the meal's name and servings as they
-- were then, so renaming or deleting the meal later leaves the diary as it was.
alter table public.food_entries
  add column saved_meal_id uuid references public.saved_meals (id) on delete set null,
  add column group_id uuid,
  add column group_name text,
  add column group_servings numeric check (group_servings > 0);
create index food_entries_group_idx on public.food_entries (group_id) where group_id is not null;

alter table public.saved_meals enable row level security;
alter table public.saved_meal_items enable row level security;
create policy "owner manages" on public.saved_meals for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner manages" on public.saved_meal_items for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.saved_meals m where m.id = meal_id and m.user_id = (select auth.uid()))
  );

-- Scales a per-100 g map to an amount, rounding like nutrition.ts. Unknown stays unknown.
create function public.scale_nutrients(p_per_100g jsonb, p_grams numeric)
returns jsonb
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(kv.key, case
      when jsonb_typeof(kv.value) = 'number' then to_jsonb(round((kv.value #>> '{}')::numeric * p_grams / 100, 3))
      else 'null'::jsonb
    end), '{}'::jsonb)
  from jsonb_each(p_per_100g) kv
$$;

-- The app's Log it button: copies a saved meal into the diary without waiting for Claude.
-- Runs as the signed-in user, so row-level security decides which meals it can read.
create function public.log_saved_meal(p_meal uuid, p_date date, p_slot public.meal, p_servings numeric default 1)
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
    kcal, protein_g, carbs_g, fat_g, fiber_g, source, confidence, reasoning,
    saved_meal_id, group_id, group_name, group_servings
  )
  select
    i.food_id, i.micros_food_id, i.name, p_date, p_slot,
    case when p_servings = 1 then i.quantity_text end,
    s.grams, i.per_100g, s.nutrients,
    (s.nutrients ->> '1008')::numeric, (s.nutrients ->> '1003')::numeric,
    (s.nutrients ->> '1005')::numeric, (s.nutrients ->> '1004')::numeric,
    (s.nutrients ->> '1079')::numeric,
    i.source, 'high', 'From your saved meal ' || v_meal.name,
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

-- Deleting a logged meal from the diary, all its foods at once. A soft delete, like one entry.
create function public.delete_entry_group(p_group uuid)
returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.corrections (entry_id, field, old_value)
  select id, 'deleted', jsonb_build_object('name', name, 'grams', grams, 'kcal', kcal, 'group', group_name)
  from public.food_entries
  where group_id = p_group and voided_at is null;

  update public.food_entries set voided_at = now(), manually_edited = true
  where group_id = p_group and voided_at is null;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise exception 'nothing left to delete';
  end if;
  return v_count;
end $$;

-- Saves one input's results in a single transaction. Amounts arrive already calculated by
-- agent-api. p_saved_meal saves foods as a meal, or changes one, when the input asks to.
drop function public.agent_apply_result(uuid, uuid, public.input_status, jsonb, jsonb, jsonb, jsonb, uuid[]);
create function public.agent_apply_result(
  p_run uuid,
  p_input uuid,
  p_status public.input_status,
  p_foods jsonb,
  p_exercise jsonb,
  p_biometrics jsonb,
  p_notes jsonb,
  p_void_entries uuid[] default '{}',
  p_saved_meal jsonb default null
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
      user_id, meal_id, position, food_id, micros_food_id, name, quantity_text, grams, per_100g, source
    )
    select v_input.user_id, v_saved, (e.ord - 1)::integer,
      (e.item ->> 'food_id')::uuid, (e.item ->> 'micros_food_id')::uuid, e.item ->> 'name',
      e.item ->> 'quantity_text', (e.item ->> 'grams')::numeric, e.item -> 'per_100g',
      (e.item ->> 'source')::public.food_source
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
      user_id, meal_id, position, food_id, micros_food_id, name, quantity_text, grams, per_100g, source
    )
    select v_input.user_id, v_saved, v_next + (u.ord - 1)::integer, fe.food_id, fe.micros_food_id,
      fe.name, fe.quantity_text, fe.grams, fe.per_100g, fe.source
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
    set grams = (g.value #>> '{}')::numeric, quantity_text = (g.value #>> '{}') || ' g'
    from jsonb_each(coalesce(v_edit -> 'grams', '{}'::jsonb)) g
    where i.meal_id = v_edited and i.id = g.key::uuid;

    select coalesce(max(position) + 1, 0) into v_next from public.saved_meal_items where meal_id = v_edited;
    insert into public.saved_meal_items (
      user_id, meal_id, position, food_id, micros_food_id, name, quantity_text, grams, per_100g, source
    )
    select v_input.user_id, v_edited, v_next + (e.ord - 1)::integer,
      (e.item ->> 'food_id')::uuid, (e.item ->> 'micros_food_id')::uuid, e.item ->> 'name',
      e.item ->> 'quantity_text', (e.item ->> 'grams')::numeric, e.item -> 'per_100g',
      (e.item ->> 'source')::public.food_source
    from jsonb_array_elements(coalesce(v_edit -> 'add', '[]'::jsonb)) with ordinality as e(item, ord);

    update public.saved_meals
    set name = coalesce(nullif(btrim(v_edit ->> 'name'), ''), name), updated_at = now()
    where id = v_edited;

    if not exists (select 1 from public.saved_meal_items where meal_id = v_edited) then
      raise exception 'that would leave the meal with no foods. They can delete it in the app instead';
    end if;
  end if;

  insert into public.food_entries (
    user_id, input_id, run_id, food_id, micros_food_id, name, diary_date, eaten_at, meal,
    quantity_text, grams, per_100g, nutrients, kcal, protein_g, carbs_g, fat_g, fiber_g, source,
    confidence, assumption, reasoning, saved_meal_id, group_id, group_name, group_servings
  )
  select
    v_input.user_id, p_input, p_run, r.food_id, r.micros_food_id, r.name,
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
    food_id uuid, micros_food_id uuid, name text, diary_date date, eaten_at timestamptz,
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

  update public.inputs set status = p_status, processed_at = now(), error = null where id = p_input;
  update public.agent_runs set inputs_done = inputs_done + 1 where id = p_run;
end $$;

revoke execute on function public.agent_apply_result(uuid, uuid, public.input_status, jsonb, jsonb, jsonb, jsonb, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.agent_apply_result(uuid, uuid, public.input_status, jsonb, jsonb, jsonb, jsonb, uuid[], jsonb) to service_role;

revoke execute on function public.scale_nutrients(jsonb, numeric) from public, anon;
grant execute on function public.scale_nutrients(jsonb, numeric) to authenticated, service_role;
revoke execute on function public.log_saved_meal(uuid, date, public.meal, numeric) from public, anon;
grant execute on function public.log_saved_meal(uuid, date, public.meal, numeric) to authenticated;
revoke execute on function public.delete_entry_group(uuid) from public, anon;
grant execute on function public.delete_entry_group(uuid) to authenticated;
