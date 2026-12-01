/**
 * A small PostgREST-compatible layer: turns the requests supabase-js makes
 * (`/rest/v1/<table>?select=…&col=eq.x&order=…`, `/rest/v1/rpc/<fn>`) into SQL.
 *
 * Safety: table and function names come from fixed lists, column names must be plain
 * identifiers and are quoted, and every value is a bound parameter. Queries run as the
 * caller (see db.ts), so row-level security limits what each person can touch.
 */
import { HttpError } from './env';
import type { Db } from './db';

export const TABLES = new Set([
  'accounts',
  'clients',
  'tax_rates',
  'invoices',
  'invoice_items',
  'payments',
  'items',
  'expenses',
  'expense_imports',
  'expense_rules',
  'invoice_emails',
  'invoice_list',
  'client_summary',
  'payment_list',
]);
const VIEWS = new Set(['invoice_list', 'client_summary', 'payment_list']);

/** How each callable function's result is returned. */
export const RPCS: Record<string, 'json' | 'scalar' | 'void'> = {
  get_public_invoice: 'json',
  mark_invoice_viewed: 'void',
  save_invoice: 'scalar',
  delete_client: 'void',
  recalc_invoice: 'void',
  import_freshbooks_invoice: 'json',
  account_id_for_email: 'scalar',
};

const IDENT = /^[a-z_][a-z0-9_]*$/;
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict']);

function ident(name: string): string {
  const n = name.trim();
  if (!IDENT.test(n)) throw new HttpError(400, `Invalid column name: ${n.slice(0, 40)}`);
  return `"${n}"`;
}

class Params {
  values: unknown[] = [];
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

function selectList(select: string | null, alias = 't'): string {
  const s = (select ?? '*').replace(/\s+/g, '');
  if (!s || s === '*') return `${alias}.*`;
  return s
    .split(',')
    .map((c) => {
      if (c === '*') return `${alias}.*`;
      if (c.includes('(') || c.includes(':') || c.includes('->')) throw new HttpError(400, 'Embedded or renamed columns are not supported.');
      return `${alias}.${ident(c)}`;
    })
    .join(', ');
}

/** Split "a,b,(c,d),\"e,f\"" on top-level commas. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let cur = '';
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === '(') depth++;
    if (!quoted && ch === ')') depth--;
    if (!quoted && depth === 0 && ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const unquote = (v: string) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1).replace(/\\"/g, '"') : v);
const OPS: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };

/** One filter: column + "op.value" (e.g. "eq.5", "not.is.null", "in.(a,b)", "ilike.*x*"). */
function condition(col: string, expr: string, p: Params): string {
  const c = `t.${ident(col)}`;
  let negate = false;
  let e = expr;
  if (e.startsWith('not.')) {
    negate = true;
    e = e.slice(4);
  }
  const dot = e.indexOf('.');
  if (dot < 0) throw new HttpError(400, `Invalid filter on ${col}.`);
  const op = e.slice(0, dot);
  const val = e.slice(dot + 1);
  let sql: string;
  if (op in OPS) sql = `${c} ${OPS[op]} ${p.add(unquote(val))}`;
  else if (op === 'like' || op === 'ilike') sql = `${c}::text ${op} ${p.add(unquote(val).replace(/\*/g, '%'))}`;
  else if (op === 'in') {
    const items = splitTop(val.replace(/^\(/, '').replace(/\)$/, '')).map(unquote);
    sql = items.length ? `${c} in (${items.map((v) => p.add(v)).join(', ')})` : 'false';
  } else if (op === 'is') {
    const v = val.toLowerCase();
    if (!['null', 'true', 'false', 'unknown'].includes(v)) throw new HttpError(400, `Invalid is-filter on ${col}.`);
    sql = `${c} is ${v}`;
  } else throw new HttpError(400, `Unsupported filter "${op}".`);
  return negate ? `not (${sql})` : sql;
}

function whereClause(params: URLSearchParams, p: Params): string {
  const parts: string[] = [];
  for (const [k, v] of params) {
    if (RESERVED.has(k)) continue;
    if (k === 'or' || k === 'and') {
      const inner = splitTop(v.replace(/^\(/, '').replace(/\)$/, '')).map((item) => {
        const i = item.indexOf('.');
        if (i < 0) throw new HttpError(400, 'Invalid or-filter.');
        return condition(item.slice(0, i), item.slice(i + 1), p);
      });
      if (inner.length) parts.push(`(${inner.join(k === 'or' ? ' or ' : ' and ')})`);
    } else parts.push(condition(k, v, p));
  }
  return parts.length ? `where ${parts.join(' and ')}` : '';
}

function orderClause(order: string | null): string {
  if (!order) return '';
  const keys = order.split(',').map((part) => {
    const [col, ...mods] = part.split('.');
    let sql = `t.${ident(col)}`;
    if (mods.includes('desc')) sql += ' desc';
    if (mods.includes('nullsfirst')) sql += ' nulls first';
    if (mods.includes('nullslast')) sql += ' nulls last';
    return sql;
  });
  return `order by ${keys.join(', ')}`;
}

function intParam(v: string | null, name: string): number | null {
  if (v === null) return null;
  if (!/^\d+$/.test(v)) throw new HttpError(400, `Invalid ${name}.`);
  return Number(v);
}

function preferences(req: Request) {
  const prefer = req.headers.get('prefer') ?? '';
  return {
    representation: prefer.includes('return=representation'),
    count: prefer.includes('count=exact') || prefer.includes('count=planned') || prefer.includes('count=estimated'),
    merge: prefer.includes('resolution=merge-duplicates'),
    ignore: prefer.includes('resolution=ignore-duplicates'),
  };
}

function rowsResponse(req: Request, rows: unknown[], status: number, extraHeaders: Record<string, string> = {}): Response {
  const accept = req.headers.get('accept') ?? '';
  const headers = { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders };
  if (accept.includes('vnd.pgrst.object')) {
    if (rows.length !== 1) {
      return new Response(
        JSON.stringify({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null }),
        { status: 406, headers },
      );
    }
    return new Response(req.method === 'HEAD' ? null : JSON.stringify(rows[0]), { status, headers });
  }
  return new Response(req.method === 'HEAD' ? null : JSON.stringify(rows), { status, headers });
}

async function jsonRows(db: Db, sql: string, values: unknown[]): Promise<unknown[]> {
  const r = await db.query(sql, values);
  return JSON.parse(r.rows[0]?.body ?? '[]');
}

/** Handle /rest/v1/<table>. */
export async function handleTable(db: Db, req: Request, table: string, params: URLSearchParams): Promise<Response> {
  if (!TABLES.has(table)) throw new HttpError(404, `Unknown table ${table.slice(0, 40)}.`);
  const T = `public.${ident(table)}`;
  const method = req.method.toUpperCase();
  const pref = preferences(req);
  const p = new Params();

  if (method === 'GET' || method === 'HEAD') {
    const where = whereClause(params, p);
    const limit = intParam(params.get('limit'), 'limit');
    const offset = intParam(params.get('offset'), 'offset') ?? 0;
    const sql = `select coalesce(json_agg(r), '[]'::json)::text as body from (
      select ${selectList(params.get('select'))} from ${T} t ${where} ${orderClause(params.get('order'))}
      ${limit !== null ? `limit ${limit}` : ''} offset ${offset}) r`;
    const rows = await jsonRows(db, sql, p.values);
    const headers: Record<string, string> = {};
    let total = '*';
    if (pref.count) {
      const c = await db.query(`select count(*)::int as n from ${T} t ${where}`, p.values);
      total = String(c.rows[0].n);
    }
    headers['Content-Range'] = rows.length ? `${offset}-${offset + rows.length - 1}/${total}` : `*/${total}`;
    return rowsResponse(req, rows, 200, headers);
  }

  if (VIEWS.has(table)) throw new HttpError(405, 'This list is read-only.');
  const body = await req.json().catch(() => null);
  const returning = `returning ${selectList(pref.representation ? params.get('select') : 'id')}`;

  if (method === 'POST') {
    const rows: Record<string, unknown>[] = Array.isArray(body) ? body : body && typeof body === 'object' ? [body] : [];
    if (!rows.length) return rowsResponse(req, [], 201);
    const colsParam = params.get('columns');
    const cols = colsParam
      ? colsParam.split(',').map((c) => c.replace(/"/g, '').trim())
      : [...new Set(rows.flatMap((r) => Object.keys(r)))];
    if (!cols.length) throw new HttpError(400, 'Nothing to insert.');
    const colSql = cols.map(ident).join(', ');
    const data = p.add(JSON.stringify(rows));
    let conflict = '';
    if (pref.merge || pref.ignore) {
      const target = (params.get('on_conflict') ?? 'id').split(',').map((c) => c.trim());
      const updates = cols.filter((c) => !target.includes(c)).map((c) => `${ident(c)} = excluded.${ident(c)}`);
      conflict = `on conflict (${target.map(ident).join(', ')}) ${pref.merge && updates.length ? `do update set ${updates.join(', ')}` : 'do nothing'}`;
    }
    const sql = `with w as (
      insert into ${T} as t (${colSql}) select ${colSql} from json_populate_recordset(null::${T}, ${data}::json)
      ${conflict} ${returning})
      select coalesce(json_agg(w), '[]'::json)::text as body from w`;
    const out = await jsonRows(db, sql, p.values);
    return pref.representation ? rowsResponse(req, out, 201) : new Response(null, { status: 201 });
  }

  // PATCH and DELETE must be narrowed by a filter; row-level security narrows them further.
  const where = whereClause(params, p);
  if (!where) throw new HttpError(400, 'Updates and deletes need a filter.');

  if (method === 'PATCH') {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Send one object of changes.');
    const cols = Object.keys(body);
    if (!cols.length) return new Response(null, { status: 204 });
    const data = p.add(JSON.stringify(body));
    const sql = `with w as (
      update ${T} as t set ${cols.map((c) => `${ident(c)} = src.${ident(c)}`).join(', ')}
      from json_populate_record(null::${T}, ${data}::json) as src ${where} ${returning})
      select coalesce(json_agg(w), '[]'::json)::text as body from w`;
    const out = await jsonRows(db, sql, p.values);
    return pref.representation ? rowsResponse(req, out, 200) : new Response(null, { status: 204 });
  }

  if (method === 'DELETE') {
    const sql = `with w as (delete from ${T} as t ${where} ${returning})
      select coalesce(json_agg(w), '[]'::json)::text as body from w`;
    const out = await jsonRows(db, sql, p.values);
    return pref.representation ? rowsResponse(req, out, 200) : new Response(null, { status: 204 });
  }

  throw new HttpError(405, 'Method not allowed.');
}

/** Handle /rest/v1/rpc/<fn> (POST with named arguments, or GET with query arguments). */
export async function handleRpc(db: Db, req: Request, fn: string, params: URLSearchParams): Promise<Response> {
  const kind = RPCS[fn];
  if (!kind) throw new HttpError(404, `Unknown function ${fn.slice(0, 40)}.`);
  const args: Record<string, unknown> =
    req.method === 'GET' ? Object.fromEntries(params) : ((await req.json().catch(() => ({}))) as Record<string, unknown>) ?? {};
  const p = new Params();
  const argSql = Object.entries(args)
    .map(([k, v]) => `${ident(k)} := ${p.add(v !== null && typeof v === 'object' ? JSON.stringify(v) : v)}`)
    .join(', ');
  const call = `public.${ident(fn)}(${argSql})`;
  if (kind === 'void') {
    await db.query(`select ${call}`, p.values);
    return new Response(null, { status: 204 });
  }
  const r = await db.query(`select ${call}::text as body`, p.values);
  const text: string | null = r.rows[0]?.body ?? null;
  const out = text === null ? 'null' : kind === 'json' ? text : JSON.stringify(text);
  return new Response(out, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
