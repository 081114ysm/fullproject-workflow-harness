import test from 'node:test';
import assert from 'node:assert/strict';
import { openOrders, migrateOrders } from '../api/server.mjs';

test('기존 주문에 검색 인덱스를 적용한 뒤 데이터와 계정별 조회를 보존한다', t => {
  const db = openOrders({ migrate: false });
  t.after(() => db.close());
  const allOrders = db.prepare('SELECT id, account_id, ref FROM orders ORDER BY id');
  const before = allOrders.all();
  assert(before.length > 0);

  migrateOrders(db);

  assert.deepEqual(allOrders.all(), before);
  assert(db.prepare("PRAGMA index_list('orders')").all().some(index => index.name === 'orders_account_ref'));
  assert.equal(db.prepare('SELECT ref FROM orders WHERE account_id = ? AND ref = ?').get('demo', 'ORDER-101').ref, 'ORDER-101');
});
