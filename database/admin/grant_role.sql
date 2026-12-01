-- LifeSaver admin script. Run in the Supabase SQL Editor (it runs as the project owner, not as an app user).
-- NEVER put the service-role key in the app. Roles are granted here or by an admin approving an application.
--
-- 1) Make yourself the first admin (and/or a dispatcher). Replace the email.
insert into public.user_roles (user_id, role)
select id, 'admin' from public.users where email = 'you@example.com'
on conflict do nothing;

insert into public.user_roles (user_id, role)
select id, 'dispatcher' from public.users where email = 'dispatcher@example.com'
on conflict do nothing;

-- 2) Approve or reject a driver / hospital staff application without the app (admins can also do this in the app):
--    select id, requested_role, full_name, status from public.role_applications where status = 'pending';
--    select public.review_role_application('<application id>', true,  null);              -- approve
--    select public.review_role_application('<application id>', false, 'Licence unclear'); -- reject
--
-- 3) Remove a role:
--    delete from public.user_roles where user_id = (select id from public.users where email = 'x@example.com') and role = 'dispatcher';
