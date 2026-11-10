import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function openOrders({ migrate = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  if (migrate) migrateOrders(db);
  return db;
}

export function migrateOrders(db) {
  db.exec(readFileSync(new URL('../db/migrations/001-search.sql', import.meta.url), 'utf8'));
}

export function orderServer(db) {
  const html = readFileSync(new URL('../web/index.html', import.meta.url));
  const search = db.prepare('SELECT ref FROM orders WHERE account_id = ? AND ref GLOB ? ORDER BY ref');
  const sessions = new Map([['demo-session', 'demo'], ['other-session', 'other']]);

  return createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/') {
      // Fixed synthetic cookie for this localhost fixture.
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': 'session=demo-session; Path=/; HttpOnly; SameSite=Strict',
      }).end(html);
      return;
    }
    if (url.pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
    if (url.pathname !== '/api/orders') { response.writeHead(404).end(); return; }

    const send = (status, body) => response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'x-api-mode': 'sqlite-orders',
    }).end(JSON.stringify(body));
    if (request.method !== 'GET') { send(405, { error: 'METHOD_NOT_ALLOWED' }); return; }
    const session = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('session='))?.slice(8);
    const account = sessions.get(session);
    if (!account) { send(401, { error: 'UNAUTHENTICATED' }); return; }
    const query = url.searchParams.get('q') ?? '';
    if (!/^[A-Z0-9-]{1,40}$/.test(query)) { send(400, { error: 'INVALID_QUERY' }); return; }
    send(200, { orders: search.all(account, query + '*').map(order => order.ref) });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openOrders();
  const port = Number(process.env.ORDER_DEMO_PORT || 4317);
  orderServer(db).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
}
