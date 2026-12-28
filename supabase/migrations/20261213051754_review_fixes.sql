-- Fixes from the December review.

-- 1. Net carbs also subtract sugar alcohols and allulose, as Cronometer's own figure does, so
-- protein bars and "keto" foods no longer read high. 1086 is USDA's ID for total sugar
-- alcohols. Allulose has no USDA ID, so it takes 9002, beside net carbs' 9001.
insert into public.nutrients (id, name, unit, category, sort_order, default_min, default_max)
values
  (1086, 'Sugar Alcohols', 'g', 'carbohydrates', 85, null, null),
  (9002, 'Allulose', 'g', 'carbohydrates', 87, null, null)
on conflict (id) do nothing;

-- An entry's net carbs: an imported day's stored figure wins, otherwise carbs minus fiber,
-- sugar alcohols and allulose, each counted as none when unknown. Null when carbs are unknown.
create or replace function public.net_carbs(p_nutrients jsonb) returns numeric
language sql immutable set search_path = ''
as $$
  select coalesce(
    public.nutrient_amount(p_nutrients, '9001'),
    case when public.nutrient_amount(p_nutrients, '1005') is not null then greatest(
      public.nutrient_amount(p_nutrients, '1005')
        - coalesce(public.nutrient_amount(p_nutrients, '1079'), 0)
        - coalesce(public.nutrient_amount(p_nutrients, '1086'), 0)
        - coalesce(public.nutrient_amount(p_nutrients, '9002'), 0),
      0
    ) end
  )
$$;

revoke execute on function public.net_carbs(jsonb) from public, anon;
grant execute on function public.net_carbs(jsonb) to authenticated, service_role;

-- 2. A nutrient's daily average now divides by the days that have any value for it, not by
-- every logged day. A day whose foods list no magnesium used to count as a day of none,
-- which made magnesium look low. Coverage still shows how much is known.
create or replace function public.nutrient_report(p_start date, p_end date)
returns table (
  nutrient_id integer,
  name text,
  unit text,
  category text,
  sort_order integer,
  avg_per_day numeric,
  entries_with_data integer,
  entries_total integer,
  target_min numeric,
  target_max numeric
)
language sql stable security invoker set search_path = ''
as $$
  with e as (
    select f.diary_date, f.nutrients
    from public.food_entries f
    where f.voided_at is null and f.diary_date between p_start and p_end
  ),
  logged as (
    select count(*) as total from e
  ),
  per as (
    select kv.key::integer as nutrient_id, sum((kv.value #>> '{}')::numeric) as total,
      count(*) as with_data, count(distinct e.diary_date) as days
    from e
    cross join lateral jsonb_each(e.nutrients) kv
    where jsonb_typeof(kv.value) = 'number' and kv.key ~ '^[0-9]{1,9}$' and kv.key <> '9001'
    group by 1
    union all
    select 9001, sum(public.net_carbs(e.nutrients)), count(*), count(distinct e.diary_date)
    from e
    where public.net_carbs(e.nutrients) is not null
  )
  select
    n.id,
    n.name,
    n.unit,
    n.category,
    n.sort_order,
    round(per.total / nullif(per.days, 0), 3),
    coalesce(per.with_data, 0)::integer,
    logged.total::integer,
    case when t.found then t.min_amount else n.default_min end,
    case when t.found then t.max_amount else n.default_max end
  from public.nutrients n
  cross join logged
  left join per on per.nutrient_id = n.id
  left join lateral (
    select true as found, tg.min_amount, tg.max_amount
    from public.targets tg
    where tg.nutrient_id = n.id and tg.user_id = auth.uid() and tg.effective_from <= p_end
    order by tg.effective_from desc
    limit 1
  ) t on true
  order by n.sort_order
$$;

create or replace function public.nutrient_contributors(
  p_nutrient integer,
  p_start date,
  p_end date,
  p_limit integer default 10
)
returns table (food_name text, amount numeric, entries integer)
language sql stable security invoker set search_path = ''
as $$
  with amounts as (
    select
      f.name,
      case when p_nutrient = 9001
        then public.net_carbs(f.nutrients)
        else public.nutrient_amount(f.nutrients, p_nutrient::text)
      end as amount
    from public.food_entries f
    where f.voided_at is null and f.diary_date between p_start and p_end
  )
  select a.name, round(sum(a.amount), 3), count(*)::integer
  from amounts a
  where a.amount is not null
  group by a.name
  order by 2 desc
  limit p_limit
$$;

-- 3. A run marked stale loses its token at once, rather than keeping it for the last 15 of
-- its 45 minutes.
create or replace function public.release_stale_runs() returns void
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

  delete from public.api_tokens t
  using public.agent_runs r
  where t.name = 'run:' || r.id and r.status = 'stale';

  delete from public.api_tokens where expires_at < now();
end $$;

-- 4. The Cronometer import runs as one transaction, so a failure part way leaves everything as
-- it was. Food lists are replaced only when servings are sent, so a run without servings.csv
-- keeps them. A day that's also logged in Morsel is no longer deleted: both stay, and the day
-- is reported back so you can choose.
create function public.import_cronometer(p_user uuid, p_rows jsonb, p_servings jsonb)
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
      quantity_text = excluded.quantity_text,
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

revoke execute on function public.import_cronometer(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.import_cronometer(uuid, jsonb, jsonb) to service_role;
