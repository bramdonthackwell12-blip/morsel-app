-- Changing an entry's amount. Scales from the per-100 g snapshot when there is one, and
-- proportionally from the current totals when not, rounding like nutrition.ts. Runs as the
-- signed-in user, so row-level security decides whose entries it can touch.
create function public.edit_entry_grams(p_entry uuid, p_grams numeric)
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
  values (p_entry, 'grams', to_jsonb(e.grams), to_jsonb(p_grams));

  update public.food_entries set
    grams = p_grams,
    nutrients = scaled,
    kcal = (scaled ->> '1008')::numeric,
    protein_g = (scaled ->> '1003')::numeric,
    carbs_g = (scaled ->> '1005')::numeric,
    fat_g = (scaled ->> '1004')::numeric,
    fiber_g = (scaled ->> '1079')::numeric,
    quantity_text = p_grams::text || ' g',
    manually_edited = true
  where id = p_entry;
end $$;

revoke execute on function public.edit_entry_grams(uuid, numeric) from public, anon;
grant execute on function public.edit_entry_grams(uuid, numeric) to authenticated;
