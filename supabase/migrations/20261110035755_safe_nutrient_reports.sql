-- The reports read every key in an entry's nutrients as a nutrient ID. One stray key such as
-- "sodium", or a value that isn't a number, used to fail the whole report, which blanked
-- Today, Nutrients and the entry sheet for every range holding that entry. Both are now
-- skipped, and agent-api refuses them before they're saved.
alter table public.food_entries
  add constraint food_entries_nutrients_is_object check (jsonb_typeof(nutrients) = 'object');

-- One nutrient's amount, or null when it's missing or isn't a number.
create function public.nutrient_amount(p_nutrients jsonb, p_id text) returns numeric
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p_nutrients -> p_id) = 'number' then (p_nutrients ->> p_id)::numeric end
$$;

revoke execute on function public.nutrient_amount(jsonb, text) from public, anon;
grant execute on function public.nutrient_amount(jsonb, text) to authenticated, service_role;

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
    select kv.key::integer as nutrient_id, sum((kv.value #>> '{}')::numeric) as total, count(*) as with_data
    from e
    cross join lateral jsonb_each(e.nutrients) kv
    where jsonb_typeof(kv.value) = 'number' and kv.key ~ '^[0-9]{1,9}$' and kv.key <> '9001'
    group by 1
    union all
    select 9001,
      sum(coalesce(
        public.nutrient_amount(e.nutrients, '9001'),
        public.nutrient_amount(e.nutrients, '1005') - coalesce(public.nutrient_amount(e.nutrients, '1079'), 0)
      )),
      count(*)
    from e
    where public.nutrient_amount(e.nutrients, '9001') is not null
      or public.nutrient_amount(e.nutrients, '1005') is not null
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
          public.nutrient_amount(f.nutrients, '9001'),
          public.nutrient_amount(f.nutrients, '1005') - coalesce(public.nutrient_amount(f.nutrients, '1079'), 0)
        )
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
