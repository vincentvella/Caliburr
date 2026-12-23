-- Folds a duplicate grinder or machine into the entry it duplicates. Everything that points at the
-- duplicate moves over, then the duplicate is deleted, all in one transaction.
--
-- Called directly by the admin's own session, so it checks is_admin itself. security definer because
-- RLS (rightly) lets nobody rewrite other people's recipes and saved gear.
--
-- Verification votes are not moved: they vouched for the duplicate's details, not for the entry that
-- stays. A table that references grinders or brew_machines in future must be added here, or
-- its rows go with the duplicate.
create or replace function merge_equipment(p_type text, p_from uuid, p_into uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  is_verified boolean;
begin
  if (auth.jwt() -> 'app_metadata' ->> 'is_admin')::boolean is not true then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_from = p_into then
    raise exception 'Cannot merge an entry into itself';
  end if;

  -- Locking both rows, always in the same order, holds off new recipes and edits until this is done.
  if p_type = 'grinder' then
    perform 1 from grinders where id in (p_from, p_into) order by id for update;
    select verified into is_verified from grinders where id = p_from;
    perform 1 from grinders where id = p_into;
  elsif p_type = 'machine' then
    perform 1 from brew_machines where id in (p_from, p_into) order by id for update;
    select verified into is_verified from brew_machines where id = p_from;
    perform 1 from brew_machines where id = p_into;
  else
    raise exception 'Unknown equipment type %', p_type;
  end if;
  if is_verified is null or not found then
    raise exception 'That entry no longer exists';
  end if;
  if is_verified then
    raise exception 'A verified entry cannot be merged away';
  end if;

  if p_type = 'grinder' then
    if exists (select 1 from grinder_edits where grinder_id = p_from and status = 'pending') then
      raise exception 'It has a pending edit. Review that first';
    end if;
    update recipes set grinder_id = p_into where grinder_id = p_from;
    insert into user_grinders (user_id, grinder_id, created_at, is_default)
      select user_id, p_into, created_at, is_default from user_grinders where grinder_id = p_from
      on conflict (user_id, grinder_id)
        do update set is_default = user_grinders.is_default or excluded.is_default;
    delete from grinders where id = p_from;
  else
    if exists (select 1 from machine_edits where machine_id = p_from and status = 'pending') then
      raise exception 'It has a pending edit. Review that first';
    end if;
    update recipes set brew_machine_id = p_into where brew_machine_id = p_from;
    update recipe_history set brew_machine_id = p_into where brew_machine_id = p_from;
    insert into user_brew_machines (user_id, brew_machine_id, created_at, is_default)
      select user_id, p_into, created_at, is_default
        from user_brew_machines where brew_machine_id = p_from
      on conflict (user_id, brew_machine_id)
        do update set is_default = user_brew_machines.is_default or excluded.is_default;
    delete from brew_machines where id = p_from;
  end if;
end;
$$;

revoke all on function merge_equipment(text, uuid, uuid) from public, anon;
grant execute on function merge_equipment(text, uuid, uuid) to authenticated;
