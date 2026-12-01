-- Invoice numbers start at 100: new accounts begin there, and existing accounts whose next
-- number is still below 100 jump to it (numbers already used are never reused or changed).
alter table public.accounts alter column next_invoice_number set default 100;
update public.accounts set next_invoice_number = 100 where next_invoice_number < 100;
