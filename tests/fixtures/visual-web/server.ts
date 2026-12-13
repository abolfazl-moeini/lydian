import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';

export interface VisualFixtureOptions { port?: number; host?: string; covered?: boolean; modalVisible?: boolean }
export interface VisualFixture { url: string; close(): Promise<void> }

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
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

// Shared page markup: keep in sync with serve.mjs (used by the release gate).
export function visualPage(covered: boolean, modalVisible: boolean): string {
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;font-family:sans-serif}
.banner-a{position:fixed;top:0;right:0;left:0;height:48px;background:#223}
.banner-b{position:fixed;top:24px;right:0;left:0;height:48px;background:#345}
main{padding-top:96px}
#approve-btn{position:fixed;left:24px;top:120px;width:160px;height:44px}
#tiny-icon{position:fixed;left:200px;top:120px;width:16px;height:16px}
#cover{position:fixed;left:24px;top:120px;width:160px;height:44px;background:#c00;z-index:5}
#modal{position:fixed;inset:0;display:none;background:rgba(0,0,0,.4)}
#modal.open{display:flex}
iframe{position:fixed;left:24px;top:200px;width:220px;height:70px}
</style></head><body>
<div class="banner-a"></div><div class="banner-b"></div>
<main><h1>Visual sandbox</h1>
<label>Role<select id="role"><option>applicant</option><option>reviewer</option></select></label>
<button id="login">Sign in</button>
<label>Title<input id="title"></label>
<button id="create">Create</button>
<section id="items"></section>
<button id="approve-btn">Approve selected</button>
<button id="tiny-icon" aria-label="tiny">i</button>
<label>Secret<input id="secret" type="password" value="CANARY-SECRET-123"></label>
</main>
${covered ? '<div id="cover"></div>' : ''}
<div id="modal" class="${modalVisible ? 'open' : ''}">Modal</div>
<iframe title="canary-frame" srcdoc="CANARY-IFRAME-TEXT"></iframe>
<canvas id="chart-canvas" width="300" height="120" style="position:fixed;left:24px;top:300px;width:300px;height:120px;background:#eee"></canvas>
<script>
let selectedId='';
document.querySelector('#login').onclick=async()=>{await fetch('/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({role:document.querySelector('#role').value})})};
async function refresh(){const r=await fetch('/api/items');const items=await r.json();selectedId=items[0]?.id||'';document.querySelector('#items').textContent=JSON.stringify(items)}
document.querySelector('#create').onclick=async()=>{await fetch('/api/items',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:document.querySelector('#title').value})});await refresh()};
document.querySelector('#approve-btn').onclick=async()=>{await fetch('/api/items/'+selectedId+'/approve',{method:'POST'});await refresh()};
refresh();
try{const c=document.querySelector('#chart-canvas');const x=c.getContext('2d');x.fillStyle='#c00';x.fillRect(10,10,60,100);x.fillRect(90,40,60,70);}catch(e){}
</script></body></html>`;
}

export async function createVisualServer(options: VisualFixtureOptions = {}): Promise<VisualFixture> {
  const items = new Map<string, { id: string; title: string; status: string }>();
  const app = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const actor = role(request);
    try {
      if (url.pathname === '/__test/reset' && request.method === 'POST') { items.clear(); return send(response, 204, undefined); }
      if (url.pathname === '/api/login' && request.method === 'POST') {
        const input = await body(request);
        if (!['applicant', 'reviewer'].includes(String(input.role))) return send(response, 400, { error: 'unknown role' });
        response.setHeader('set-cookie', `lydian_role=${input.role}-${randomUUID()}; HttpOnly; SameSite=Lax; Path=/`);
        return send(response, 200, { role: input.role });
      }
      if (url.pathname === '/api/items' && request.method === 'GET') {
        const list = [...items.values()].filter((item) => !url.searchParams.has('status') || item.status === url.searchParams.get('status'));
        return send(response, 200, list);
      }
      if (url.pathname === '/api/items' && request.method === 'POST') {
        if (actor !== 'applicant') return send(response, 403, { error: 'applicant required' });
        const input = await body(request);
        const title = String(input.title ?? '');
        if (!title.trim()) return send(response, 422, { error: 'title required' });
        const item = { id: randomUUID(), title, status: 'pending' };
        items.set(item.id, item);
        return send(response, 201, item);
      }
      const approve = /^\/api\/items\/([^/]+)\/approve$/.exec(url.pathname);
      if (approve && request.method === 'POST') {
        if (actor !== 'reviewer') return send(response, 403, { error: 'reviewer required' });
        const item = items.get(approve[1]!);
        if (!item) return send(response, 404, { error: 'not found' });
        item.status = 'approved';
        return send(response, 200, item);
      }
      if (request.method === 'GET' && url.pathname === '/') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return response.end(visualPage(Boolean(options.covered), Boolean(options.modalVisible)));
      }
      return send(response, 404, { error: 'not found' });
    } catch {
      return send(response, 400, { error: 'invalid request' });
    }
  });
  const host = options.host ?? '127.0.0.1';
  await new Promise<void>((resolve) => app.listen(options.port ?? 0, host, resolve));
  const address = app.address();
  if (!address || typeof address === 'string') throw new Error('Unable to bind visual server');
  return { url: `http://${host}:${address.port}`, close: () => new Promise((resolve, reject) => app.close((error) => error ? reject(error) : resolve())) };
}
