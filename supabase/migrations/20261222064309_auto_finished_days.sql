-- The app decides which days are finished, so there's nothing to remember to tap. A day counts
-- once it's over (4 am) and has at least 60% of that day's calorie target on it. With no calorie
-- target, every day that's over counts. A mark in day_status still wins.
--
-- A fully logged day rarely falls below 60%. It's worked out on every read, so adding a missed meal
-- later brings its day back in.
create or replace function public.logged_days(p_start date, p_end date)
returns table (diary_date date, finished boolean)
language sql stable security invoker set search_path = ''
as $$
  select d.diary_date,
    coalesce(s.finished, d.diary_date < d.today and (t.kcal is null or d.kcal >= 0.6 * t.kcal))
  from (
    select f.user_id, f.diary_date, coalesce(sum(f.kcal), 0) as kcal,
      (now() at time zone coalesce(
        (select p.timezone from public.profile p where p.user_id = f.user_id), 'America/Los_Angeles'
      ) - interval '4 hours')::date as today
    from public.food_entries f
    where f.voided_at is null and f.diary_date between p_start and p_end
    group by f.user_id, f.diary_date
  ) d
  left join public.day_status s on s.user_id = d.user_id and s.diary_date = d.diary_date
  left join lateral (
    select coalesce(tg.min_amount, tg.max_amount) as kcal
    from public.targets tg
    where tg.user_id = d.user_id and tg.nutrient_id = 1008 and tg.effective_from <= d.diary_date
    order by tg.effective_from desc
    limit 1
  ) t on true
$$;
