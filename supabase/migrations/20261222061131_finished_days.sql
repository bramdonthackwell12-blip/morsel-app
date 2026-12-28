-- Finished days. A day with a missed meal used to count as a day of eating less, which pulled
-- every average down. You say when a day is done, and averages use only those days.

create table public.day_status (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  diary_date date not null,
  finished boolean not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, diary_date)
);
create trigger day_status_touch before update on public.day_status
  for each row execute function public.touch_updated_at();

alter table public.day_status enable row level security;
create policy "owner manages" on public.day_status for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.day_status from anon;
grant select, insert, update, delete on public.day_status to authenticated;

-- Every day with food on it, and whether it's finished. An imported Cronometer day counts as
-- finished unless you say otherwise. A Morsel day counts once you mark it.
create function public.logged_days(p_start date, p_end date)
returns table (diary_date date, finished boolean)
language sql stable security invoker set search_path = ''
as $$
  select f.diary_date, coalesce(s.finished, bool_or(f.source = 'import'))
  from public.food_entries f
  left join public.day_status s on s.user_id = f.user_id and s.diary_date = f.diary_date
  where f.voided_at is null and f.diary_date between p_start and p_end
  group by f.diary_date, s.finished
$$;

-- The days an average covers: the finished ones. A range with none falls back to every logged
-- day, and the app says so. A single day is always itself.
create function public.averaged_days(p_start date, p_end date)
returns table (diary_date date)
language sql stable security invoker set search_path = ''
as $$
  select d.diary_date
  from (
    select l.diary_date, l.finished, bool_or(l.finished) over () as any_finished
    from public.logged_days(p_start, p_end) l
  ) d
  where p_start = p_end or d.finished or not d.any_finished
$$;

-- Each period averages its finished days, or its logged days when none are finished.
-- finished_days says which one it was.
drop function public.range_totals(date, date, text);
create function public.range_totals(p_start date, p_end date, p_bucket text default 'day')
returns table (
  bucket date,
  logged_days integer,
  finished_days integer,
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
    select
      date_trunc(p_bucket, l.diary_date::timestamp)::date as bucket, l.diary_date, l.finished,
      bool_or(l.finished) over (partition by date_trunc(p_bucket, l.diary_date::timestamp)) as any_finished
    from public.logged_days(p_start, p_end) l
    where p_bucket in ('day', 'week', 'month', 'year')
  ),
  eaten as (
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
    d.bucket,
    count(*)::integer,
    (count(*) filter (where d.finished))::integer,
    round(avg(e.kcal) filter (where d.finished or not d.any_finished), 1),
    round(avg(e.protein_g) filter (where d.finished or not d.any_finished), 1),
    round(avg(e.carbs_g) filter (where d.finished or not d.any_finished), 1),
    round(avg(e.fat_g) filter (where d.finished or not d.any_finished), 1),
    round(avg(e.fiber_g) filter (where d.finished or not d.any_finished), 1),
    round(avg(b.kcal_burned) filter (where d.finished or not d.any_finished), 1)
  from days d
  join eaten e on e.diary_date = d.diary_date
  left join burned b on b.diary_date = d.diary_date
  group by d.bucket
  order by d.bucket
$$;

-- The nutrient averages, and the foods behind them, use the same days.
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
    where f.voided_at is null and f.diary_date in (select a.diary_date from public.averaged_days(p_start, p_end) a)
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
    where f.voided_at is null and f.diary_date in (select a.diary_date from public.averaged_days(p_start, p_end) a)
  )
  select a.name, round(sum(a.amount), 3), count(*)::integer
  from amounts a
  where a.amount is not null
  group by a.name
  order by 2 desc
  limit p_limit
$$;

revoke execute on function public.logged_days(date, date) from public, anon;
grant execute on function public.logged_days(date, date) to authenticated;
revoke execute on function public.averaged_days(date, date) from public, anon;
grant execute on function public.averaged_days(date, date) to authenticated;
revoke execute on function public.range_totals(date, date, text) from public, anon;
grant execute on function public.range_totals(date, date, text) to authenticated;
