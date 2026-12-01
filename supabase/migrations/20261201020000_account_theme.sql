-- =============================================================================
-- Appearance preference per account: dark (default), light, or follow the device.
-- Only the app itself uses it; invoices and the client-facing invoice page
-- always render light.
-- =============================================================================

alter table public.accounts
  add column theme text not null default 'dark' check (theme in ('light', 'dark', 'system'));
