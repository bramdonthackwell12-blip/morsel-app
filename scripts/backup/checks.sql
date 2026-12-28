-- The restore check list. It runs on production when a backup is taken, and again on the
-- restored copy, and the two outputs must match line for line. docs/restore.md explains it.
--
-- Each line is kind|name|value:
--   check  the list in docs/restore.md: row counts and the kcal of entries not voided
--   auth   login rows, which prove ownership survived
--   table  the row count of every table in public
select line from (
  select 'check|food_entries|' || count(*) as line from public.food_entries
  union all select 'check|inputs|' || count(*) from public.inputs
  union all select 'check|imported_servings|' || count(*) from public.imported_servings
  union all select 'check|targets|' || count(*) from public.targets
  union all select 'check|corrections|' || count(*) from public.corrections
  union all select 'check|kcal_not_voided|' || coalesce(sum(kcal), 0)
    from public.food_entries where voided_at is null
  union all select 'auth|users|' || count(*) from auth.users
  union all select 'auth|identities|' || count(*) from auth.identities
  union all
  select 'table|' || c.relname || '|' || (xpath('/row/n/text()', query_to_xml(
      format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
) lines
order by line collate "C";
