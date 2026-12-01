/**
 * Sort bank transactions into expense categories.
 * Order of precedence: the account's own rules (learned when someone re-categorises a merchant),
 * then merchant keywords, then the card network's merchant category code (MCC, "CKCD 5812"
 * on Bank of America statements), then "Uncategorized".
 */

export const CATEGORIES = [
  'Advertising & marketing',
  'Software & subscriptions',
  'Payments to people',
  'Professional services',
  'Meals & dining',
  'Groceries',
  'Fuel & auto',
  'Parking & tolls',
  'Travel',
  'Shopping & supplies',
  'Phone & internet',
  'Health & pharmacy',
  'Entertainment',
  'Bank fees & adjustments',
  'Taxes & licenses',
  'Transfers (not an expense)',
  'Uncategorized',
] as const;

export const UNCATEGORIZED = 'Uncategorized';
/** Money moved between your own accounts: listed, but left out of spending totals. */
export const NOT_SPENDING = new Set(['Transfers (not an expense)']);

export interface Rule {
  match: string; // lower-case text that appears in the description
  category: string;
}

// Merchant keywords (checked against the upper-cased description). First match wins.
const KEYWORDS: [RegExp, string][] = [
  [/OPENAI|ANTHROPIC|CHATGPT|NETLIFY|VERCEL|GITHUB|FRESHBOOKS|QUICKBOOKS|GODADDY|NAMECHEAP|SQUARESPACE|WIX\.COM|SHOPIFY|ADOBE|CANVA|FIGMA|NOTION|SLACK|ZOOM\.US|DROPBOX|GOOGLE \*(GSUITE|WORKSPACE|CLOUD)|MICROSOFT|\bAWS\b|AMAZON WEB SERVICES|DIGITALOCEAN|CLOUDFLARE|CALLRAIL|CALLFIRE|NUMBERBARN|MAPSCRAPER|PDF-SUPPORT|SEMRUSH|AHREFS|MAILCHIMP|HUBSPOT|ZAPIER|AMAZON PRIME|APPLE\.COM\/BILL|SPOTIFY BUSINESS/, 'Software & subscriptions'],
  [/GOOGLE \*ADS|FACEBK|FACEBOOK|META ADS|LINKEDIN ADS|\bYELP\b|NEXTDOOR|THUMBTACK|\bANGI\b|VISTAPRINT/, 'Advertising & marketing'],
  [/ZELLE PAYMENT TO|VENMO|REMITLY|WISE US|WISE INC|VISA DIRECT|PMNT SENT|CASH APP|UPWORK|FIVERR/, 'Payments to people'],
  [/ADJUSTMENT|SERVICE FEE|MONTHLY FEE|MAINTENANCE FEE|OVERDRAFT|NSF FEE|WIRE FEE|ATM FEE|FOREIGN TRANSACTION FEE/, 'Bank fees & adjustments'],
  [/SMARTCREDIT|ACCOUNTING|BOOKKEEP|\bCPA\b|LAW OFFICE|ATTORNEY|LEGALZOOM|NOTARY/, 'Professional services'],
  [/\bIRS\b|FRANCHISE TAX|\bFTB\b|\bDMV\b|SECRETARY OF STATE|CITY OF .* LICENSE/, 'Taxes & licenses'],
  [/ONLINE TRANSFER|TRANSFER TO|TRANSFER FROM|TRANSFER CHK|TRANSFER SAV|CREDIT CARD PAYMENT|CARDMEMBER SERV|BANK OF AMERICA CREDIT CARD/, 'Transfers (not an expense)'],
  [/FUEL|SHELL OIL|CHEVRON|EXXON|\bMOBIL\b|\bARCO\b|SPEEDWAY|VALERO|CAR WASH|JIFFY LUBE|AUTOZONE|O'REILLY AUTO/, 'Fuel & auto'],
  [/PARKING|LADOT|PARKMOBILE|TOLL|FASTRAK|E-ZPASS/, 'Parking & tolls'],
  [/UBER EATS|DOORDASH|GRUBHUB|POSTMATES/, 'Meals & dining'],
  [/\bUBER\b|\bLYFT\b|AIRBNB|HOTEL|MOTEL|MARRIOTT|HILTON|HYATT|EXPEDIA|BOOKING\.COM|\bSIXT\b|HERTZ|\bAVIS\b|ENTERPRISE RENT|DELTA AIR|UNITED AIR|AMERICAN AIR|SOUTHWEST|ALASKA AIR|JETBLUE|AMTRAK/, 'Travel'],
  [/CVS|WALGREENS|RITE AID|PHARMACY|MEDICAL|DENTAL|CLINIC/, 'Health & pharmacy'],
  [/VERIZON|AT&T|T-MOBILE|COMCAST|XFINITY|SPECTRUM|COX COMM|GOOGLE FI|RINGCENTRAL|GRASSHOPPER/, 'Phone & internet'],
  [/TRADER JOE|WHOLEFDS|WHOLE FOODS|VONS|RALPHS|EREWHON|SAFEWAY|ALBERTSONS|SPROUTS|KOSHER|GROCER|SUPER SAL|MARKET/, 'Groceries'],
  [/STARBUCKS|PEET'S|NESPRESSO|DOORDASH|UBER EATS|GRUBHUB|POSTMATES|MCDONALD|CHIPOTLE|SUSHI|PIZZA|CAFE|BAGUETTE|RESTAURANT|BISTRO|GRILL|TST\*/, 'Meals & dining'],
  [/AMAZON|AMZN|TARGET|WALMART|COSTCO|ROSS STORES|MARSHALLS|TJ MAXX|BEST BUY|STAPLES|OFFICE DEPOT|HOME DEPOT|LOWE'S|IKEA|KLARNA/, 'Shopping & supplies'],
  [/MUSEUM|NETFLIX|HULU|SPOTIFY|CINEMA|THEATER|TICKETMASTER|WINE|SPIRITS|LIQUOR/, 'Entertainment'],
];

/** Merchant category codes (ISO 18245) to categories. */
function mccCategory(mcc: number): string | null {
  if ([5812, 5813, 5814].includes(mcc)) return 'Meals & dining';
  if ([5411, 5422, 5441, 5451, 5462, 5499].includes(mcc)) return 'Groceries';
  if ([5541, 5542, 5983, 7531, 7538, 7542, 5533].includes(mcc)) return 'Fuel & auto';
  if ([7523, 4784].includes(mcc)) return 'Parking & tolls';
  if ((mcc >= 3000 && mcc <= 3999) || [4111, 4112, 4121, 4131, 4411, 4511, 4722, 7011, 7512, 7513].includes(mcc)) return 'Travel';
  if ([4812, 4814, 4899].includes(mcc)) return 'Phone & internet';
  if ([4816, 5045, 5734, 5815, 5817, 5818, 7372, 7379].includes(mcc)) return 'Software & subscriptions';
  if ([7311, 7333, 7338].includes(mcc)) return 'Advertising & marketing';
  if ([7321, 7392, 7399, 8111, 8931, 8999].includes(mcc)) return 'Professional services';
  if ([4829, 6051, 6012, 6540].includes(mcc)) return 'Payments to people';
  if ([5912, 8011, 8021, 8062, 8099].includes(mcc)) return 'Health & pharmacy';
  if ([5921, 7832, 7922, 7991, 7996, 7997].includes(mcc)) return 'Entertainment';
  if ([5044, 5111, 5943, 5200, 5251, 5310, 5311, 5331, 5399, 5651, 5691, 5699, 5732, 5942, 5964, 5999].includes(mcc)) return 'Shopping & supplies';
  if ([9311, 9399, 9222].includes(mcc)) return 'Taxes & licenses';
  return null;
}

export function mccOf(description: string): number | null {
  const m = /\bCKCD (\d{4})\b/.exec(description) ?? /\bMCC[: ]?(\d{4})\b/i.exec(description);
  return m ? Number(m[1]) : null;
}

/**
 * A short, readable merchant name from a raw statement line, e.g.
 * "CHECKCARD 1013 TST* GRECO'S NEW YORK P TARZANA CA 2413…" -> "Greco's New York".
 * Also used as the key when a category is remembered for a merchant.
 */
export function merchantName(description: string): string {
  let s = description.toUpperCase();
  s = s.replace(/^(CHECKCARD|PURCHASE|PMNT SENT|PMNT RCVD|RECURRING|POS|DEBIT CARD PURCHASE|CARD PURCHASE)\s+\d{4}\s+/, '');
  s = s.replace(/^(CHECKCARD|PURCHASE)\s+/, '');
  s = s.replace(/\s+CKCD \d{4}.*$/, '');
  s = s.replace(/\bX{4,}[X\d ]*/g, ' ');
  s = s.replace(/\bCONF# ?\S+/g, ' ');
  if (/^ZELLE PAYMENT TO\s+/.test(s)) return titleCase(`Zelle: ${s.replace(/^ZELLE PAYMENT TO\s+/, '').trim()}`);
  s = s.replace(/^(TST\*|TST \*|SQ \*|SP |PAYPAL \*|AMAZON MKTPL\*|AMZN MKTP US\*|PY \*)\s*/, (m) => (m.startsWith('AMAZON') || m.startsWith('AMZN') ? 'AMAZON ' : ''));
  if (/^AMAZON( |\.COM)|^AMZN/.test(s)) return /PRIME/.test(s) ? 'Amazon Prime' : 'Amazon';
  s = s.replace(/\*.*$/, ''); // "OPENAI *CHATGPT SUBSCR" -> "OPENAI"
  s = s.replace(/\s\d{2}\/\d{2}\b.*$/, ''); // "TRADER JOE S # 10/01 #000153885 PURCHASE …"
  s = s.replace(/\s#\s*\d*.*$/, '');
  s = s.replace(/\s+\d[\d-]{5,}.*$/, ''); // phone numbers / reference numbers and what follows
  s = s.replace(/\s+(DES|ID|INDN|CO ID):.*$/, '');
  s = s.replace(/\s+[A-Z]{2}\s*$/, ''); // trailing state code
  s = s.replace(/\bWWW\./g, '').replace(/\.(COM|NET|ORG|IO|CO)\w*/g, ''); // domains -> names
  s = s.split(' - ')[0]; // "PARIS BAGUETTE - E ENCINO" -> "PARIS BAGUETTE"
  s = s.replace(/\s+VISA DIRECT\b.*$/, '');
  for (const [re, name] of ALIASES) s = s.replace(re, name);
  const words = s
    .split(/\s+/)
    .filter(Boolean)
    // drop store numbers and codes ("T-0288", "176", "DGN9GRGX3") and a stray state code
    .filter((w, i) => i === 0 || (!/\d/.test(w) && w !== 'CA'));
  const kept = words.filter((w, i) => i === 0 || w !== words[i - 1]).slice(0, 3);
  return titleCase(kept.join(' ')) || titleCase(description.slice(0, 30));
}

const ALIASES: [RegExp, string][] = [
  [/^WHOLEFDS\b.*/, 'WHOLE FOODS'],
  [/^RMTLY\b.*/, 'REMITLY'],
  [/\bJOE S\b/, "JOE'S"],
  [/^CVS\/PHARMACY\b.*/, 'CVS PHARMACY'],
];

function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/'S\b/g, "'s");
}

/** The lower-case key used to remember a category for a merchant: the first two words of its name. */
export const merchantKey = (description: string) => merchantName(description).toLowerCase().split(' ').slice(0, 2).join(' ');

export function categorize(description: string, rules: Rule[] = []): { category: string; source: 'rule' | 'keyword' | 'mcc' | 'none' } {
  const lower = description.toLowerCase();
  const key = merchantKey(description);
  const rule = rules.find((r) => r.match && (key === r.match || lower.includes(r.match)));
  if (rule) return { category: rule.category, source: 'rule' };
  const upper = description.toUpperCase();
  for (const [re, cat] of KEYWORDS) if (re.test(upper)) return { category: cat, source: 'keyword' };
  const mcc = mccOf(description);
  const byMcc = mcc ? mccCategory(mcc) : null;
  if (byMcc) return { category: byMcc, source: 'mcc' };
  return { category: UNCATEGORIZED, source: 'none' };
}
