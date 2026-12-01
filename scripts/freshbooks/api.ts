/** Minimal FreshBooks Accounting API client: identity, paginated lists, retry with backoff. */
import type { FbClient, FbInvoice, FbPayment } from '../../shared/import/freshbooksApi';
import type { FreshbooksSource } from '../../shared/import/freshbooksImporter';
import { apiBase, type FreshbooksAuth } from './auth';

const PER_PAGE = 100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Business {
  name: string;
  account_id: string;
}

export class FreshbooksApi implements FreshbooksSource {
  constructor(
    private auth: FreshbooksAuth,
    private accountId = '',
  ) {}

  setAccountId(id: string) {
    this.accountId = id;
  }

  async get(path: string, query: [string, string][] = []): Promise<unknown> {
    const url = new URL(path, apiBase());
    for (const [k, v] of query) url.searchParams.append(k, v);
    let refreshed = false;
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${await this.auth.accessToken()}`, Accept: 'application/json', 'Api-Version': 'alpha' },
      });
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        this.auth.invalidate();
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 6) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const wait = retryAfter > 0 ? retryAfter * 1000 : Math.min(30_000, 1000 * 2 ** (attempt - 1));
        console.warn(`FreshBooks answered ${res.status}; retrying in ${Math.round(wait / 1000)}s…`);
        await sleep(wait);
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new Error(`FreshBooks GET ${url.pathname} failed (${res.status}): ${text.slice(0, 300)}`);
      return JSON.parse(text);
    }
  }

  async businesses(): Promise<Business[]> {
    const me = (await this.get('/auth/api/v1/users/me')) as {
      response?: { business_memberships?: { business?: { name?: string; account_id?: string } }[] };
    };
    return (me.response?.business_memberships ?? [])
      .map((m) => ({ name: m.business?.name ?? '', account_id: m.business?.account_id ?? '' }))
      .filter((b) => b.account_id);
  }

  /** Fetch every page of a list endpoint. */
  async list<T>(path: string, key: string, extra: [string, string][] = []): Promise<T[]> {
    const all: T[] = [];
    for (let page = 1; ; page++) {
      const json = (await this.get(path, [...extra, ['page', String(page)], ['per_page', String(PER_PAGE)]])) as {
        response?: { result?: Record<string, unknown> & { pages?: number } };
      };
      const result = json.response?.result ?? {};
      const items = (result[key] as T[] | undefined) ?? [];
      all.push(...items);
      const pages = Number(result.pages ?? 1);
      if (page >= pages || items.length === 0) break;
    }
    return all;
  }

  /** Active records, plus archived ones (vis_state 2), de-duplicated by id. */
  private async listWithArchived<T extends { id?: unknown }>(path: string, key: string, extra: [string, string][] = []): Promise<T[]> {
    const active = await this.list<T>(path, key, extra);
    let archived: T[] = [];
    try {
      archived = await this.list<T>(path, key, [...extra, ['search[vis_state]', '2']]);
    } catch (e) {
      console.warn(`Could not list archived ${key}: ${(e as Error).message}`);
    }
    const seen = new Set(active.map((x) => String(x.id)));
    return [...active, ...archived.filter((x) => !seen.has(String(x.id)))];
  }

  private base() {
    if (!this.accountId) throw new Error('FreshBooks account id not set');
    return `/accounting/account/${encodeURIComponent(this.accountId)}`;
  }

  listClients() {
    return this.listWithArchived<FbClient>(`${this.base()}/users/clients`, 'clients');
  }
  listInvoices() {
    return this.listWithArchived<FbInvoice>(`${this.base()}/invoices/invoices`, 'invoices', [['include[]', 'lines']]);
  }
  listPayments() {
    return this.list<FbPayment>(`${this.base()}/payments/payments`, 'payments');
  }
}
