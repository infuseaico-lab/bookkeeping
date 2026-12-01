-- =============================================================================
-- Appearance theme per account ('standard' or 'dog'). It also styles the
-- public invoice page the account's clients see, so it is returned there too.
-- =============================================================================

alter table public.accounts
  add column theme text not null default 'standard' check (theme in ('standard', 'dog'));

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
      'currency', a.currency, 'date_format', a.date_format, 'stripe_enabled', a.stripe_enabled,
      'theme', a.theme)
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
