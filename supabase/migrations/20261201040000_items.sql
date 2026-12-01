-- =============================================================================
-- 1. Line items get an item name separate from the description (like FreshBooks),
--    and each account keeps a list of saved items (name + price) for the item
--    picker. Items are learned automatically from invoices and can be edited.
-- 2. Payment terms default to "Due on receipt": the due date is the issue date.
-- =============================================================================

alter table public.accounts alter column default_payment_terms set default 'due_on_receipt';
alter table public.invoices alter column payment_terms set default 'due_on_receipt';
-- Accounts still on the previous default (Net 30) move to the new one.
update public.accounts set default_payment_terms = 'due_on_receipt' where default_payment_terms = 'net_30';

alter table public.invoice_items add column name text not null default '';

-- Earlier lines stored "Name\nDescription" in one field: split them.
update public.invoice_items
   set name = split_part(description, E'\n', 1),
       description = substr(description, length(split_part(description, E'\n', 1)) + 2)
 where name = '';

create table public.items (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null default public.current_account_id() references public.accounts (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  description text not null default '',
  rate_cents  bigint not null default 0 check (rate_cents >= 0),
  tax_rate_id uuid references public.tax_rates (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index items_account_name_unique on public.items (account_id, lower(name));

create trigger items_touch before update on public.items
  for each row execute function public.touch_updated_at();

alter table public.items enable row level security;
create policy items_all on public.items for all to authenticated
  using (account_id = public.current_account_id())
  with check (account_id = public.current_account_id());

-- Seed each account's list from the items on its invoices, at the most recent price.
insert into public.items (account_id, name, rate_cents)
select distinct on (i.account_id, lower(trim(it.name))) i.account_id, trim(it.name), it.rate_cents
  from public.invoice_items it
  join public.invoices i on i.id = it.invoice_id
 where trim(it.name) <> ''
 order by i.account_id, lower(trim(it.name)), i.issue_date desc, i.created_at desc
on conflict (account_id, lower(name)) do nothing;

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
      discount_type, discount_percent, discount_fixed_cents, notes, terms,
      deposit_type, deposit_percent, deposit_fixed_cents, allow_partial_payments)
    values (
      v_account.id, (p ->> 'client_id')::uuid, v_number, (p ->> 'issue_date')::date,
      (p ->> 'due_date')::date, coalesce(p ->> 'payment_terms', 'due_on_receipt'),
      coalesce(p ->> 'po_number', ''), coalesce(p ->> 'discount_type', 'none'),
      coalesce((p ->> 'discount_percent')::numeric, 0), coalesce((p ->> 'discount_fixed_cents')::bigint, 0),
      coalesce(p ->> 'notes', ''), coalesce(p ->> 'terms', ''),
      coalesce(p ->> 'deposit_type', 'none'), coalesce((p ->> 'deposit_percent')::numeric, 0),
      coalesce((p ->> 'deposit_fixed_cents')::bigint, 0), coalesce((p ->> 'allow_partial_payments')::boolean, false))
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
      payment_terms        = coalesce(p ->> 'payment_terms', 'due_on_receipt'),
      po_number            = coalesce(p ->> 'po_number', ''),
      discount_type        = coalesce(p ->> 'discount_type', 'none'),
      discount_percent     = coalesce((p ->> 'discount_percent')::numeric, 0),
      discount_fixed_cents = coalesce((p ->> 'discount_fixed_cents')::bigint, 0),
      notes                = coalesce(p ->> 'notes', ''),
      terms                = coalesce(p ->> 'terms', ''),
      deposit_type         = coalesce(p ->> 'deposit_type', 'none'),
      deposit_percent      = coalesce((p ->> 'deposit_percent')::numeric, 0),
      deposit_fixed_cents  = coalesce((p ->> 'deposit_fixed_cents')::bigint, 0),
      allow_partial_payments = coalesce((p ->> 'allow_partial_payments')::boolean, false)
    where id = v_id;

    delete from public.invoice_items where invoice_id = v_id;
  end if;

  insert into public.invoice_items (invoice_id, position, name, description, quantity, rate_cents,
                                    tax_rate_id, tax_name, tax_rate)
  select v_id, (ord - 1)::integer, coalesce(item ->> 'name', ''), coalesce(item ->> 'description', ''),
         coalesce((item ->> 'quantity')::numeric, 0), coalesce((item ->> 'rate_cents')::bigint, 0),
         nullif(item ->> 'tax_rate_id', '')::uuid, coalesce(item ->> 'tax_name', ''),
         coalesce((item ->> 'tax_rate')::numeric, 0)
    from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) with ordinality as t(item, ord);


  -- Remember every item used, so it appears in the item picker next time.
  -- Existing saved items are left as they are (their price may have been edited on purpose).
  insert into public.items (account_id, name, rate_cents, tax_rate_id)
  select distinct on (lower(trim(it.name))) v_account.id, trim(it.name), it.rate_cents, it.tax_rate_id
    from public.invoice_items it
   where it.invoice_id = v_id and trim(it.name) <> ''
   order by lower(trim(it.name)), it.position
  on conflict (account_id, lower(name)) do nothing;

  perform public.recalc_invoice(v_id);
  return v_id;
end;
$$;

create or replace function public.import_freshbooks_invoice(p_account_id uuid, p jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_fb_id  text := p ->> 'freshbooks_id';
  v_id     uuid;
  v_status text;
  v_action text;
begin
  if v_fb_id is null or v_fb_id = '' then
    raise exception 'freshbooks_id is required' using errcode = 'P0001';
  end if;

  select id, status into v_id, v_status
    from public.invoices where account_id = p_account_id and freshbooks_id = v_fb_id;
  if found then
    v_action := 'updated';
  else
    select id, status into v_id, v_status
      from public.invoices
     where account_id = p_account_id and invoice_number = p ->> 'invoice_number' and freshbooks_id is null;
    if found then v_action := 'linked'; end if;
  end if;

  if v_id is null then
    insert into public.invoices (
      account_id, client_id, invoice_number, issue_date, due_date, payment_terms, po_number,
      discount_type, discount_percent, discount_fixed_cents, notes, terms, freshbooks_id,
      sent_at, viewed_at)
    values (
      p_account_id, (p ->> 'client_id')::uuid, p ->> 'invoice_number', (p ->> 'issue_date')::date,
      (p ->> 'due_date')::date, coalesce(p ->> 'payment_terms', 'custom'), coalesce(p ->> 'po_number', ''),
      coalesce(p ->> 'discount_type', 'none'), coalesce((p ->> 'discount_percent')::numeric, 0),
      coalesce((p ->> 'discount_fixed_cents')::bigint, 0), coalesce(p ->> 'notes', ''),
      coalesce(p ->> 'terms', ''), v_fb_id,
      nullif(p ->> 'sent_at', '')::timestamptz, nullif(p ->> 'viewed_at', '')::timestamptz)
    returning id into v_id;
    v_action := 'imported';
  else
    if v_status = 'void' then
      return jsonb_build_object('id', v_id, 'action', 'skipped_void');
    end if;
    update public.invoices set
      client_id            = (p ->> 'client_id')::uuid,
      invoice_number       = p ->> 'invoice_number',
      issue_date           = (p ->> 'issue_date')::date,
      due_date             = (p ->> 'due_date')::date,
      payment_terms        = coalesce(p ->> 'payment_terms', 'custom'),
      po_number            = coalesce(p ->> 'po_number', ''),
      discount_type        = coalesce(p ->> 'discount_type', 'none'),
      discount_percent     = coalesce((p ->> 'discount_percent')::numeric, 0),
      discount_fixed_cents = coalesce((p ->> 'discount_fixed_cents')::bigint, 0),
      notes                = coalesce(p ->> 'notes', ''),
      terms                = coalesce(p ->> 'terms', ''),
      freshbooks_id        = v_fb_id,
      sent_at              = coalesce(sent_at, nullif(p ->> 'sent_at', '')::timestamptz),
      viewed_at            = coalesce(viewed_at, nullif(p ->> 'viewed_at', '')::timestamptz)
    where id = v_id;
    delete from public.invoice_items where invoice_id = v_id;
  end if;

  insert into public.invoice_items (invoice_id, position, name, description, quantity, rate_cents, tax_name, tax_rate)
  select v_id, (ord - 1)::integer, coalesce(item ->> 'name', ''), coalesce(item ->> 'description', ''),
         coalesce((item ->> 'quantity')::numeric, 0), coalesce((item ->> 'rate_cents')::bigint, 0),
         coalesce(item ->> 'tax_name', ''), coalesce((item ->> 'tax_rate')::numeric, 0)
    from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) with ordinality as t(item, ord);


  -- Remember every item used, so it appears in the item picker next time.
  -- Existing saved items are left as they are (their price may have been edited on purpose).
  insert into public.items (account_id, name, rate_cents, tax_rate_id)
  select distinct on (lower(trim(it.name))) p_account_id, trim(it.name), it.rate_cents, it.tax_rate_id
    from public.invoice_items it
   where it.invoice_id = v_id and trim(it.name) <> ''
   order by lower(trim(it.name)), it.position
  on conflict (account_id, lower(name)) do nothing;

  perform public.recalc_invoice(v_id);
  return jsonb_build_object('id', v_id, 'action', v_action);
end;
$$;
