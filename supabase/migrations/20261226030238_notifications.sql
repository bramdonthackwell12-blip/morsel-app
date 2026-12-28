-- Phone notifications, only two kinds: one in the evening when the day looks short of food, and
-- one when a log has been stuck for hours. SQL decides, the notify function sends.

-- One row per phone that turned them on.
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) between 80 and 100),
  auth text not null check (length(auth) between 16 and 40),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "owner manages" on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.push_subscriptions from anon;

-- Every notification, sent or not. The key keeps each one to a single time: the evening's date,
-- or the log that's stuck.
create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('evening', 'stuck')),
  key text not null,
  title text not null,
  body text not null,
  url text not null default '/',
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  tries integer not null default 0,
  error text,
  unique (user_id, kind, key)
);
alter table public.alerts enable row level security;
create policy "owner reads" on public.alerts for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.alerts from anon;
revoke insert, update, delete, truncate on public.alerts from authenticated;

-- Writes the notifications that are due. p_now is only there so tests can pick the time.
--
-- Evening: from 10 pm to 11:45, once a day, if the day has under 60% of its calorie target and
-- nothing is waiting to be read. That's the rule averages use for an unfinished day.
-- Stuck: a log that failed, or has waited 3 hours. At most one in 20 hours, and only from 8 am to
-- 11 pm.
create function public.queue_alerts(p_now timestamptz default now()) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.alerts (user_id, kind, key, title, body, url, created_at)
  select u.user_id, 'evening', u.today::text, 'Anything missing today?',
    case when d.meals is null then 'Nothing is logged yet. Tap to say what you ate.'
      else 'So far: ' || d.meals || '. Tap to add the rest.' end,
    '/?log=1', p_now
  from (
    select p.user_id, l.local::date as today, l.local::time as clock
    from public.profile p
    cross join lateral (select p_now at time zone p.timezone as local) l
    where exists (select 1 from public.push_subscriptions s where s.user_id = p.user_id)
  ) u
  cross join lateral (
    select coalesce(sum(f.kcal), 0) as kcal, (
      select string_agg(m.label, ', ' order by m.meal) from (
        select distinct g.meal, case g.meal when 'snack' then 'a snack' when 'other' then 'something else' else g.meal::text end as label
        from public.food_entries g
        where g.user_id = u.user_id and g.diary_date = u.today and g.voided_at is null
      ) m
    ) as meals
    from public.food_entries f
    where f.user_id = u.user_id and f.diary_date = u.today and f.voided_at is null
  ) d
  left join lateral (
    select coalesce(tg.min_amount, tg.max_amount) as kcal
    from public.targets tg
    where tg.user_id = u.user_id and tg.nutrient_id = 1008 and tg.effective_from <= u.today
    order by tg.effective_from desc
    limit 1
  ) t on true
  where u.clock >= '22:00' and u.clock < '23:45'
    and (d.meals is null or d.kcal < 0.6 * t.kcal)
    and not exists (
      select 1 from public.inputs i where i.user_id = u.user_id and i.status in ('pending', 'processing')
    )
    and not exists (
      select 1 from public.day_status s where s.user_id = u.user_id and s.diary_date = u.today and s.finished
    )
  on conflict (user_id, kind, key) do nothing;

  insert into public.alerts (user_id, kind, key, title, body, created_at)
  select distinct on (i.user_id) i.user_id, 'stuck', i.id::text,
    case when i.status = 'failed' then 'One log couldn''t be read' else 'A log is still waiting' end,
    case when i.status = 'failed' then 'Your words are saved. Tap to fix it or try again.'
      else 'Claude hasn''t been able to read it. It''s saved, and Morsel keeps trying. If this lasts, check your Claude subscription.' end,
    p_now
  from public.inputs i
  join public.profile p on p.user_id = i.user_id
  where (i.status in ('pending', 'processing') and i.received_at < p_now - interval '3 hours'
      or i.status = 'failed' and i.received_at > p_now - interval '3 days')
    and (p_now at time zone p.timezone)::time between '08:00' and '23:00'
    and exists (select 1 from public.push_subscriptions s where s.user_id = i.user_id)
    and not exists (
      select 1 from public.alerts a
      where a.user_id = i.user_id and a.kind = 'stuck' and a.created_at > p_now - interval '20 hours'
    )
    and not exists (
      select 1 from public.alerts a where a.user_id = i.user_id and a.kind = 'stuck' and a.key = i.id::text
    )
  order by i.user_id, i.received_at
  on conflict (user_id, kind, key) do nothing;
end $$;

-- Runs from Cron every 5 minutes, apart from dispatch, so trouble here can't hold up a log.
-- An unsent one is tried 3 times within the hour, then left.
create function public.notify_tick() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.queue_alerts();
  if exists (
    select 1 from public.alerts where sent_at is null and tries < 3 and created_at > now() - interval '1 hour'
  ) then
    perform net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/notify',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'dispatch_secret')
      ),
      body := '{"op": "send"}'::jsonb,
      timeout_milliseconds := 15000
    );
  end if;
end $$;

-- The key that signs notifications, so Apple knows they're from Morsel. The notify function makes
-- it once and it stays in Vault. If two requests make one at the same time, the first is kept.
create function public.push_key(p_new text default null) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  perform pg_advisory_xact_lock(hashtext('morsel-push-key'));
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'push_key';
  if v_key is null and p_new is not null then
    perform vault.create_secret(p_new, 'push_key', 'Signs Morsel notifications');
    v_key := p_new;
  end if;
  return v_key;
end $$;

revoke execute on function public.queue_alerts(timestamptz) from public, anon, authenticated;
revoke execute on function public.notify_tick() from public, anon, authenticated;
revoke execute on function public.push_key(text) from public, anon, authenticated;
grant execute on function public.queue_alerts(timestamptz) to service_role;
grant execute on function public.notify_tick() to service_role;
grant execute on function public.push_key(text) to service_role;

select cron.schedule('morsel-notify', '*/5 * * * *', 'select public.notify_tick()');
