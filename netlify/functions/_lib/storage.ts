/**
 * Logo storage on Netlify Blobs, answering the requests supabase-js's storage client makes:
 *   POST/PUT /storage/v1/object/logos/<account id>/<file>   upload (signed-in owner only)
 *   DELETE   /storage/v1/object/logos   { prefixes: [...] } remove
 *   GET      /storage/v1/object/public/logos/<path>         public download (used in emails and PDFs)
 * Locally (tests, `netlify dev` without Blobs) set LOCAL_BLOBS_DIR to keep files on disk.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getStore } from '@netlify/blobs';
import { HttpError, env } from './env';
import { asCaller, type Caller } from './db';

const MAX_BYTES = 2 * 1024 * 1024;
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg' };
const PATH_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[\w.-]{1,100}$/;

interface Blob {
  data: ArrayBuffer;
  contentType: string;
}

async function put(key: string, data: ArrayBuffer, contentType: string) {
  const dir = env('LOCAL_BLOBS_DIR');
  if (dir) {
    const file = path.join(dir, key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(data));
    await writeFile(`${file}.type`, contentType);
    return;
  }
  await getStore({ name: 'logos', consistency: 'strong' }).set(key, data, { metadata: { contentType } });
}

async function get(key: string): Promise<Blob | null> {
  const dir = env('LOCAL_BLOBS_DIR');
  if (dir) {
    try {
      const file = path.join(dir, key);
      const data = await readFile(file);
      return { data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer, contentType: await readFile(`${file}.type`, 'utf8') };
    } catch {
      return null;
    }
  }
  const r = await getStore({ name: 'logos', consistency: 'strong' }).getWithMetadata(key, { type: 'arrayBuffer' });
  return r ? { data: r.data, contentType: String(r.metadata?.contentType ?? 'application/octet-stream') } : null;
}

async function del(key: string) {
  const dir = env('LOCAL_BLOBS_DIR');
  if (dir) {
    await rm(path.join(dir, key), { force: true });
    await rm(path.join(dir, `${key}.type`), { force: true });
    return;
  }
  await getStore({ name: 'logos', consistency: 'strong' }).delete(key);
}

/** Read a logo straight from storage when the URL points at this site's logo store (no HTTP round trip). */
export async function readOwnLogo(url: string): Promise<Uint8Array | null> {
  const m = /\/api\/storage\/v1\/object\/public\/logos\/([^?#]+)$/.exec(url);
  if (!m) return null;
  const key = decodeURIComponent(m[1]);
  if (!PATH_RE.test(key)) return null;
  const blob = await get(key).catch(() => null);
  return blob ? new Uint8Array(blob.data) : null;
}

async function accountIdOf(caller: Caller): Promise<string> {
  if (caller.role !== 'authenticated') throw new HttpError(401, 'Please sign in.');
  const r = await asCaller(caller, (db) => db.query('select public.current_account_id()::text as id'));
  const id = r.rows[0]?.id as string | undefined;
  if (!id) throw new HttpError(403, 'No account.');
  return id;
}

export async function handleStorage(req: Request, rest: string, caller: Caller): Promise<Response> {
  const method = req.method.toUpperCase();
  const publicMatch = /^object\/public\/logos\/(.+)$/.exec(rest);
  if (publicMatch && (method === 'GET' || method === 'HEAD')) {
    const key = decodeURIComponent(publicMatch[1]);
    if (!PATH_RE.test(key)) throw new HttpError(404, 'Not found.');
    const blob = await get(key);
    if (!blob) return new Response('Not found', { status: 404 });
    return new Response(method === 'HEAD' ? null : blob.data, {
      headers: { 'Content-Type': blob.contentType, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
    });
  }

  const uploadMatch = /^object\/logos\/(.+)$/.exec(rest);
  if (uploadMatch && (method === 'POST' || method === 'PUT')) {
    const key = decodeURIComponent(uploadMatch[1]);
    if (!PATH_RE.test(key)) throw new HttpError(400, 'Invalid file name.');
    const accountId = await accountIdOf(caller);
    if (key.split('/')[0] !== accountId) throw new HttpError(403, 'You can only upload your own logo.');
    let data: ArrayBuffer;
    let type: string;
    const ct = req.headers.get('content-type') ?? '';
    if (ct.startsWith('multipart/form-data')) {
      const form = await req.formData();
      const file = [...form.values()].find((v) => typeof v !== 'string') as { arrayBuffer(): Promise<ArrayBuffer>; type: string } | undefined;
      if (!file) throw new HttpError(400, 'No file uploaded.');
      data = await file.arrayBuffer();
      type = file.type;
    } else {
      data = await req.arrayBuffer();
      type = ct.split(';')[0].trim();
    }
    if (!TYPES[type]) throw new HttpError(400, 'Upload a PNG or JPEG image.');
    if (data.byteLength > MAX_BYTES) throw new HttpError(413, 'The logo must be 2 MB or smaller.');
    // Check the file really is a PNG / JPEG, whatever it claims.
    const head = new Uint8Array(data.slice(0, 4));
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const isJpeg = head[0] === 0xff && head[1] === 0xd8;
    if (!(type === 'image/png' ? isPng : isJpeg)) throw new HttpError(400, 'That file isn’t a valid PNG or JPEG image.');
    await put(key, data, type);
    return new Response(JSON.stringify({ Key: `logos/${key}`, Id: key }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  if (rest === 'object/logos' && method === 'DELETE') {
    const accountId = await accountIdOf(caller);
    const body = (await req.json().catch(() => ({}))) as { prefixes?: unknown };
    const keys = (Array.isArray(body.prefixes) ? body.prefixes : []).map(String).filter((k) => PATH_RE.test(k) && k.split('/')[0] === accountId);
    for (const k of keys) await del(k);
    return new Response(JSON.stringify(keys.map((k) => ({ name: k }))), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  throw new HttpError(404, 'Not found.');
}
