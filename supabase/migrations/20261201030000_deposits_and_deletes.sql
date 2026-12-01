-- =============================================================================
-- 1. Partial payment requests (deposits) and client-chosen partial payments.
-- 2. Full deletion: any invoice can be deleted (its payments go with it), and a
--    client can be deleted together with its invoices in one step.
-- =============================================================================

alter table public.invoices
  add column deposit_type text not null default 'none' check (deposit_type in ('none', 'percent', 'fixed')),
  add column deposit_percent numeric(7,3) not null default 0 check (deposit_percent >= 0 and deposit_percent <= 100),
  add column deposit_fixed_cents bigint not null default 0 check (deposit_fixed_cents >= 0),
  -- Amount requested up front, recalculated with the totals.
  add column deposit_cents bigint not null default 0,
  -- Let the client choose how much to pay online.
  add column allow_partial_payments boolean not null default false;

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

  update public.invoice_items
     set tax_cents = case when v_subtotal = 0 then 0
       else public.round_div(line_total_cents::numeric * (v_subtotal - v_discount) * tax_rate,
                             v_subtotal::numeric * 100) end
   where invoice_id = p_invoice_id;

  select coalesce(sum(tax_cents), 0) into v_tax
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
      (p ->> 'due_date')::date, coalesce(p ->> 'payment_terms', 'net_30'),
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
      payment_terms        = coalesce(p ->> 'payment_terms', 'net_30'),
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

-- invoice_list selects i.*, so it is recreated to pick up the new columns.
drop view public.invoice_list;
create view public.invoice_list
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
grant select on public.invoice_list to authenticated;

-- Any invoice may be deleted by its owner (previously drafts only).
drop policy invoices_delete on public.invoices;
create policy invoices_delete on public.invoices for delete to authenticated
  using (account_id = public.current_account_id());

-- Delete a client; with p_with_invoices, its invoices (and their items and
-- payments) are deleted in the same transaction. RLS limits it to own rows.
create or replace function public.delete_client(p_client_id uuid, p_with_invoices boolean default false)
returns void
language plpgsql
set search_path = public
as $$
begin
  if p_with_invoices then
    delete from public.invoices where client_id = p_client_id;
  end if;
  delete from public.clients where id = p_client_id;
  if not found then
    raise exception 'Client not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.delete_client(uuid, boolean) from public, anon;
grant execute on function public.delete_client(uuid, boolean) to authenticated;
