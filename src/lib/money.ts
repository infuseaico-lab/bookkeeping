/** Parse a user-entered amount ("1,234.5", "$20") into integer cents. Returns null if invalid. */
export function parseMoney(input: string): number | null {
  const cleaned = input.replace(/[\s,$€£]/g, '');
  if (cleaned === '') return null;
  if (!/^-?\d*(\.\d{0,2})?$/.test(cleaned) || cleaned === '.' || cleaned === '-') return null;
  const negative = cleaned.startsWith('-');
  const [whole, frac = ''] = cleaned.replace('-', '').split('.');
  const cents = Number(whole || '0') * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

/** Cents to an editable string without currency symbols: 123456 -> "1234.56". */
export function centsToInput(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  return `${neg ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Parse a decimal with up to 3 places (quantities, percentages). */
export function parseDecimal(input: string, maxDecimals = 3): number | null {
  const cleaned = input.replace(/[\s,%]/g, '');
  if (cleaned === '') return null;
  const re = new RegExp(`^\\d*(\\.\\d{0,${maxDecimals}})?$`);
  if (!re.test(cleaned) || cleaned === '.') return null;
  return Number(cleaned);
}
