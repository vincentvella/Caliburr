-- Checks what a signed-in user can and can't set, against a local database with the migrations applied.
-- Leaves nothing behind.
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/access_rules.sql
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000a2', 'b@example.com');
insert into grinders (id, brand, model, created_by, image_url, image_status) values
  ('00000000-0000-0000-0000-0000000000d1', 'Test', 'Approved', '00000000-0000-0000-0000-0000000000a1', 'https://example.com/ok.webp', 'approved');

create function pg_temp.sign_in(who text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"role":"authenticated","sub":"%s"}', who), true);
$$;
create function pg_temp.denied(statement text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when insufficient_privilege then return;
  end;
  raise exception 'Not refused: %', statement;
end $$;

select pg_temp.sign_in('00000000-0000-0000-0000-0000000000a1');
set local role authenticated;

-- Backer status is refused; the app's own profile edits still work.
select pg_temp.denied($$update profiles set backer_tier = 'annual' where user_id = auth.uid()$$);
select pg_temp.denied($$insert into profiles (user_id, backer_tier) values (auth.uid(), 'annual')$$);
update profiles set display_name = 'renamed', avatar_url = 'https://example.com/a.webp' where user_id = auth.uid();
do $$ begin
  assert (select display_name = 'renamed' and backer_tier is null from profiles where user_id = auth.uid()), 'profile edit';
end $$;

-- Equipment someone adds starts unverified, theirs, with its photo waiting for review.
insert into grinders (brand, model, verified, created_by, image_url, image_status)
  values ('Test', 'Mine', true, '00000000-0000-0000-0000-0000000000a2', 'https://example.com/x.webp', 'approved');
insert into brew_machines (brand, model, machine_type, verified, image_status) values ('Test', 'Mine', 'espresso', true, 'approved');
do $$ begin
  assert (select not verified and created_by = auth.uid() and image_status = 'pending' from grinders where model = 'Mine'), 'new grinder';
  assert (select not verified and created_by = auth.uid() and image_status is null from brew_machines where model = 'Mine'), 'new machine';
end $$;
update grinders set verified = true, image_status = 'approved' where model = 'Mine';
update grinders set range_max = 40 where model = 'Approved';
do $$ begin
  assert (select not verified and image_status = 'pending' from grinders where model = 'Mine'), 'self-approval';
  assert (select image_status = 'approved' from grinders where model = 'Approved'), 'an unrelated edit keeps an approved photo';
end $$;
update grinders set image_url = 'https://example.com/swapped.webp' where model = 'Approved';
do $$ begin
  assert (select image_status = 'pending' from grinders where model = 'Approved'), 'a swapped photo is reviewed again';
end $$;

-- Votes on a recipe come only from people voting.
insert into recipes (id, user_id, grinder_id, brew_method, grind_setting, upvotes)
  values ('00000000-0000-0000-0000-0000000000f1', auth.uid(), '00000000-0000-0000-0000-0000000000d1', 'espresso', '4', 999);
update recipes set upvotes = 999, notes = 'edited' where id = '00000000-0000-0000-0000-0000000000f1';
insert into recipe_upvotes (recipe_id, user_id) values ('00000000-0000-0000-0000-0000000000f1', auth.uid());
insert into feature_requests (user_id, title, status, upvotes) values (auth.uid(), 'Mine', 'done', 999);
do $$ begin
  assert (select upvotes = 1 and notes = 'edited' from recipes where id = '00000000-0000-0000-0000-0000000000f1'), 'recipe votes';
  assert (select upvotes = 0 and status = 'open' from feature_requests where title = 'Mine'), 'feature request';
end $$;

-- Asked rather than called: the local image crashes when a session that switched role is refused a function.
do $$ begin
  assert not has_function_privilege('anon', 'decrement_upvotes_for_user(uuid)', 'execute'), 'anon can call it';
  assert not has_function_privilege('authenticated', 'decrement_upvotes_for_user(uuid)', 'execute'), 'users can call it';
end $$;

-- The server still can: the webhook, admin functions, account deletion and the five-confirmations trigger.
set local role service_role;
update profiles set backer_tier = 'annual' where user_id = '00000000-0000-0000-0000-0000000000a1';
update grinders set image_status = 'approved' where model = 'Mine';
select decrement_upvotes_for_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  assert (select backer_tier = 'annual' from profiles where user_id = '00000000-0000-0000-0000-0000000000a1'), 'webhook';
  assert (select image_status = 'approved' from grinders where model = 'Mine'), 'photo approval';
  assert (select upvotes = 0 from recipes where id = '00000000-0000-0000-0000-0000000000f1'), 'account deletion';
end $$;
reset role;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-0000000000b' || n)::uuid, 'v' || n || '@example.com' from generate_series(1, 5) n;
do $$ declare voter uuid; begin
  for voter in select id from auth.users where email like 'v_@example.com' loop
    perform pg_temp.sign_in(voter::text);
    set local role authenticated;
    insert into grinder_verifications (grinder_id, user_id) select id, voter from grinders where model = 'Mine' and brand = 'Test';
    reset role;
  end loop;
  assert (select verified from grinders where model = 'Mine' and brand = 'Test'), 'five confirmations still verify';
end $$;

rollback;
\echo ok
