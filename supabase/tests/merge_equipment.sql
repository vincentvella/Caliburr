-- Checks merge_equipment() against a local database with the migrations applied. Leaves nothing behind.
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/merge_equipment.sql
begin;

create function pg_temp.refuses(statement text, reason text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    assert sqlerrm like '%' || reason || '%', format('%s: got "%s"', statement, sqlerrm);
    return;
  end;
  raise exception 'Not refused: %', statement;
end $$;
create function pg_temp.sign_in(is_admin text) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"role":"authenticated","app_metadata":{"is_admin":%s}}', is_admin), true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000a2', 'b@example.com');
insert into grinders (id, brand, model, burr_type, adjustment_type, verified) values
  ('00000000-0000-0000-0000-0000000000d1', 'Test', 'Duplicate', 'conical', 'stepped', false),
  ('00000000-0000-0000-0000-0000000000d2', 'Test', 'Original', 'conical', 'stepped', true);
insert into brew_machines (id, brand, model, machine_type, verified) values
  ('00000000-0000-0000-0000-0000000000e1', 'Test', 'Duplicate', 'espresso', false),
  ('00000000-0000-0000-0000-0000000000e2', 'Test', 'Original', 'espresso', true);
insert into recipes (id, user_id, grinder_id, brew_machine_id, brew_method, grind_setting) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1',
   '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000e1', 'espresso', '4');
insert into recipe_history (recipe_id, edited_by, grind_setting, brew_machine_id) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', '3',
   '00000000-0000-0000-0000-0000000000e1');
-- a1 has both entries and prefers the duplicate; a2 only has the duplicate.
insert into user_grinders (user_id, grinder_id, is_default) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000d1', true),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000d2', false),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000d1', false);
insert into user_brew_machines (user_id, brew_machine_id, is_default) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1', true),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e2', false),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000e1', false);
insert into grinder_verifications (grinder_id, user_id) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a1');

\set merge_grinder 'select merge_equipment(''grinder'', ''00000000-0000-0000-0000-0000000000d1'', ''00000000-0000-0000-0000-0000000000d2'')'
\set merge_machine 'select merge_equipment(''machine'', ''00000000-0000-0000-0000-0000000000e1'', ''00000000-0000-0000-0000-0000000000e2'')'

do $$ begin
  assert not has_function_privilege('anon', 'merge_equipment(text, uuid, uuid)', 'execute'), 'anon can call it';
end $$;
set local role authenticated;
select pg_temp.refuses(:'merge_grinder', 'Forbidden');
select pg_temp.sign_in('false');
select pg_temp.refuses(:'merge_grinder', 'Forbidden');
select pg_temp.sign_in('true');
select pg_temp.refuses(replace(:'merge_grinder', '0d2', '0d1'), 'into itself');
select pg_temp.refuses(replace(:'merge_grinder', '0d2', '0d9'), 'no longer exists');
select pg_temp.refuses(replace(:'merge_grinder', '0d1', '0d9'), 'no longer exists');
select pg_temp.refuses(replace(:'merge_grinder', '0d2', '0e2'), 'no longer exists');
select pg_temp.refuses(replace(:'merge_grinder', 'grinder', 'kettle'), 'Unknown equipment type');
select pg_temp.refuses(
  $q$select merge_equipment('grinder', '00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000d1')$q$,
  'verified entry');

reset role;
savepoint pending;
alter table grinder_edits disable trigger user;
alter table machine_edits disable trigger user;
insert into grinder_edits (grinder_id, payload) values ('00000000-0000-0000-0000-0000000000d1', '{}');
insert into machine_edits (machine_id, payload) values ('00000000-0000-0000-0000-0000000000e1', '{}');
set local role authenticated;
select pg_temp.refuses(:'merge_grinder', 'pending edit');
select pg_temp.refuses(:'merge_machine', 'pending edit');
rollback to pending;

set local role authenticated;
:merge_grinder;
:merge_machine;
reset role;

do $$
begin
  assert (select grinder_id = '00000000-0000-0000-0000-0000000000d2'
             and brew_machine_id = '00000000-0000-0000-0000-0000000000e2'
            from recipes where id = '00000000-0000-0000-0000-0000000000f1'), 'recipe not moved';
  assert (select brew_machine_id = '00000000-0000-0000-0000-0000000000e2'
            from recipe_history where recipe_id = '00000000-0000-0000-0000-0000000000f1'), 'history not moved';
  assert (select array_agg(is_default order by user_id) = '{true,false}'
            from user_grinders where grinder_id = '00000000-0000-0000-0000-0000000000d2'), 'grinders not moved';
  assert (select array_agg(is_default order by user_id) = '{true,false}'
            from user_brew_machines where brew_machine_id = '00000000-0000-0000-0000-0000000000e2'), 'machines not moved';
  assert not exists (select 1 from grinder_verifications
            where grinder_id = '00000000-0000-0000-0000-0000000000d2'), 'votes must not move';
  assert not exists (select 1 from grinders where id = '00000000-0000-0000-0000-0000000000d1'), 'grinder left';
  assert not exists (select 1 from brew_machines where id = '00000000-0000-0000-0000-0000000000e1'), 'machine left';
end $$;

rollback;
\echo merge_equipment: ok
