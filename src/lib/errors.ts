interface PgLikeError {
  code?: string;
  message?: string;
  details?: string;
}

/** Turn Supabase/Postgres errors into messages a user can act on. */
export function friendlyError(err: unknown): string {
  if (!err) return 'Something went wrong.';
  const e = err as PgLikeError;
  const msg = e.message ?? String(err);
  if (e.code === '23505') {
    if (msg.includes('invoices_number_unique')) return 'That invoice number is already in use.';
    return 'That record already exists.';
  }
  if (e.code === '23503') {
    if (msg.includes('invoices_client_id_fkey')) return 'This client has invoices and cannot be deleted. Archive it instead.';
    return 'This record is still in use.';
  }
  if (e.code === '23514') {
    if (msg.includes('invoices_due_after_issue')) return 'Due date cannot be before the issue date.';
    if (msg.includes('clients_has_name')) return 'Enter a first name, last name, or company name.';
    return 'One of the values is not allowed.';
  }
  if (e.code === '42501' || msg.includes('row-level security')) return 'You do not have permission to do that.';
  if (msg.includes('Failed to fetch')) return 'Network error. Check your connection and try again.';
  return msg;
}
