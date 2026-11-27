import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { SandboxStore } from './store.js';

export interface SandboxOptions { port?: number; host?: string; seededBugs?: number[] }
export interface SandboxFixture { url: string; seededBugs: number[]; close(): Promise<void> }

function send(response: ServerResponse, status: number, body: unknown): void {
  const cache = response.getHeader('cache-control');
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': typeof cache === 'string' ? cache : 'no-store' });
  response.end(body === undefined ? '' : JSON.stringify(body));
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  return raw ? JSON.parse(raw) as Record<string, unknown> : {};
}

function role(request: IncomingMessage): string {
  return /(?:^|;\s*)lydian_role=(applicant|reviewer)-[^;]+/.exec(request.headers.cookie ?? '')?.[1] ?? '';
}

export async function createSandboxServer(options: SandboxOptions = {}): Promise<SandboxFixture> {
  const store = new SandboxStore();
  const bugs = options.seededBugs ?? (process.env.SEEDED_BUGS ? process.env.SEEDED_BUGS.split(',').map(Number) : []);
  const app = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const actor = role(request);
    try {
      if (url.pathname === '/__test/reset' && request.method === 'POST') { store.reset(); return send(response, 204, undefined); }
      if (url.pathname === '/api/login' && request.method === 'POST') {
        const input = await body(request);
        if (!['applicant', 'reviewer'].includes(String(input.role))) return send(response, 400, { error: 'unknown role' });
        response.setHeader('set-cookie', `lydian_role=${input.role}-${randomUUID()}; HttpOnly; SameSite=Lax; Path=/`);
        return send(response, 200, { role: input.role });
      }
      if (url.pathname === '/api/audit') return send(response, 200, store.audit);
      if (url.pathname === '/api/items' && request.method === 'GET') {
        if (bugs.includes(5)) response.setHeader('cache-control', 'public, max-age=60');
        const items = [...store.items.values()].filter((item) => {
          if (url.searchParams.has('status') && item.status !== url.searchParams.get('status')) return false;
          if (url.searchParams.get('title') === 'empty' && item.title.trim()) return false;
          return true;
        });
        return send(response, 200, items);
      }
      if (url.pathname === '/api/items' && request.method === 'POST') {
        if (actor !== 'applicant') return send(response, 403, { error: 'applicant required' });
        const input = await body(request);
        const item = store.create(String(input.title ?? ''), bugs.includes(3));
        return item ? send(response, 201, item) : send(response, 422, { error: 'title required' });
      }
      const approve = /^\/api\/items\/([^/]+)\/approve$/.exec(url.pathname);
      if (approve && request.method === 'POST') {
        if (bugs.includes(2)) return send(response, 500, { error: 'seeded approval failure', requestId: randomUUID() });
        const result = store.approve(approve[1]!, actor, bugs.includes(1));
        return send(response, result === 'ok' ? 200 : result === 'forbidden' ? 403 : 404, { status: result });
      }
      if (request.method === 'GET' && url.pathname === '/') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return response.end(page(bugs.includes(4)));
      }
      return send(response, 404, { error: 'not found' });
    } catch {
      return send(response, 400, { error: 'invalid request' });
    }
  });
  const host = options.host ?? '127.0.0.1';
  await new Promise<void>((resolve) => app.listen(options.port ?? 0, host, resolve));
  const address = app.address();
  if (!address || typeof address === 'string') throw new Error('Unable to bind sandbox server');
  return { url: `http://${host}:${address.port}`, seededBugs: bugs, close: () => new Promise((resolve, reject) => app.close((error) => error ? reject(error) : resolve())) };
}

function page(visualBug: boolean): string {
  const buttonStyle = visualBug ? 'display:none' : 'margin:12px';
  return `<!doctype html><html><body><main><h1>Sandbox workflow</h1><label>Role<select id="role"><option>applicant</option><option>reviewer</option></select></label><button id="login">Sign in</button><label>Title<input id="title"></label><button id="create">Create</button><section id="items"></section><button id="approve" style="${buttonStyle}">Approve selected</button></main><script>
  let selectedId='';
  document.querySelector('#login').onclick=async()=>{await fetch('/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({role:document.querySelector('#role').value})})};
  async function refresh(){const response=await fetch('/api/items');const items=await response.json();selectedId=items[0]?.id||'';document.querySelector('#items').textContent=JSON.stringify(items)}
  document.querySelector('#create').onclick=async()=>{await fetch('/api/items',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:document.querySelector('#title').value})});await refresh()};
  document.querySelector('#approve').onclick=async()=>{await fetch('/api/items/'+selectedId+'/approve',{method:'POST'});await refresh()};refresh();
  </script></body></html>`;
}
