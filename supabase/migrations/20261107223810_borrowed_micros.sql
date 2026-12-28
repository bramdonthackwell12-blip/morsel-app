-- Published label and menu numbers rarely list vitamins and minerals. Those gaps are filled
-- from the closest plain USDA food, and this records which one, so the app can say so.
alter table public.food_entries
  add column micros_food_id uuid references public.foods (id) on delete set null;

create or replace function public.agent_apply_result(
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
    user_id, input_id, run_id, food_id, micros_food_id, name, diary_date, eaten_at, meal,
    quantity_text, grams, per_100g, nutrients, kcal, protein_g, carbs_g, fat_g, fiber_g, source,
    confidence, assumption, reasoning
  )
  select
    v_input.user_id, p_input, p_run, r.food_id, r.micros_food_id, r.name,
    coalesce(r.diary_date, v_input.local_date), r.eaten_at, coalesce(r.meal, 'other'),
    r.quantity_text, r.grams, r.per_100g, r.nutrients, r.kcal, r.protein_g, r.carbs_g, r.fat_g,
    r.fiber_g, r.source, r.confidence, r.assumption, r.reasoning
  from jsonb_to_recordset(p_foods) as r(
    food_id uuid, micros_food_id uuid, name text, diary_date date, eaten_at timestamptz,
    meal public.meal, quantity_text text, grams numeric, per_100g jsonb, nutrients jsonb,
    kcal numeric, protein_g numeric, carbs_g numeric, fat_g numeric, fiber_g numeric,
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
