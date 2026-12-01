-- =============================================================================
-- FreshBooks import support
-- Each imported record keeps its FreshBooks id so re-running an import updates
-- the same rows instead of creating duplicates.
-- =============================================================================

alter table public.clients  add column freshbooks_id text;
alter table public.invoices add column freshbooks_id text;
alter table public.payments add column freshbooks_id text;

alter table public.clients  add constraint clients_freshbooks_unique  unique (account_id, freshbooks_id);
alter table public.invoices add constraint invoices_freshbooks_unique unique (account_id, freshbooks_id);
alter table public.payments add constraint payments_freshbooks_unique unique (account_id, freshbooks_id);

-- -----------------------------------------------------------------------------
-- import_freshbooks_invoice(account, payload)
-- Creates or updates one invoice with its line items in a single transaction,
-- keeps the original number/dates, sets the sent/viewed lifecycle, and
-- recalculates totals. Matching order: freshbooks_id, then an unlinked invoice
-- with the same number (which gets linked). Server-side only (service role).
--
-- p = { freshbooks_id, client_id, invoice_number, issue_date, due_date,
--       payment_terms, po_number, discount_type, discount_percent,
--       discount_fixed_cents, notes, terms, sent_at, viewed_at,
--       items: [{ description, quantity, rate_cents, tax_name, tax_rate }] }
-- Returns { id, action } where action is imported | updated | linked | skipped_void.
-- -----------------------------------------------------------------------------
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

  insert into public.invoice_items (invoice_id, position, description, quantity, rate_cents, tax_name, tax_rate)
  select v_id, (ord - 1)::integer, coalesce(item ->> 'description', ''),
         coalesce((item ->> 'quantity')::numeric, 0), coalesce((item ->> 'rate_cents')::bigint, 0),
         coalesce(item ->> 'tax_name', ''), coalesce((item ->> 'tax_rate')::numeric, 0)
    from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) with ordinality as t(item, ord);

  perform public.recalc_invoice(v_id);
  return jsonb_build_object('id', v_id, 'action', v_action);
end;
$$;

revoke all on function public.import_freshbooks_invoice(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.import_freshbooks_invoice(uuid, jsonb) to service_role;
