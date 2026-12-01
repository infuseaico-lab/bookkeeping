import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES, fillTemplate, parseEmailList } from './email';

describe('email templates', () => {
  it('fills placeholders and leaves unknown ones as typed', () => {
    const vars = { contact_name: 'Jane', client_name: 'Acme', invoice_number: 'INV-7', amount_due: '$250.00', due_date: 'Dec 1, 2026', business_name: 'Brightline' };
    expect(fillTemplate(DEFAULT_TEMPLATES.invoice_subject, vars)).toBe('Invoice INV-7 from Brightline');
    expect(fillTemplate('Hi {contact_name}, {nope}', vars)).toBe('Hi Jane, {nope}');
    expect(fillTemplate(DEFAULT_TEMPLATES.reminder_message, vars)).toContain('$250.00 on invoice INV-7 was due Dec 1, 2026');
  });
  it('splits address lists and reports bad ones', () => {
    expect(parseEmailList('a@b.com, C@D.com; a@b.com bad@')).toEqual({ emails: ['a@b.com', 'c@d.com'], invalid: ['bad@'] });
  });
});
