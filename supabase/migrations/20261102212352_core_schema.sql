create type public.input_status as enum ('pending', 'processing', 'done', 'review', 'failed', 'cancelled');
create type public.input_source as enum ('app_text', 'app_voice', 'shortcut');
create type public.confidence as enum ('high', 'medium', 'low');
create type public.food_source as enum ('usda', 'off', 'web', 'estimate', 'custom', 'import');
create type public.meal as enum ('breakfast', 'lunch', 'dinner', 'snack', 'other');
create type public.run_status as enum ('starting', 'running', 'done', 'failed', 'stale');

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Run tokens are short-lived, so tokens can now expire.
alter table public.api_tokens add column expires_at timestamptz;

create table public.profile (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  timezone text not null default 'America/Los_Angeles',
  sex text check (sex in ('male', 'female')),
  birthdate date,
  height_cm numeric check (height_cm > 0),
  activity_factor numeric not null default 1.2 check (activity_factor between 1 and 2.5),
  goal text,
  updated_at timestamptz not null default now()
);
create trigger profile_touch before update on public.profile
  for each row execute function public.touch_updated_at();

create table public.nutrients (
  id integer primary key,
  name text not null,
  unit text not null,
  category text not null check (category in ('general', 'carbohydrates', 'lipids', 'protein', 'vitamins', 'minerals')),
  sort_order integer not null,
  default_min numeric,
  default_max numeric
);

create table public.targets (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nutrient_id integer not null references public.nutrients (id),
  effective_from date not null,
  min_amount numeric,
  max_amount numeric,
  primary key (user_id, nutrient_id, effective_from)
);

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('process-inbox', 'weekly-review')),
  status public.run_status not null default 'starting',
  fired_by text not null check (fired_by in ('cron', 'manual')),
  session_url text,
  inputs_claimed integer not null default 0,
  inputs_done integer not null default 0,
  inputs_failed integer not null default 0,
  summary text,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index agent_runs_started_idx on public.agent_runs (started_at desc);

create table public.inputs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  raw_text text not null check (char_length(raw_text) between 1 and 5000),
  source public.input_source not null,
  status public.input_status not null default 'pending',
  local_date date not null,
  local_time time,
  tz text not null,
  logged_at timestamptz not null default now(),
  attempts integer not null default 0,
  claimed_by uuid references public.agent_runs (id) on delete set null,
  claimed_at timestamptz,
  processed_at timestamptz,
  error text,
  corrects_input_id uuid references public.inputs (id) on delete set null
);
create index inputs_status_idx on public.inputs (status, logged_at);
create index inputs_user_date_idx on public.inputs (user_id, local_date desc);

create table public.foods (
  id uuid primary key default gen_random_uuid(),
  source public.food_source not null,
  source_id text,
  name text not null,
  brand text,
  per_100g jsonb not null,
  portions jsonb not null default '[]',
  micro_source text,
  fetched_at timestamptz not null default now(),
  unique (source, source_id)
);
create index foods_name_idx on public.foods using gin (to_tsvector('english', name));

create table public.food_aliases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  phrase text not null,
  food_id uuid not null references public.foods (id) on delete cascade,
  default_grams numeric check (default_grams > 0),
  learned_from text not null default 'manual' check (learned_from in ('manual', 'correction', 'import')),
  created_at timestamptz not null default now()
);
create unique index food_aliases_phrase_idx on public.food_aliases (user_id, lower(phrase));

create table public.food_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  input_id uuid references public.inputs (id) on delete set null,
  run_id uuid references public.agent_runs (id) on delete set null,
  food_id uuid references public.foods (id) on delete set null,
  name text not null,
  diary_date date not null,
  eaten_at timestamptz,
  meal public.meal not null default 'other',
  quantity_text text,
  grams numeric check (grams > 0),
  per_100g jsonb,
  nutrients jsonb not null default '{}',
  kcal numeric,
  protein_g numeric,
  carbs_g numeric,
  fat_g numeric,
  fiber_g numeric,
  source public.food_source not null,
  confidence public.confidence not null default 'high',
  assumption text,
  reasoning text,
  manually_edited boolean not null default false,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index food_entries_user_date_idx on public.food_entries (user_id, diary_date) where voided_at is null;
create index food_entries_input_idx on public.food_entries (input_id);
create trigger food_entries_touch before update on public.food_entries
  for each row execute function public.touch_updated_at();

create table public.exercise_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  input_id uuid references public.inputs (id) on delete set null,
  run_id uuid references public.agent_runs (id) on delete set null,
  diary_date date not null,
  name text not null,
  duration_min numeric check (duration_min > 0),
  kcal_burned numeric check (kcal_burned >= 0),
  confidence public.confidence not null default 'medium',
  assumption text,
  voided_at timestamptz,
  created_at timestamptz not null default now()
);
create index exercise_entries_user_date_idx on public.exercise_entries (user_id, diary_date) where voided_at is null;

create table public.biometrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  input_id uuid references public.inputs (id) on delete set null,
  run_id uuid references public.agent_runs (id) on delete set null,
  diary_date date not null,
  metric text not null,
  value numeric not null,
  unit text not null,
  voided_at timestamptz,
  created_at timestamptz not null default now()
);
create index biometrics_user_date_idx on public.biometrics (user_id, metric, diary_date) where voided_at is null;

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  input_id uuid references public.inputs (id) on delete set null,
  run_id uuid references public.agent_runs (id) on delete set null,
  diary_date date not null,
  body text not null,
  voided_at timestamptz,
  created_at timestamptz not null default now()
);
create index notes_user_date_idx on public.notes (user_id, diary_date) where voided_at is null;

create table public.corrections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  entry_id uuid not null references public.food_entries (id) on delete cascade,
  field text not null,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

create table public.insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  body text not null,
  metrics jsonb not null default '{}',
  run_id uuid references public.agent_runs (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, period_start)
);

-- Row-level security. Every table is closed by default, then opened only to its owner.
alter table public.profile enable row level security;
alter table public.nutrients enable row level security;
alter table public.targets enable row level security;
alter table public.agent_runs enable row level security;
alter table public.inputs enable row level security;
alter table public.foods enable row level security;
alter table public.food_aliases enable row level security;
alter table public.food_entries enable row level security;
alter table public.exercise_entries enable row level security;
alter table public.biometrics enable row level security;
alter table public.notes enable row level security;
alter table public.corrections enable row level security;
alter table public.insights enable row level security;

create policy "owner reads" on public.profile for select to authenticated using (user_id = auth.uid());
create policy "owner adds" on public.profile for insert to authenticated with check (user_id = auth.uid());
create policy "owner edits" on public.profile for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "signed in reads" on public.nutrients for select to authenticated using (true);
create policy "signed in reads" on public.foods for select to authenticated using (true);
create policy "signed in reads" on public.agent_runs for select to authenticated using (true);

create policy "owner manages" on public.targets for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "owner manages" on public.food_aliases for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Inputs: the app can add entries, and can edit, cancel or retry only before the agent claims them.
create policy "owner reads" on public.inputs for select to authenticated using (user_id = auth.uid());
create policy "owner adds" on public.inputs for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending');
create policy "owner edits unclaimed" on public.inputs for update to authenticated
  using (user_id = auth.uid() and status in ('pending', 'failed'))
  with check (user_id = auth.uid() and status in ('pending', 'cancelled'));

-- Diary rows are never hard-deleted by the app. Removing one sets voided_at.
create policy "owner reads" on public.food_entries for select to authenticated using (user_id = auth.uid());
create policy "owner adds" on public.food_entries for insert to authenticated with check (user_id = auth.uid());
create policy "owner edits" on public.food_entries for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "owner reads" on public.exercise_entries for select to authenticated using (user_id = auth.uid());
create policy "owner adds" on public.exercise_entries for insert to authenticated with check (user_id = auth.uid());
create policy "owner edits" on public.exercise_entries for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "owner reads" on public.biometrics for select to authenticated using (user_id = auth.uid());
create policy "owner adds" on public.biometrics for insert to authenticated with check (user_id = auth.uid());
create policy "owner edits" on public.biometrics for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "owner reads" on public.notes for select to authenticated using (user_id = auth.uid());
create policy "owner adds" on public.notes for insert to authenticated with check (user_id = auth.uid());
create policy "owner edits" on public.notes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "owner reads" on public.corrections for select to authenticated using (user_id = auth.uid());
create policy "owner adds" on public.corrections for insert to authenticated with check (user_id = auth.uid());

create policy "owner reads" on public.insights for select to authenticated using (user_id = auth.uid());

revoke all on all tables in schema public from anon;
