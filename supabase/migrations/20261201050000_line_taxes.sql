-- =============================================================================
-- Up to two taxes per line item (like FreshBooks), each calculated separately,
-- and an optional tax number (e.g. a GST/VAT registration) on each tax.
-- =============================================================================

alter table public.tax_rates add column number text not null default '';

alter table public.invoice_items
  add column tax_number   text not null default '',
  add column tax2_rate_id uuid references public.tax_rates (id) on delete set null,
  add column tax2_name    text not null default '',
  add column tax2_rate    numeric(7,3) not null default 0 check (tax2_rate >= 0 and tax2_rate <= 100),
  add column tax2_number  text not null default '',
  add column tax2_cents   bigint not null default 0;

alter table public.items add column tax2_rate_id uuid references public.tax_rates (id) on delete set null;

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
  v_total    bigint;
  v_deposit  bigint;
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

  -- Each of a line's (up to two) taxes is worked out and rounded on its own.
  update public.invoice_items
     set tax_cents = case when v_subtotal = 0 then 0
       else public.round_div(line_total_cents::numeric * (v_subtotal - v_discount) * tax_rate,
                             v_subtotal::numeric * 100) end,
         tax2_cents = case when v_subtotal = 0 then 0
       else public.round_div(line_total_cents::numeric * (v_subtotal - v_discount) * tax2_rate,
                             v_subtotal::numeric * 100) end
   where invoice_id = p_invoice_id;

  select coalesce(sum(tax_cents + tax2_cents), 0) into v_tax
    from public.invoice_items where invoice_id = p_invoice_id;

  select coalesce(sum(amount_cents), 0) into v_paid
    from public.payments where invoice_id = p_invoice_id;

  v_total := v_subtotal - v_discount + v_tax;

  -- Deposit / partial payment requested up front (mirrors depositAmount in shared/calc.ts).
  v_deposit := case v_inv.deposit_type
    when 'percent' then public.round_div(v_total * v_inv.deposit_percent, 100)
    when 'fixed'   then v_inv.deposit_fixed_cents
    else 0 end;
  v_deposit := greatest(0, least(v_deposit, v_total));

  update public.invoices
     set subtotal_cents    = v_subtotal,
         discount_cents    = v_discount,
         tax_cents         = v_tax,
         total_cents       = v_total,
         deposit_cents     = v_deposit,
         amount_paid_cents = v_paid
   where id = p_invoice_id;
end;
$$;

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
                                    tax_rate_id, tax_name, tax_rate, tax_number,
                                    tax2_rate_id, tax2_name, tax2_rate, tax2_number)
  select v_id, (ord - 1)::integer, coalesce(item ->> 'name', ''), coalesce(item ->> 'description', ''),
         coalesce((item ->> 'quantity')::numeric, 0), coalesce((item ->> 'rate_cents')::bigint, 0),
         nullif(item ->> 'tax_rate_id', '')::uuid, coalesce(item ->> 'tax_name', ''),
         coalesce((item ->> 'tax_rate')::numeric, 0), coalesce(item ->> 'tax_number', ''),
         nullif(item ->> 'tax2_rate_id', '')::uuid, coalesce(item ->> 'tax2_name', ''),
         coalesce((item ->> 'tax2_rate')::numeric, 0), coalesce(item ->> 'tax2_number', '')
    from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) with ordinality as t(item, ord);


  -- Remember every item used, so it appears in the item picker next time.
  -- Existing saved items are left as they are (their price may have been edited on purpose).
  insert into public.items (account_id, name, rate_cents, tax_rate_id, tax2_rate_id)
  select distinct on (lower(trim(it.name))) v_account.id, trim(it.name), it.rate_cents, it.tax_rate_id, it.tax2_rate_id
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

  insert into public.invoice_items (invoice_id, position, name, description, quantity, rate_cents,
                                    tax_name, tax_rate, tax2_name, tax2_rate)
  select v_id, (ord - 1)::integer, coalesce(item ->> 'name', ''), coalesce(item ->> 'description', ''),
         coalesce((item ->> 'quantity')::numeric, 0), coalesce((item ->> 'rate_cents')::bigint, 0),
         coalesce(item ->> 'tax_name', ''), coalesce((item ->> 'tax_rate')::numeric, 0),
         coalesce(item ->> 'tax2_name', ''), coalesce((item ->> 'tax2_rate')::numeric, 0)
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
