-- Every report runs as the signed-in user, so row-level security applies to all of them.
create view public.daily_totals with (security_invoker = true) as
select
  f.user_id,
  f.diary_date,
  count(*)::integer as entries,
  round(sum(f.kcal), 1) as kcal,
  round(sum(f.protein_g), 1) as protein_g,
  round(sum(f.carbs_g), 1) as carbs_g,
  round(sum(f.fat_g), 1) as fat_g,
  round(sum(f.fiber_g), 1) as fiber_g
from public.food_entries f
where f.voided_at is null
group by f.user_id, f.diary_date;

-- Averages use logged days only, so an unlogged day can't drag a trend down.
create function public.range_totals(p_start date, p_end date, p_bucket text default 'day')
returns table (
  bucket date,
  logged_days integer,
  kcal numeric,
  protein_g numeric,
  carbs_g numeric,
  fat_g numeric,
  fiber_g numeric,
  kcal_burned numeric
)
language sql stable security invoker set search_path = ''
as $$
  with days as (
    select e.diary_date,
      sum(e.kcal) as kcal,
      sum(e.protein_g) as protein_g,
      sum(e.carbs_g) as carbs_g,
      sum(e.fat_g) as fat_g,
      sum(e.fiber_g) as fiber_g
    from public.food_entries e
    where e.voided_at is null and e.diary_date between p_start and p_end
    group by e.diary_date
  ),
  burned as (
    select x.diary_date, sum(x.kcal_burned) as kcal_burned
    from public.exercise_entries x
    where x.voided_at is null and x.diary_date between p_start and p_end
    group by x.diary_date
  )
  select
    date_trunc(p_bucket, d.diary_date::timestamp)::date,
    count(*)::integer,
    round(avg(d.kcal), 1),
    round(avg(d.protein_g), 1),
    round(avg(d.carbs_g), 1),
    round(avg(d.fat_g), 1),
    round(avg(d.fiber_g), 1),
    round(avg(b.kcal_burned), 1)
  from days d
  left join burned b on b.diary_date = d.diary_date
  where p_bucket in ('day', 'week', 'month', 'year')
  group by 1
  order by 1
$$;

-- entries_with_data against entries_total is the coverage shown beside each nutrient.
create function public.nutrient_report(p_start date, p_end date)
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
    select count(distinct e.diary_date) as days, count(*) as total from e
  ),
  per as (
    select kv.key::integer as nutrient_id, sum(kv.value::numeric) as total, count(*) as with_data
    from e
    cross join lateral jsonb_each_text(e.nutrients) kv
    where kv.value is not null
    group by 1
  )
  select
    n.id,
    n.name,
    n.unit,
    n.category,
    n.sort_order,
    round(per.total / nullif(logged.days, 0), 3),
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

create function public.nutrient_contributors(
  p_nutrient integer,
  p_start date,
  p_end date,
  p_limit integer default 10
)
returns table (food_name text, amount numeric, entries integer)
language sql stable security invoker set search_path = ''
as $$
  select
    f.name,
    round(sum((f.nutrients ->> p_nutrient::text)::numeric), 3),
    count(*)::integer
  from public.food_entries f
  where f.voided_at is null
    and f.diary_date between p_start and p_end
    and f.nutrients ->> p_nutrient::text is not null
  group by f.name
  order by 2 desc
  limit p_limit
$$;

revoke execute on function public.range_totals(date, date, text) from public, anon;
revoke execute on function public.nutrient_report(date, date) from public, anon;
revoke execute on function public.nutrient_contributors(integer, date, date, integer) from public, anon;
grant execute on function public.range_totals(date, date, text) to authenticated;
grant execute on function public.nutrient_report(date, date) to authenticated;
grant execute on function public.nutrient_contributors(integer, date, date, integer) to authenticated;
revoke all on public.daily_totals from anon;
grant select on public.daily_totals to authenticated;
