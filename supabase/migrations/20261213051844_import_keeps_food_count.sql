-- An import without servings.csv doesn't know how many foods each day had, so it sends no
-- count and the one already saved stays.
create or replace function public.import_cronometer(p_user uuid, p_rows jsonb, p_servings jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_taken date[];
  v_conflicts date[];
  v_imported date[];
  v_servings integer := 0;
begin
  select coalesce(array_agg(distinct f.diary_date order by f.diary_date), '{}') into v_taken
  from public.food_entries f
  where f.user_id = p_user and f.source <> 'import' and f.voided_at is null
    and f.diary_date in (select r.diary_date from jsonb_populate_recordset(null::public.food_entries, p_rows) r);

  select coalesce(array_agg(distinct f.diary_date order by f.diary_date), '{}') into v_conflicts
  from public.food_entries f
  where f.user_id = p_user and f.source = 'import' and f.voided_at is null and f.diary_date = any(v_taken);

  with r as (
    select * from jsonb_populate_recordset(null::public.food_entries, p_rows)
    where diary_date <> all(v_taken)
  ),
  saved as (
    insert into public.food_entries (
      id, user_id, name, diary_date, meal, quantity_text, nutrients, kcal, protein_g, carbs_g,
      fat_g, fiber_g, source, confidence
    )
    select r.id, p_user, r.name, r.diary_date, r.meal, r.quantity_text, r.nutrients, r.kcal,
      r.protein_g, r.carbs_g, r.fat_g, r.fiber_g, 'import', 'high'
    from r
    on conflict (id) do update set
      nutrients = excluded.nutrients,
      quantity_text = coalesce(excluded.quantity_text, public.food_entries.quantity_text),
      kcal = excluded.kcal,
      protein_g = excluded.protein_g,
      carbs_g = excluded.carbs_g,
      fat_g = excluded.fat_g,
      fiber_g = excluded.fiber_g
    returning diary_date
  )
  select coalesce(array_agg(saved.diary_date order by saved.diary_date), '{}') into v_imported from saved;

  if p_servings is not null and jsonb_typeof(p_servings) = 'array' then
    delete from public.imported_servings s
    where s.user_id = p_user and s.diary_date = any(v_imported);

    insert into public.imported_servings (user_id, diary_date, position, food_name, amount, category)
    select p_user, s.diary_date, s.position, left(s.food_name, 300), left(s.amount, 200), left(s.category, 200)
    from jsonb_populate_recordset(null::public.imported_servings, p_servings) s
    where s.diary_date = any(v_imported);
    get diagnostics v_servings = row_count;
  end if;

  return jsonb_build_object(
    'imported_days', cardinality(v_imported),
    'kept_days', to_jsonb(v_taken),
    'conflicts', to_jsonb(v_conflicts),
    'servings', v_servings,
    'servings_kept', p_servings is null
  );
end $$;
