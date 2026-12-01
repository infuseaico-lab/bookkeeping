-- =============================================================================
-- Expenses: transactions imported from bank statements (or added by hand),
-- sorted into categories. Statement files themselves are not stored; only the
-- transactions that were imported.
-- =============================================================================

-- One row per uploaded statement, so its transactions can be reviewed or removed together.
create table public.expense_imports (
  id                uuid primary key default gen_random_uuid(),
  account_id        uuid not null default public.current_account_id() references public.accounts (id) on delete cascade,
  file_name         text not null default '',
  bank              text not null default '',
  account_last4     text not null default '',
  period_start      date,
  period_end        date,
  transaction_count integer not null default 0,
  total_cents       bigint not null default 0,
  created_at        timestamptz not null default now()
);
create index expense_imports_account_idx on public.expense_imports (account_id, created_at desc);

create table public.expenses (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null default public.current_account_id() references public.accounts (id) on delete cascade,
  import_id     uuid references public.expense_imports (id) on delete cascade,
  expense_date  date not null,
  description   text not null,                -- as printed on the statement
  merchant      text not null default '',     -- cleaned-up name for display
  amount_cents  bigint not null check (amount_cents > 0),
  category      text not null default 'Uncategorized' check (length(trim(category)) > 0),
  notes         text not null default '',
  -- Same transaction uploaded again (same statement twice) has the same fingerprint and is skipped.
  fingerprint   text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint expenses_fingerprint_unique unique (account_id, fingerprint)
);
create index expenses_account_date_idx on public.expenses (account_id, expense_date desc);
create index expenses_account_category_idx on public.expenses (account_id, category);

create trigger expenses_touch before update on public.expenses
  for each row execute function public.touch_updated_at();

-- "Always file <merchant> under <category>": learned when someone re-categorises a merchant.
create table public.expense_rules (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null default public.current_account_id() references public.accounts (id) on delete cascade,
  match       text not null check (length(trim(match)) > 0),
  category    text not null check (length(trim(category)) > 0),
  created_at  timestamptz not null default now(),
  constraint expense_rules_match_unique unique (account_id, match)
);

alter table public.expense_imports enable row level security;
alter table public.expenses        enable row level security;
alter table public.expense_rules   enable row level security;

create policy expense_imports_all on public.expense_imports for all to authenticated
  using (account_id = public.current_account_id()) with check (account_id = public.current_account_id());
create policy expenses_all on public.expenses for all to authenticated
  using (account_id = public.current_account_id())
  with check (account_id = public.current_account_id()
              and (import_id is null or exists (select 1 from public.expense_imports i
                                                 where i.id = import_id and i.account_id = public.current_account_id())));
create policy expense_rules_all on public.expense_rules for all to authenticated
  using (account_id = public.current_account_id()) with check (account_id = public.current_account_id());
