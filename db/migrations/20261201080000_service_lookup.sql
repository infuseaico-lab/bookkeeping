-- For the FreshBooks import script (server key only): find an account by its owner's sign-in email.
create or replace function public.account_id_for_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.id from public.accounts a join auth.users u on u.id = a.owner_id
   where lower(u.email) = lower(trim(p_email))
$$;
revoke all on function public.account_id_for_email(text) from public, anon, authenticated;
