/* global process, URL */
// Plain-node mirror of server.ts for release-gate scenarios (no tsx needed).
// Keep the page markup and API contract in sync with server.ts.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const port = Number(process.env.VISUAL_FIXTURE_PORT ?? 8917);
const items = new Map();

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}
async function body(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}
function role(req) {
  return /(?:^|;\s*)lydian_role=(applicant|reviewer)-[^;]+/.exec(req.headers.cookie ?? '')?.[1] ?? '';
}
function page() {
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
<div id="modal" class="">Modal</div>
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

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const actor = role(req);
  try {
    if (url.pathname === '/__test/reset' && req.method === 'POST') { items.clear(); return send(res, 204, undefined); }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      const input = await body(req);
      if (!['applicant', 'reviewer'].includes(String(input.role))) return send(res, 400, { error: 'unknown role' });
      res.setHeader('set-cookie', `lydian_role=${input.role}-${randomUUID()}; HttpOnly; SameSite=Lax; Path=/`);
      return send(res, 200, { role: input.role });
    }
    if (url.pathname === '/api/items' && req.method === 'GET') {
      const list = [...items.values()].filter((item) => !url.searchParams.has('status') || item.status === url.searchParams.get('status'));
      return send(res, 200, list);
    }
    if (url.pathname === '/api/items' && req.method === 'POST') {
      if (actor !== 'applicant') return send(res, 403, { error: 'applicant required' });
      const input = await body(req);
      const title = String(input.title ?? '');
      if (!title.trim()) return send(res, 422, { error: 'title required' });
      const item = { id: randomUUID(), title, status: 'pending' };
      items.set(item.id, item);
      return send(res, 201, item);
    }
    const approve = /^\/api\/items\/([^/]+)\/approve$/.exec(url.pathname);
    if (approve && req.method === 'POST') {
      if (actor !== 'reviewer') return send(res, 403, { error: 'reviewer required' });
      const item = items.get(approve[1]);
      if (!item) return send(res, 404, { error: 'not found' });
      item.status = 'approved';
      return send(res, 200, item);
    }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(page());
    }
    return send(res, 404, { error: 'not found' });
  } catch {
    return send(res, 400, { error: 'invalid request' });
  }
}).listen(port, '127.0.0.1', () => process.stdout.write(`visual-fixture listening on ${port}\n`));
