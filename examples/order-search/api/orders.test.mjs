import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openOrders, orderServer } from './server.mjs';

test('HTTP API는 로그인과 입력을 검사하고 SQLite에서 계정별 주문만 조회한다', async t => {
  const db = openOrders();
  const server = orderServer(db);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    db.close();
  });
  const orders = (query, session) => fetch(
    `http://127.0.0.1:${server.address().port}/api/orders?q=${encodeURIComponent(query)}`,
    { headers: session ? { cookie: `session=${session}` } : {} },
  );
  assert.equal((await orders('ORDER')).status, 401);
  assert.equal((await orders('*', 'demo-session')).status, 400);
  assert.deepEqual(await (await orders('ORDER', 'demo-session')).json(), { orders: ['ORDER-101'] });
  assert.deepEqual(await (await orders('ORDER-102', 'demo-session')).json(), { orders: [] });
  assert.deepEqual(await (await orders('ORDER', 'other-session')).json(), { orders: ['ORDER-102'] });
});
