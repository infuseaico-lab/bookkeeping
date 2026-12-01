-- =============================================================================
-- SuiteBooks invoicing schema
-- Money is always stored as integer cents (bigint). Every business table is
-- scoped by account_id and protected by Row Level Security.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- Accounts (one per user)
-- -----------------------------------------------------------------------------
create table public.accounts (
  id                    uuid primary key default gen_random_uuid(),
  owner_id              uuid not null unique references auth.users (id) on delete cascade,
  business_name         text not null default '',
  email                 text not null default '',
  phone                 text not null default '',
  country               text not null default '',
  address_line1         text not null default '',
  address_line2         text not null default '',
  city                  text not null default '',
  state                 text not null default '',
  zip                   text not null default '',
  tax_id                text not null default '',
  logo_url              text,
  currency              text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  date_format           text not null default 'MM/DD/YYYY',
  invoice_prefix        text not null default 'INV-',
  next_invoice_number   integer not null default 1 check (next_invoice_number > 0),
  default_payment_terms text not null default 'net_30'
                          check (default_payment_terms in ('due_on_receipt','net_15','net_30','net_60')),
  default_notes         text not null default '',
  default_terms         text not null default '',
  stripe_enabled        boolean not null default false,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

-- The account id of the signed-in user (null for anon / service role).
create or replace function public.current_account_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.accounts where owner_id = auth.uid()
$$;

-- Create an account automatically when a user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.accounts (owner_id, email, business_name)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data ->> 'business_name', ''));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger accounts_touch before update on public.accounts
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Tax rates
-- -----------------------------------------------------------------------------
create table public.tax_rates (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null default public.current_account_id() references public.accounts (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  rate        numeric(7,3) not null check (rate >= 0 and rate <= 100),
  created_at  timestamptz not null default now()
);
create index tax_rates_account_idx on public.tax_rates (account_id);

-- -----------------------------------------------------------------------------
-- Clients
-- -----------------------------------------------------------------------------
create table public.clients (
  id              uuid primary key default gen_random_uuid(),
  account_id      uuid not null default public.current_account_id() references public.accounts (id) on delete cascade,
  first_name      text not null default '',
  last_name       text not null default '',
  company_name    text not null default '',
  email           text not null default '',
  phone           text not null default '',
  business_phone  text not null default '',
  mobile_phone    text not null default '',
  country         text not null default '',
  address_line1   text not null default '',
  address_line2   text not null default '',
  city            text not null default '',
  state           text not null default '',
  zip             text not null default '',
  notes           text not null default '',
  archived        boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint clients_has_name check (
    length(trim(first_name)) > 0 or length(trim(last_name)) > 0 or length(trim(company_name)) > 0
  )
);
create index clients_account_idx on public.clients (account_id);

create trigger clients_touch before update on public.clients
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Invoices
-- -----------------------------------------------------------------------------
create table public.invoices (
  id                   uuid primary key default gen_random_uuid(),
  account_id           uuid not null default public.current_account_id() references public.accounts (id) on delete cascade,
  client_id            uuid not null references public.clients (id) on delete restrict,
  invoice_number       text not null check (length(trim(invoice_number)) > 0),
  issue_date           date not null default current_date,
  due_date             date not null default current_date,
  payment_terms        text not null default 'net_30'
                         check (payment_terms in ('due_on_receipt','net_15','net_30','net_60','custom')),
  po_number            text not null default '',
  discount_type        text not null default 'none' check (discount_type in ('none','percent','fixed')),
  discount_percent     numeric(7,3) not null default 0 check (discount_percent >= 0 and discount_percent <= 100),
  discount_fixed_cents bigint not null default 0 check (discount_fixed_cents >= 0),
  notes                text not null default '',
  terms                text not null default '',
  subtotal_cents       bigint not null default 0,
  discount_cents       bigint not null default 0,
  tax_cents            bigint not null default 0,
  total_cents          bigint not null default 0,
  amount_paid_cents    bigint not null default 0,
  balance_cents        bigint generated always as (total_cents - amount_paid_cents) stored,
  status               text not null default 'draft'
                         check (status in ('draft','sent','viewed','partial','paid','void')),
  public_token         text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  sent_at              timestamptz,
  viewed_at            timestamptz,
  voided_at            timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint invoices_number_unique unique (account_id, invoice_number),
  constraint invoices_due_after_issue check (due_date >= issue_date)
);
create index invoices_account_idx on public.invoices (account_id);
create index invoices_client_idx on public.invoices (client_id);
create index invoices_due_idx on public.invoices (account_id, due_date);

create table public.invoice_items (
  id               uuid primary key default gen_random_uuid(),
  invoice_id       uuid not null references public.invoices (id) on delete cascade,
  position         integer not null default 0,
  description      text not null default '',
  quantity         numeric(12,3) not null default 1 check (quantity >= 0),
  rate_cents       bigint not null default 0 check (rate_cents >= 0),
  tax_rate_id      uuid references public.tax_rates (id) on delete set null,
  tax_name         text not null default '',
  tax_rate         numeric(7,3) not null default 0 check (tax_rate >= 0 and tax_rate <= 100),
  line_total_cents bigint not null default 0,
  tax_cents        bigint not null default 0
);
create index invoice_items_invoice_idx on public.invoice_items (invoice_id, position);

-- Integer division rounding half away from zero (mirrors shared/calc.ts).
create or replace function public.round_div(n numeric, d numeric)
returns bigint
language sql
immutable
as $$
  select case when d = 0 then 0::bigint
    else (sign(n) * sign(d) * div(2 * abs(n) + abs(d), 2 * abs(d)))::bigint end
$$;

-- Status is always derived from the invoice's lifecycle timestamps and money.
create or replace function public.invoices_derive_status()
returns trigger
language plpgsql
as $$
begin
  if new.voided_at is not null then
    if new.amount_paid_cents > 0 then
      raise exception 'Cannot void an invoice that has payments. Delete its payments first.'
        using errcode = 'P0001';
    end if;
    new.status := 'void';
  elsif new.total_cents > 0 and new.amount_paid_cents >= new.total_cents then
    new.status := 'paid';
  elsif new.amount_paid_cents > 0 then
    new.status := 'partial';
  elsif new.viewed_at is not null then
    new.status := 'viewed';
  elsif new.sent_at is not null then
    new.status := 'sent';
  else
    new.status := 'draft';
  end if;

  if new.amount_paid_cents > new.total_cents then
    raise exception 'Invoice total (%) cannot be less than the amount already paid (%).',
      new.total_cents, new.amount_paid_cents using errcode = 'P0001';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create trigger invoices_status before insert or update on public.invoices
  for each row execute function public.invoices_derive_status();

-- Recompute line totals, invoice totals and amount paid from source rows.
-- SECURITY INVOKER: callers only affect invoices they can already update.
create or replace function public.recalc_invoice(p_invoice_id uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_inv      public.invoices%rowtype;
  v_subtotal bigint;
  v_discount bigint;
  v_tax      bigint;
  v_paid     bigint;
begin
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then
    return;
  end if;

  update public.invoice_items
     set line_total_cents = public.round_div(quantity * rate_cents, 1)
   where invoice_id = p_invoice_id;

  select coalesce(sum(line_total_cents), 0) into v_subtotal
    from public.invoice_items where invoice_id = p_invoice_id;

  v_discount := case v_inv.discount_type
    when 'percent' then public.round_div(v_subtotal * v_inv.discount_percent, 100)
    when 'fixed'   then v_inv.discount_fixed_cents
    else 0 end;
  v_discount := greatest(0, least(v_discount, v_subtotal));

  update public.invoice_items
     set tax_cents = case when v_subtotal = 0 then 0
       else public.round_div(line_total_cents::numeric * (v_subtotal - v_discount) * tax_rate,
                             v_subtotal::numeric * 100) end
   where invoice_id = p_invoice_id;

  select coalesce(sum(tax_cents), 0) into v_tax
    from public.invoice_items where invoice_id = p_invoice_id;

  select coalesce(sum(amount_cents), 0) into v_paid
    from public.payments where invoice_id = p_invoice_id;

  update public.invoices
     set subtotal_cents    = v_subtotal,
         discount_cents    = v_discount,
         tax_cents         = v_tax,
         total_cents       = v_subtotal - v_discount + v_tax,
         amount_paid_cents = v_paid
   where id = p_invoice_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Payments
-- -----------------------------------------------------------------------------
create table public.payments (
  id                 uuid primary key default gen_random_uuid(),
  account_id         uuid not null references public.accounts (id) on delete cascade,
  invoice_id         uuid not null references public.invoices (id) on delete cascade,
  client_id          uuid not null references public.clients (id) on delete cascade,
  payment_date       date not null default current_date,
  amount_cents       bigint not null check (amount_cents > 0),
  method             text not null default 'other'
                       check (method in ('cash','check','bank_transfer','credit_card','zelle','other')),
  reference          text not null default '',
  notes              text not null default '',
  stripe_session_id  text unique,
  created_at         timestamptz not null default now()
);
create index payments_account_date_idx on public.payments (account_id, payment_date desc);
create index payments_invoice_idx on public.payments (invoice_id);
create index payments_client_idx on public.payments (client_id);

-- Validate a payment and copy account/client from its invoice.
create or replace function public.payments_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv   public.invoices%rowtype;
  v_other bigint;
begin
  select * into v_inv from public.invoices where id = new.invoice_id for update;
  if not found
     or (coalesce(auth.role(), 'service_role') <> 'service_role'
         and v_inv.account_id is distinct from public.current_account_id()) then
    raise exception 'Invoice not found' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and new.invoice_id <> old.invoice_id then
    raise exception 'A payment cannot be moved to another invoice' using errcode = 'P0001';
  end if;
  if v_inv.status = 'void' then
    raise exception 'Cannot record a payment on a void invoice' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount_cents), 0) into v_other
    from public.payments
   where invoice_id = new.invoice_id and (tg_op = 'INSERT' or id <> new.id);

  if new.amount_cents > v_inv.total_cents - v_other then
    raise exception 'Payment amount exceeds the balance due (% cents remaining)',
      greatest(v_inv.total_cents - v_other, 0) using errcode = 'P0001';
  end if;

  new.account_id := v_inv.account_id;
  new.client_id := v_inv.client_id;
  return new;
end;
$$;

create trigger payments_validate before insert or update on public.payments
  for each row execute function public.payments_before_write();

create or replace function public.payments_after_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.recalc_invoice(coalesce(new.invoice_id, old.invoice_id));
  return null;
end;
$$;

create trigger payments_recalc after insert or update or delete on public.payments
  for each row execute function public.payments_after_write();

-- -----------------------------------------------------------------------------
-- save_invoice: atomically create/update an invoice with its line items.
-- p jsonb = { id?, client_id, invoice_number, issue_date, due_date, payment_terms,
--             po_number, discount_type, discount_percent, discount_fixed_cents,
--             notes, terms, items: [{ description, quantity, rate_cents,
--             tax_rate_id, tax_name, tax_rate }] }
-- -----------------------------------------------------------------------------
create or replace function public.save_invoice(p jsonb)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_id      uuid := nullif(p ->> 'id', '')::uuid;
  v_account public.accounts%rowtype;
  v_number  text := trim(p ->> 'invoice_number');
  v_suffix  text;
  v_status  text;
begin
  select * into v_account from public.accounts where owner_id = auth.uid();
  if not found then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  if v_id is null then
    insert into public.invoices (
      account_id, client_id, invoice_number, issue_date, due_date, payment_terms, po_number,
      discount_type, discount_percent, discount_fixed_cents, notes, terms)
    values (
      v_account.id, (p ->> 'client_id')::uuid, v_number, (p ->> 'issue_date')::date,
      (p ->> 'due_date')::date, coalesce(p ->> 'payment_terms', 'net_30'),
      coalesce(p ->> 'po_number', ''), coalesce(p ->> 'discount_type', 'none'),
      coalesce((p ->> 'discount_percent')::numeric, 0), coalesce((p ->> 'discount_fixed_cents')::bigint, 0),
      coalesce(p ->> 'notes', ''), coalesce(p ->> 'terms', ''))
    returning id into v_id;

    -- Advance the auto-number when the number uses the account prefix.
    if starts_with(v_number, v_account.invoice_prefix) then
      v_suffix := substr(v_number, length(v_account.invoice_prefix) + 1);
      if v_suffix ~ '^[0-9]{1,9}$' then
        update public.accounts
           set next_invoice_number = greatest(next_invoice_number, v_suffix::integer + 1)
         where id = v_account.id;
      end if;
    end if;
  else
    select status into v_status from public.invoices where id = v_id;
    if not found then
      raise exception 'Invoice not found' using errcode = 'P0002';
    end if;
    if v_status = 'void' then
      raise exception 'Void invoices cannot be edited' using errcode = 'P0001';
    end if;

    update public.invoices set
      client_id            = (p ->> 'client_id')::uuid,
      invoice_number       = v_number,
      issue_date           = (p ->> 'issue_date')::date,
      due_date             = (p ->> 'due_date')::date,
      payment_terms        = coalesce(p ->> 'payment_terms', 'net_30'),
      po_number            = coalesce(p ->> 'po_number', ''),
      discount_type        = coalesce(p ->> 'discount_type', 'none'),
      discount_percent     = coalesce((p ->> 'discount_percent')::numeric, 0),
      discount_fixed_cents = coalesce((p ->> 'discount_fixed_cents')::bigint, 0),
      notes                = coalesce(p ->> 'notes', ''),
      terms                = coalesce(p ->> 'terms', '')
    where id = v_id;

    delete from public.invoice_items where invoice_id = v_id;
  end if;

  insert into public.invoice_items (invoice_id, position, description, quantity, rate_cents,
                                    tax_rate_id, tax_name, tax_rate)
  select v_id, (ord - 1)::integer, coalesce(item ->> 'description', ''),
         coalesce((item ->> 'quantity')::numeric, 0), coalesce((item ->> 'rate_cents')::bigint, 0),
         nullif(item ->> 'tax_rate_id', '')::uuid, coalesce(item ->> 'tax_name', ''),
         coalesce((item ->> 'tax_rate')::numeric, 0)
    from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) with ordinality as t(item, ord);

  perform public.recalc_invoice(v_id);
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Views (security_invoker so RLS of the caller applies)
-- -----------------------------------------------------------------------------
create or replace view public.invoice_list
with (security_invoker = true) as
select
  i.*,
  case
    when i.status in ('sent','viewed','partial') and i.balance_cents > 0 and i.due_date < current_date
      then 'overdue'
    else i.status
  end as display_status,
  nullif(trim(c.company_name), '') as client_company,
  trim(c.first_name || ' ' || c.last_name) as client_contact,
  coalesce(nullif(trim(c.company_name), ''), trim(c.first_name || ' ' || c.last_name)) as client_name,
  c.email as client_email
from public.invoices i
join public.clients c on c.id = i.client_id;

create or replace view public.client_summary
with (security_invoker = true) as
select
  c.*,
  coalesce(nullif(trim(c.company_name), ''), trim(c.first_name || ' ' || c.last_name)) as display_name,
  coalesce(sum(i.total_cents) filter (where i.status not in ('draft','void')), 0)::bigint as total_invoiced_cents,
  coalesce(sum(i.amount_paid_cents) filter (where i.status <> 'void'), 0)::bigint as total_paid_cents,
  coalesce(sum(i.balance_cents) filter (where i.status not in ('draft','void')), 0)::bigint as outstanding_cents,
  count(i.id)::integer as invoice_count
from public.clients c
left join public.invoices i on i.client_id = c.id
group by c.id;

create or replace view public.payment_list
with (security_invoker = true) as
select
  p.*,
  i.invoice_number,
  coalesce(nullif(trim(c.company_name), ''), trim(c.first_name || ' ' || c.last_name)) as client_name
from public.payments p
join public.invoices i on i.id = p.invoice_id
join public.clients c on c.id = p.client_id;

-- -----------------------------------------------------------------------------
-- Public invoice access (by unguessable token, no login)
-- -----------------------------------------------------------------------------
create or replace function public.get_public_invoice(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'invoice', to_jsonb(i) - 'account_id',
    'display_status', l.display_status,
    'items', coalesce((
      select jsonb_agg(to_jsonb(it) - 'invoice_id' order by it.position)
        from public.invoice_items it where it.invoice_id = i.id), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('payment_date', p.payment_date, 'amount_cents', p.amount_cents,
                                          'method', p.method) order by p.payment_date)
        from public.payments p where p.invoice_id = i.id), '[]'::jsonb),
    'client', jsonb_build_object(
      'first_name', c.first_name, 'last_name', c.last_name, 'company_name', c.company_name,
      'email', c.email, 'country', c.country, 'address_line1', c.address_line1,
      'address_line2', c.address_line2, 'city', c.city, 'state', c.state, 'zip', c.zip),
    'business', jsonb_build_object(
      'business_name', a.business_name, 'email', a.email, 'phone', a.phone, 'country', a.country,
      'address_line1', a.address_line1, 'address_line2', a.address_line2, 'city', a.city,
      'state', a.state, 'zip', a.zip, 'tax_id', a.tax_id, 'logo_url', a.logo_url,
      'currency', a.currency, 'date_format', a.date_format, 'stripe_enabled', a.stripe_enabled)
  )
  from public.invoices i
  join public.invoice_list l on l.id = i.id
  join public.clients c on c.id = i.client_id
  join public.accounts a on a.id = i.account_id
  where i.public_token = p_token
    and length(p_token) >= 32
    -- Drafts are only visible to their owner (preview) and to server functions.
    and (i.status <> 'draft'
         or i.account_id = public.current_account_id()
         or auth.role() = 'service_role')
$$;

-- Mark an invoice viewed the first time the client opens it.
-- The business owner opening their own link does not count.
create or replace function public.mark_invoice_viewed(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.invoices i
     set viewed_at = now()
   where i.public_token = p_token
     and length(p_token) >= 32
     and i.viewed_at is null
     and i.sent_at is not null
     and i.status <> 'void'
     and i.account_id is distinct from public.current_account_id();
end;
$$;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.accounts      enable row level security;
alter table public.tax_rates     enable row level security;
alter table public.clients       enable row level security;
alter table public.invoices      enable row level security;
alter table public.invoice_items enable row level security;
alter table public.payments      enable row level security;

create policy accounts_select on public.accounts for select to authenticated
  using (owner_id = auth.uid());
create policy accounts_update on public.accounts for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy tax_rates_all on public.tax_rates for all to authenticated
  using (account_id = public.current_account_id())
  with check (account_id = public.current_account_id());

create policy clients_all on public.clients for all to authenticated
  using (account_id = public.current_account_id())
  with check (account_id = public.current_account_id());

create policy invoices_select on public.invoices for select to authenticated
  using (account_id = public.current_account_id());
create policy invoices_insert on public.invoices for insert to authenticated
  with check (account_id = public.current_account_id()
              and exists (select 1 from public.clients c
                           where c.id = client_id and c.account_id = public.current_account_id()));
create policy invoices_update on public.invoices for update to authenticated
  using (account_id = public.current_account_id())
  with check (account_id = public.current_account_id()
              and exists (select 1 from public.clients c
                           where c.id = client_id and c.account_id = public.current_account_id()));
-- Only drafts can be deleted; sent invoices should be voided instead.
create policy invoices_delete on public.invoices for delete to authenticated
  using (account_id = public.current_account_id() and status = 'draft');

create policy invoice_items_all on public.invoice_items for all to authenticated
  using (exists (select 1 from public.invoices i
                  where i.id = invoice_id and i.account_id = public.current_account_id()))
  with check (exists (select 1 from public.invoices i
                       where i.id = invoice_id and i.account_id = public.current_account_id()));

create policy payments_all on public.payments for all to authenticated
  using (account_id = public.current_account_id())
  with check (account_id = public.current_account_id());

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke all on function public.get_public_invoice(text) from public;
revoke all on function public.mark_invoice_viewed(text) from public;
grant execute on function public.get_public_invoice(text) to anon, authenticated, service_role;
grant execute on function public.mark_invoice_viewed(text) to anon, authenticated, service_role;

revoke all on function public.save_invoice(jsonb) from public, anon;
grant execute on function public.save_invoice(jsonb) to authenticated;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.payments_before_write() from public, anon, authenticated;
revoke all on function public.payments_after_write() from public, anon, authenticated;

-- Views need explicit grants on some Supabase setups.
grant select on public.invoice_list, public.client_summary, public.payment_list to authenticated;

-- -----------------------------------------------------------------------------
-- Storage: public bucket for business logos, writable only in your own folder
-- (path: <account_id>/<file>)
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 2097152, array['image/png','image/jpeg'])
on conflict (id) do nothing;

create policy logos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'logos' and (storage.foldername(name))[1] = public.current_account_id()::text);
create policy logos_update on storage.objects for update to authenticated
  using (bucket_id = 'logos' and (storage.foldername(name))[1] = public.current_account_id()::text);
create policy logos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'logos' and (storage.foldername(name))[1] = public.current_account_id()::text);
create policy logos_read on storage.objects for select
  using (bucket_id = 'logos');
