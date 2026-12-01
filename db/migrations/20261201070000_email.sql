-- =============================================================================
-- Email: sender settings, default invoice / reminder wording, and a log of
-- every invoice email sent.
-- =============================================================================

alter table public.accounts
  add column email_from_name        text    not null default '',   -- blank: the business name
  add column email_reply_to         text    not null default '',   -- blank: the business email
  add column email_copy_me          boolean not null default false, -- BCC the business email on every send
  add column email_invoice_subject  text    not null default '',   -- blank: built-in wording
  add column email_invoice_message  text    not null default '',
  add column email_reminder_subject text    not null default '',
  add column email_reminder_message text    not null default '';

create table public.invoice_emails (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null default public.current_account_id() references public.accounts (id) on delete cascade,
  invoice_id  uuid not null references public.invoices (id) on delete cascade,
  kind        text not null default 'invoice' check (kind in ('invoice', 'reminder')),
  to_emails   text[] not null check (cardinality(to_emails) > 0),
  cc_emails   text[] not null default '{}',
  subject     text not null default '',
  created_at  timestamptz not null default now()
);
create index invoice_emails_invoice_idx on public.invoice_emails (invoice_id, created_at desc);
create index invoice_emails_account_idx on public.invoice_emails (account_id, created_at desc);

alter table public.invoice_emails enable row level security;

-- Read and add only; the log is not edited. The invoice must be in the same account.
create policy invoice_emails_select on public.invoice_emails for select to authenticated
  using (account_id = public.current_account_id());
create policy invoice_emails_insert on public.invoice_emails for insert to authenticated
  with check (
    account_id = public.current_account_id()
    and exists (select 1 from public.invoices i where i.id = invoice_id and i.account_id = public.current_account_id())
  );

grant select, insert on public.invoice_emails to authenticated;
