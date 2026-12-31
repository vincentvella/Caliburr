-- Row-level security says whose row someone may write, not which columns. These close the columns
-- and functions that only the server should control. Where an app already sends a value, it is
-- corrected rather than refused, so older builds keep working.

-- ── profiles: people edit their name and photo, nothing else ──────────────
-- backer_tier and backer_since come from the RevenueCat webhook and the admin function (service role).
revoke insert, update on public.profiles from anon, authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;

-- ── decrement_upvotes_for_user: only delete-account calls it ──────────────
revoke execute on function public.decrement_upvotes_for_user(uuid) from public, anon, authenticated;
grant execute on function public.decrement_upvotes_for_user(uuid) to service_role;

-- ── grinders and machines: nobody verifies their own entry or approves its photo ──
-- Runs as the caller, so the verification triggers, merge_equipment and the edge functions, which run
-- as the owner or service role, still set these columns.
create function public.guard_equipment_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.verified := false;
    new.created_by := auth.uid();
    new.image_status := case when new.image_url is null then null else 'pending' end;
  else
    new.verified := old.verified;
    new.created_by := old.created_by;
    new.image_status := case
      when new.image_url is not distinct from old.image_url then old.image_status
      when new.image_url is null then null
      else 'pending'
    end;
  end if;
  return new;
end;
$$;

create trigger guard_equipment_columns
  before insert or update on public.grinders
  for each row execute function public.guard_equipment_columns();

create trigger guard_equipment_columns
  before insert or update on public.brew_machines
  for each row execute function public.guard_equipment_columns();

-- ── recipes and feature requests: counts and status aren't the author's to set ──
create function public.guard_recipe_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.upvotes := case when tg_op = 'INSERT' then 0 else old.upvotes end;
    new.last_try_notification_at := case when tg_op = 'INSERT' then null else old.last_try_notification_at end;
  end if;
  return new;
end;
$$;

create trigger guard_recipe_columns
  before insert or update on public.recipes
  for each row execute function public.guard_recipe_columns();

create function public.guard_feature_request_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.upvotes := 0;
    new.status := 'open';
  end if;
  return new;
end;
$$;

create trigger guard_feature_request_columns
  before insert on public.feature_requests
  for each row execute function public.guard_feature_request_columns();

-- ── equipment edits: the admin is emailed once per edit ───────────────────
-- Set by notify-equipment-edit when it sends, so deploy this before that function.
alter table public.grinder_edits add column notified_at timestamptz;
alter table public.machine_edits add column notified_at timestamptz;
