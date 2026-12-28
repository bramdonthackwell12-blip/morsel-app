-- Cronometer history. Its export has no per-food nutrients, so each imported day is one
-- food_entries row holding that day's totals, and these rows only list what was eaten.
create table public.imported_servings (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  diary_date date not null,
  position integer not null,
  food_name text not null,
  amount text,
  category text,
  primary key (user_id, diary_date, position)
);
alter table public.imported_servings enable row level security;
revoke all on public.imported_servings from anon;
create policy "owner reads" on public.imported_servings for select to authenticated using (user_id = auth.uid());

-- Imported days carry Cronometer's own net carbs, which also subtracts sugar alcohols, so a
-- stored 9001 wins over carbs minus fiber. 9001 is skipped in the per-key sum so it can't
-- count twice.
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
    select count(distinct e.diary_date) as days, count(*) as total from e
  ),
  per as (
    select kv.key::integer as nutrient_id, sum(kv.value::numeric) as total, count(*) as with_data
    from e
    cross join lateral jsonb_each_text(e.nutrients) kv
    where kv.value is not null and kv.key <> '9001'
    group by 1
    union all
    select 9001,
      sum(coalesce(
        (e.nutrients ->> '9001')::numeric,
        (e.nutrients ->> '1005')::numeric - coalesce((e.nutrients ->> '1079')::numeric, 0)
      )),
      count(*)
    from e
    where e.nutrients ->> '9001' is not null or e.nutrients ->> '1005' is not null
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
        then coalesce(
          (f.nutrients ->> '9001')::numeric,
          (f.nutrients ->> '1005')::numeric - coalesce((f.nutrients ->> '1079')::numeric, 0)
        )
        else (f.nutrients ->> p_nutrient::text)::numeric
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
