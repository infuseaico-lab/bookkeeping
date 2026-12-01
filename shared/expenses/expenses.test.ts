import { describe, expect, it } from 'vitest';
import { parseStatementCsv, parseStatementLines } from './statement';
import { categorize, merchantKey, merchantName } from './categorize';
import { parseCsv } from '../import/parse';

// Same layout as a Bank of America business statement's extracted text (all names and numbers made up).
const statement = `BANK OF AMERICA
Your Business Advantage Fundamentals™ Banking
for March 1, 2026 to March 31, 2026 Account number: 1111 2222 3456
Account summary
Beginning balance on March 1, 2026 $1,000.00
Deposits and other credits 600.00
Withdrawals and other debits -183.45
Checks -250.00
Service fees -0.00
Ending balance on March 31, 2026 $1,166.55
Deposits and other credits
Date Description Amount
03/02/26 Zelle payment from ACME CO for "Invoice 12"; Conf# abc123 600.00
Total deposits and other credits $600.00
Withdrawals and other debits
Date Description Amount
03/03/26 Zelle payment to Pat Lee Conf# zz9 -50.00
Card account # XXXX XXXX XXXX 9999
03/04/26 CHECKCARD 0303 TST* SUNNY CAFE - 2 SPRINGFIELD CA 24137466285100430529423
CKCD 5812 XXXXXXXXXXXX9999 XXXX XXXX XXXX 9999 -23.79
03/05/26 PMNT SENT 0304 PAYPAL *JO DOE San Jose CA CKCD 4829 XXXXXXXXXXXX9999 XXXX XXXX-10.00
XXXX 9999
continued on the next page
Cash back deals are better than ever.
Find more cash back deals from thousands of top brands.
Page 3 of 6
ACME LLC | Account # 1111 2222 3456 | March 1, 2026 to March 31, 2026
Withdrawals and other debits - continued
Date Description Amount
03/06/26 PURCHASE 0306 OPENAI *CHATGPT SUBSCR OPENAI.COM CA -20.00
03/06/26 PURCHASE 0306 OPENAI *CHATGPT SUBSCR OPENAI.COM CA -20.00
03/09/26 CHECKCARD 0308 FASTGAS 12 SPRINGFIELD CA CKCD 5542 XXXXXXXXXXXX9999 XXXX -59.66
Subtotal for card account # XXXX XXXX XXXX 9999 -$133.45
Total withdrawals and other debits -$183.45
Checks
Date Check # Amount Date Check # Amount
03/10/26 1001 -200.00 03/12/26 1002 -50.00
Total checks -$250.00
Service fees
The Monthly Fee on your account was waived.
Daily ledger balances
Date Balance ($) Date Balance($)
03/02 1,600.00 03/03 1,550.00`.split('\n');

describe('PDF statement text', () => {
  const p = parseStatementLines(statement);

  it('reads the account, period and summary', () => {
    expect(p).toMatchObject({ bank: 'Bank of America', accountLast4: '3456', periodStart: '2026-03-01', periodEnd: '2026-03-31', statedDebitCents: 43345 });
  });

  it('finds every debit, joins wrapped lines, and ignores promo text and page furniture', () => {
    expect(p.debits.map((d) => [d.date, d.amount_cents])).toEqual([
      ['2026-03-03', 5000],
      ['2026-03-04', 2379],
      ['2026-03-05', 1000],
      ['2026-03-06', 2000],
      ['2026-03-06', 2000],
      ['2026-03-09', 5966],
      ['2026-03-10', 20000],
      ['2026-03-12', 5000],
    ]);
    expect(p.debits[1].description).toMatch(/SUNNY CAFE.*CKCD 5812/);
    expect(p.debits[2].description).not.toMatch(/Cash back/);
    expect(p.debits[6].description).toBe('Check #1001');
    expect(p.credits).toHaveLength(1);
    expect(p.warnings).toEqual([]);
  });

  it('gives identical charges distinct, repeatable fingerprints', () => {
    const [a, b] = [p.debits[3].fingerprint, p.debits[4].fingerprint];
    expect(a).not.toBe(b);
    expect(parseStatementLines(statement).debits[4].fingerprint).toBe(b);
  });

  it('warns when the found transactions do not add up to the statement', () => {
    const missing = parseStatementLines(statement.filter((l) => !l.includes('FASTGAS')));
    expect(missing.warnings.join()).toMatch(/add up to 3.*says 433.45/);
  });
});

describe('CSV exports', () => {
  it('Bank of America style: summary block on top, signed Amount column', () => {
    const csv = `Description,,Summary Amt.
Beginning balance as of 03/01/2026,,"1,000.00"

Date,Description,Amount,Running Bal.
03/01/2026,Beginning balance as of 03/01/2026,,"1,000.00"
03/02/2026,"Zelle payment from ACME","600.00","1,600.00"
03/04/2026,"CHECKCARD 0303 TST* SUNNY CAFE CKCD 5812","-23.79","1,576.21"`;
    const p = parseStatementCsv(parseCsv(csv));
    expect(p.debits).toHaveLength(1);
    expect(p.debits[0]).toMatchObject({ date: '2026-03-04', amount_cents: 2379 });
    expect(p.credits).toHaveLength(1);
  });

  it('separate Debit and Credit columns', () => {
    const p = parseStatementCsv(parseCsv(`Posting Date,Description,Debit,Credit\n03/05/2026,Office rent,1500.00,\n03/06/2026,Refund,,20.00`));
    expect(p.debits.map((d) => d.amount_cents)).toEqual([150000]);
    expect(p.credits.map((d) => d.amount_cents)).toEqual([2000]);
  });
});

describe('categories', () => {
  it('uses keywords, then the card merchant code, else Uncategorized', () => {
    expect(categorize('PURCHASE 0306 OPENAI *CHATGPT SUBSCR OPENAI.COM CA')).toMatchObject({ category: 'Software & subscriptions', source: 'keyword' });
    expect(categorize('CHECKCARD 0308 FASTGAS 12 SPRINGFIELD CA CKCD 5542 XXXX')).toMatchObject({ category: 'Fuel & auto', source: 'mcc' });
    expect(categorize('Zelle payment to Pat Lee Conf# zz9').category).toBe('Payments to people');
    expect(categorize('T-MOBILE AUTOPAY').category).toBe('Phone & internet');
    expect(categorize('FIRST NATIONAL SOMETHING').category).toBe('Uncategorized');
  });

  it('a remembered rule beats everything else', () => {
    const rules = [{ match: merchantKey('CHECKCARD 0303 TST* SUNNY CAFE - 2 SPRINGFIELD CA CKCD 5812'), category: 'Advertising & marketing' }];
    expect(categorize('CHECKCARD 0401 TST* SUNNY CAFE - 9 OTHERTOWN CA CKCD 5812', rules)).toMatchObject({ category: 'Advertising & marketing', source: 'rule' });
  });

  it('cleans merchant names so branches of one merchant share a key', () => {
    expect(merchantName('CHECKCARD 0303 TST* SUNNY CAFE - 2 SPRINGFIELD CA 2413 CKCD 5812')).toBe('Sunny Cafe');
    expect(merchantName('PURCHASE 1009 AMAZON MKTPL*5E7Q334R0 Amzn.com/billWA')).toBe('Amazon');
    expect(merchantName('WHOLEFDS WDH 1 10/10 #000789700 PURCHASE WHOLEFDS WDH 100')).toBe('Whole Foods');
    expect(merchantName('Zelle payment to Pat Lee Conf# zz9')).toBe('Zelle: Pat Lee');
    expect(merchantKey('CHECKCARD 0401 TST* SUNNY CAFE - 9 OTHERTOWN')).toBe(merchantKey('CHECKCARD 0303 TST* SUNNY CAFE - 2 SPRINGFIELD'));
  });
});
