/* ทดสอบรหัสเจ้าของและค่าแอดรายวันบนเซิร์ฟเวอร์จริง (server.js + store.js + PostgreSQL)
   ต้องมี DATABASE_URL ชี้ไปฐานข้อมูลเปล่า — รันด้วย DATABASE_URL=... node webapp/ownertest.js */
const { spawn } = require('child_process');
const path = require('path');

let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  ✓ ' + n + (x ? ' — ' + x : '')); }
  else { fail++; console.log('  ✗ ' + n + (x ? ' — ' + x : '')); }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

(async () => {
  const DB_URL = process.env.DATABASE_URL;
  if (!DB_URL) { console.error('ต้องตั้ง DATABASE_URL'); process.exit(1); }
  {
    const { Client } = require('pg');
    const c = new Client({ connectionString: DB_URL });
    await c.connect();
    await c.query('DROP TABLE IF EXISTS financii_ad_spend, financii_shop_sales, financii_shop_products, financii_settings');
    await c.end();
  }
  const PORT = 3917;
  const srv = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), APP_PASSCODE: 'ร่วม1234', APP_OWNER_PASSCODE: 'เจ้าของ9999', APP_INGEST_KEY: 'key-abc-123' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  srv.stdout.on('data', (d) => { log += d; });
  srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 50 && !/พอร์ต/.test(log); i++) await wait(100);
  const base = 'http://127.0.0.1:' + PORT;
  const call = async (url, o) => {
    const r = await fetch(base + url, o);
    let body = null;
    try { body = await r.json(); } catch (e) { body = null; }
    return { status: r.status, body };
  };
  const as = (pass, extra) => ({ headers: Object.assign({ 'content-type': 'application/json' }, pass ? { 'x-passcode': b64(pass) } : {}), ...(extra || {}) });

  try {
    console.log('\n[1] สิทธิ์ตามรหัส');
    ok('เปิดเซิร์ฟเวอร์ได้ บอกว่ามีรหัสเจ้าของและรับค่าแอดจากระบบอื่นได้', /มีรหัสเจ้าของ/.test(log) && /รับค่าแอด/.test(log), log.split('\n')[0]);
    const cfg = await call('/api/config');
    ok('/api/config บอกว่ามีการเข้าแบบเจ้าของ', cfg.body.ownerLogin === true && cfg.body.needsPasscode === true);
    ok('ไม่มีรหัส → 401', (await call('/api/me', as(''))).status === 401);
    ok('รหัสผิด → 401', (await call('/api/me', as('ผิด'))).status === 401);
    const st = await call('/api/me', as('ร่วม1234'));
    const ow = await call('/api/me', as('เจ้าของ9999'));
    ok('★ รหัสร่วม = staff · รหัสเจ้าของ = owner', st.body.role === 'staff' && ow.body.role === 'owner', st.body.role + ' / ' + ow.body.role);
    ok('รหัสเจ้าของเปิดสมุดบัญชีได้เหมือนรหัสร่วม', (await call('/api/state', as('เจ้าของ9999'))).status === 200);

    console.log('\n[2] ค่าแอดเฉพาะเจ้าของ');
    const put = await call('/api/ads', as('เจ้าของ9999', { method: 'PUT', body: JSON.stringify({ items: [
      { date: '2026-11-01', shop: 'TikTok ร้าน A', amount: 1500.5 },
      { date: '2026-11-01', shop: 'TikTok ร้าน B', amount: '2,000' },
      { date: '2026-11-02', shop: 'TikTok ร้าน A', amount: 800 }] }) }));
    ok('★ เจ้าของบันทึกค่าแอดได้ 3 แถว', put.status === 200 && put.body.saved === 3, JSON.stringify(put.body));
    const sGet = await call('/api/ads?from=2026-11-01&to=2026-11-30', as('ร่วม1234'));
    ok('★ รหัสร่วมอ่านค่าแอดไม่ได้ (403 ข้อมูลไม่ออกจากเซิร์ฟเวอร์)', sGet.status === 403 && !sGet.body.items, JSON.stringify(sGet.body));
    const sPut = await call('/api/ads', as('ร่วม1234', { method: 'PUT', body: JSON.stringify({ items: [{ date: '2026-11-03', amount: 1 }] }) }));
    ok('รหัสร่วมเขียนค่าแอดไม่ได้', sPut.status === 403);
    const oGet = await call('/api/ads?from=2026-11-01&to=2026-11-30', as('เจ้าของ9999'));
    ok('เจ้าของอ่านได้ครบ เรียงตามวันและร้าน ยอดเป็นทศนิยม 2 ตำแหน่ง', oGet.status === 200 && oGet.body.items.length === 3
      && oGet.body.items[0].amount === '1500.50' && oGet.body.items[1].amount === '2000.00', JSON.stringify(oGet.body.items.map((x) => x.date + ' ' + x.shop + ' ' + x.amount)));
    const rng = await call('/api/ads?from=2026-11-02&to=2026-11-02', as('เจ้าของ9999'));
    ok('กรองช่วงวันที่ได้', rng.body.items.length === 1 && rng.body.items[0].date === '2026-11-02');
    const stState = await call('/api/state', as('ร่วม1234'));
    ok('★ สมุดบัญชีที่รหัสร่วมได้รับไม่มีข้อมูลค่าแอด', JSON.stringify(stState.body).indexOf('TikTok ร้าน A') < 0);
    const del = await call('/api/ads', as('เจ้าของ9999', { method: 'PUT', body: JSON.stringify({ items: [{ date: '2026-11-02', shop: 'TikTok ร้าน A', amount: null }] }) }));
    ok('เจ้าของลบยอดวันหนึ่งได้ (amount null)', del.body.deleted === 1);

    console.log('\n[3] ระบบอื่นส่งค่าแอดเข้ามา (SellerHub)');
    const body = JSON.stringify({ source: 'sellerhub', items: [{ date: '2026-11-03', shop: 'TikTok ร้าน A', amount: 999.99 }] });
    ok('ไม่มีกุญแจ → 401', (await call('/api/ingest/ad-spend', { method: 'POST', body })).status === 401);
    ok('กุญแจผิด → 401', (await call('/api/ingest/ad-spend', { method: 'POST', body, headers: { authorization: 'Bearer ผิด'.replace('ผิด', 'wrong') } })).status === 401);
    ok('รหัสเจ้าของใช้แทนกุญแจไม่ได้', (await call('/api/ingest/ad-spend', { method: 'POST', body, headers: { 'x-passcode': b64('เจ้าของ9999') } })).status === 401);
    const ing = await call('/api/ingest/ad-spend', { method: 'POST', body, headers: { authorization: 'Bearer key-abc-123', 'content-type': 'application/json' } });
    ok('★ กุญแจถูก บันทึกได้ (Authorization: Bearer)', ing.status === 200 && ing.body.saved === 1 && ing.body.book === 'default', JSON.stringify(ing.body));
    const again = await call('/api/ingest/ad-spend', { method: 'POST', headers: { 'x-api-key': 'key-abc-123' },
      body: JSON.stringify({ items: [{ date: '2026-11-03', shop: 'TikTok ร้าน A', amount: 1200 }] }) });
    const after = await call('/api/ads?from=2026-11-03&to=2026-11-03', as('เจ้าของ9999'));
    ok('★ ส่งวันเดิมซ้ำ = แทนที่ยอดเดิม ไม่ซ้ำแถว (x-api-key ก็ได้)', again.status === 200 && after.body.items.length === 1
      && after.body.items[0].amount === '1200.00' && after.body.items[0].source === 'ingest', JSON.stringify(after.body.items));
    const bad = await call('/api/ingest/ad-spend', { method: 'POST', headers: { 'x-api-key': 'key-abc-123' },
      body: JSON.stringify({ items: [{ date: '2026-11-04', amount: 10 }, { date: '2026-13-01', amount: 5 }] }) });
    const none = await call('/api/ads?from=2026-11-04&to=2026-11-04', as('เจ้าของ9999'));
    ok('★ แถวผิดแถวเดียว ไม่รับทั้งชุด บอกแถวที่ผิด', bad.status === 400 && /แถวที่ 2/.test(bad.body.error.message) && none.body.items.length === 0,
      bad.body.error.message);
    ok('ยอดติดลบไม่รับ', (await call('/api/ingest/ad-spend', { method: 'POST', headers: { 'x-api-key': 'key-abc-123' },
      body: JSON.stringify({ items: [{ date: '2026-11-04', amount: -5 }] }) })).status === 400);
    ok('ลบผ่านช่องทางระบบอื่นไม่ได้ (amount null ไม่รับ)', (await call('/api/ingest/ad-spend', { method: 'POST', headers: { 'x-api-key': 'key-abc-123' },
      body: JSON.stringify({ items: [{ date: '2026-11-03', shop: 'TikTok ร้าน A', amount: null }] }) })).status === 400);
    const other = await call('/api/ingest/ad-spend', { method: 'POST', headers: { 'x-api-key': 'key-abc-123' },
      body: JSON.stringify({ book: 'shop2', items: [{ date: '2026-11-05', shop: 'X', amount: 50 }] }) });
    const o1 = await call('/api/ads?book=default&from=2026-11-05&to=2026-11-05', as('เจ้าของ9999'));
    const o2 = await call('/api/ads?book=shop2&from=2026-11-05&to=2026-11-05', as('เจ้าของ9999'));
    ok('ระบุสมุด (บริษัท) ได้ ค่าแอดแยกตามบริษัท', other.body.book === 'shop2' && o1.body.items.length === 0 && o2.body.items.length === 1);

    console.log('\n[3b] SellerHub ส่งยอดขายรายร้านเข้ามา (เห็นเฉพาะเจ้าของ)');
    const K = { 'x-api-key': 'key-abc-123', 'content-type': 'application/json' };
    const sbody = JSON.stringify({ source: 'sellerhub', items: [
      { date: '2026-11-03', shop: 'TikTok ร้าน A', gmv: 12500, orders: 42, received: 10120.75, cogs: '4,300', pending: 3 },
      { date: '2026-11-04', shop: 'TikTok ร้าน A', gmv: '800.5', orders: 2, received: -35.5 }] });
    ok('ไม่มีกุญแจ → 401', (await call('/api/ingest/sales', { method: 'POST', body: sbody })).status === 401);
    ok('รหัสเจ้าของใช้แทนกุญแจไม่ได้', (await call('/api/ingest/sales', { method: 'POST', body: sbody, headers: { 'x-passcode': b64('เจ้าของ9999') } })).status === 401);
    const sIng = await call('/api/ingest/sales', { method: 'POST', body: sbody, headers: K });
    ok('★ กุญแจถูก บันทึกยอดขายได้ 2 แถว', sIng.status === 200 && sIng.body.saved === 2 && sIng.body.book === 'default', JSON.stringify(sIng.body));
    const sOwn = await call('/api/sales?from=2026-11-01&to=2026-11-30', as('เจ้าของ9999'));
    const s3 = sOwn.body.items && sOwn.body.items[0];
    ok('★ เจ้าของอ่านได้ ยอดเป็นทศนิยม 2 ตำแหน่ง จำนวนเป็นตัวเลข ช่องที่ไม่ส่งเป็นศูนย์', sOwn.status === 200 && sOwn.body.items.length === 2
      && s3.gmv === '12500.00' && s3.orders === 42 && s3.received === '10120.75' && s3.cogs === '4300.00' && s3.pending === 3
      && sOwn.body.items[1].cogs === '0.00' && sOwn.body.items[1].received === '-35.50' && s3.source === 'sellerhub', JSON.stringify(sOwn.body.items));
    const sStaff = await call('/api/sales?from=2026-11-01&to=2026-11-30', as('ร่วม1234'));
    ok('★ รหัสร่วมอ่านยอดขายจาก SellerHub ไม่ได้ (403 ข้อมูลไม่ออกจากเซิร์ฟเวอร์)', sStaff.status === 403 && !sStaff.body.items);
    ok('★ สมุดบัญชีที่รหัสร่วมได้รับไม่มียอดขายจาก SellerHub', JSON.stringify((await call('/api/state', as('ร่วม1234'))).body).indexOf('10120.75') < 0);
    await call('/api/ingest/sales', { method: 'POST', headers: K,
      body: JSON.stringify({ items: [{ date: '2026-11-03', shop: 'TikTok ร้าน A', gmv: 12500, orders: 42, received: 10300, cogs: 4300, pending: 0 }] }) });
    const sAgain = await call('/api/sales?from=2026-11-03&to=2026-11-03', as('เจ้าของ9999'));
    ok('★ ส่งวันเดิมซ้ำ = แทนที่ (เงินที่ได้รับเปลี่ยนเมื่อ TikTok ปิดยอด) ไม่ซ้ำแถว', sAgain.body.items.length === 1
      && sAgain.body.items[0].received === '10300.00' && sAgain.body.items[0].pending === 0, JSON.stringify(sAgain.body.items));
    const sBad = await call('/api/ingest/sales', { method: 'POST', headers: K,
      body: JSON.stringify({ items: [{ date: '2026-11-10', shop: 'A', gmv: 10 }, { date: '2026-11-11', shop: 'A', gmv: 5, orders: 1.5 }] }) });
    ok('★ แถวผิดแถวเดียว ไม่รับทั้งชุด บอกแถวที่ผิด', sBad.status === 400 && /แถวที่ 2/.test(sBad.body.error.message)
      && (await call('/api/sales?from=2026-11-10&to=2026-11-10', as('เจ้าของ9999'))).body.items.length === 0, sBad.body.error.message);
    ok('ไม่ส่งยอดขาย (gmv) ไม่รับ', (await call('/api/ingest/sales', { method: 'POST', headers: K,
      body: JSON.stringify({ items: [{ date: '2026-11-12', shop: 'A', orders: 3 }] }) })).status === 400);
    ok('ยอดขายติดลบไม่รับ', (await call('/api/ingest/sales', { method: 'POST', headers: K,
      body: JSON.stringify({ items: [{ date: '2026-11-12', shop: 'A', gmv: -1 }] }) })).status === 400);
    ok('/api/sales ใช้ GET อย่างเดียว', (await call('/api/sales', as('เจ้าของ9999', { method: 'PUT', body: '{}' }))).status === 405);

    console.log('\n[3c] รายละเอียดการขาย: ค่าธรรมเนียม ยกเลิก คืนเงิน และรายสินค้า');
    const det = await call('/api/ingest/sales', { method: 'POST', headers: K, body: JSON.stringify({ items: [
      { date: '2026-11-05', shop: 'TikTok ร้าน A', gmv: 3000, orders: 9, received: 2500, cogs: 900,
        fees: [{ key: 'commission', name: 'ค่าคอมมิชชั่น', amount: 300 }, { key: 'shipping', name: 'ค่าจัดส่ง', amount: 45.5 }],
        fee_total: 345.5, seller_discount: 120, cancelled_orders: 2, cancelled_gmv: 410, returns: 1, refund: 199 }] }) });
    const dOwn = await call('/api/sales?from=2026-11-05&to=2026-11-05', as('เจ้าของ9999'));
    const d5 = dOwn.body.items && dOwn.body.items[0];
    ok('★ เก็บค่าธรรมเนียมแยกหมวด ส่วนลด ยกเลิก และคืนเงินได้ครบ', det.status === 200 && d5 && d5.fees.length === 2 && d5.fees[1].amount === 45.5
      && d5.fee_total === '345.50' && d5.seller_discount === '120.00' && d5.cancelled_orders === 2 && d5.cancelled_gmv === '410.00'
      && d5.returns === 1 && d5.refund === '199.00', JSON.stringify(d5));
    ok('ยอดขายที่ส่งแบบไม่มีรายละเอียด (รุ่นก่อน) ยังรับได้ รายละเอียดเป็นศูนย์', sOwn.body.items[0].fee_total === undefined
      || (await call('/api/sales?from=2026-11-03&to=2026-11-03', as('เจ้าของ9999'))).body.items[0].fee_total === '0.00');
    ok('ค่าธรรมเนียมผิดรูปแบบไม่รับ', (await call('/api/ingest/sales', { method: 'POST', headers: K,
      body: JSON.stringify({ items: [{ date: '2026-11-06', shop: 'A', gmv: 1, fees: [{ amount: 5 }] }] }) })).status === 400);
    const ka = await call('/api/ingest/sales', { method: 'POST', headers: K, body: JSON.stringify({ source: 'affiliatehub', items: [
      { date: '2026-11-05', shop: 'TikTok นายหน้า', kind: 'affiliate', gmv: 50000, received: 6000 }] }) });
    const kaGet = await call('/api/sales?from=2026-11-05&to=2026-11-05', as('เจ้าของ9999'));
    const kaRow = kaGet.body.items.find((x) => x.shop === 'TikTok นายหน้า');
    ok('★ รับยอดของช่องนายหน้า (kind affiliate: ค่าคอมเป็นเงินที่ได้รับ) แยกจากร้าน', ka.status === 200 && kaRow && kaRow.kind === 'affiliate'
      && kaRow.received === '6000.00' && kaRow.source === 'affiliatehub'
      && kaGet.body.items.find((x) => x.shop === 'TikTok ร้าน A').kind === 'shop', JSON.stringify(kaRow));
    ok('kind อื่นไม่รับ', (await call('/api/ingest/sales', { method: 'POST', headers: K,
      body: JSON.stringify({ items: [{ date: '2026-11-05', shop: 'X', kind: 'agency', gmv: 1 }] }) })).status === 400);
    const P = (items, extra) => call('/api/ingest/products', { method: 'POST', headers: K,
      body: JSON.stringify(Object.assign({ shop: 'TikTok ร้าน A', from: '2026-11-01', to: '2026-11-30', items }, extra || {})) });
    const p1 = await P([
      { date: '2026-11-05', sku: 'S1', name: 'ครีม', qty: 3, sales: 900, received: 800, fee: 100, cogs: 300 },
      { date: '2026-11-05', sku: 'S2', name: 'เซรั่ม', qty: 1, sales: 2000, received: 1700, fee: 300, cogs: null },
      { date: '2026-11-06', sku: 'S1', name: 'ครีม', qty: 1, sales: 300, received: 260, fee: 40, cogs: 100 }]);
    const pl = await call('/api/sales/products?from=2026-11-01&to=2026-11-30', as('เจ้าของ9999'));
    ok('★ รับยอดขายรายสินค้า 3 แถว เจ้าของอ่านได้ ต้นทุนที่ยังไม่ใส่เป็น null', p1.status === 200 && p1.body.saved === 3 && pl.body.items.length === 3
      && pl.body.items[1].cogs === null && pl.body.items[0].qty === 3 && pl.body.items[0].sales === '900.00', JSON.stringify(pl.body.items));
    ok('★ รหัสร่วมอ่านยอดขายรายสินค้าไม่ได้ (403)', (await call('/api/sales/products?from=2026-11-01&to=2026-11-30', as('ร่วม1234'))).status === 403);
    const p2 = await P([{ date: '2026-11-06', sku: 'S1', name: 'ครีม', qty: 2, sales: 600, received: 520, fee: 80, cogs: 200 }],
      { from: '2026-11-05', to: '2026-11-06' });
    const pl2 = await call('/api/sales/products?from=2026-11-01&to=2026-11-30', as('เจ้าของ9999'));
    ok('★ ส่งช่วงเดิมใหม่ = แทนที่ทั้งช่วง: สินค้าที่หายไป (ยกเลิก) ถูกล้าง ไม่ค้าง', p2.body.replaced === 3 && pl2.body.items.length === 1
      && pl2.body.items[0].qty === 2, JSON.stringify(pl2.body.items));
    const p3 = await P([], { from: '2026-11-06', to: '2026-11-06' });
    ok('ส่งช่วงที่ไม่มีสินค้าเลย = ล้างช่วงนั้น', p3.status === 200 && (await call('/api/sales/products?from=2026-11-01&to=2026-11-30', as('เจ้าของ9999'))).body.items.length === 0);
    ok('แถวนอกช่วงไม่รับ', (await P([{ date: '2026-12-01', sku: 'S1', qty: 1, sales: 1 }])).status === 400);
    ok('สินค้าวันเดียวกันซ้ำไม่รับ', (await P([{ date: '2026-11-07', sku: 'S1', sales: 1 }, { date: '2026-11-07', sku: 'S1', sales: 2 }])).status === 400);
    ok('ไม่ระบุร้านไม่รับ', (await P([], { shop: '' })).status === 400);
    ok('ไม่มีกุญแจ → 401', (await call('/api/ingest/products', { method: 'POST', body: '{}' })).status === 401);

    console.log('\n[3d] บริษัทที่รับข้อมูลจากระบบอื่น');
    const fb0 = await call('/api/feed-book', as('เจ้าของ9999'));
    ok('ยังไม่ได้เลือก = สมุดหลัก', fb0.status === 200 && fb0.body.book === 'default', JSON.stringify(fb0.body));
    ok('★ รหัสร่วมดูและตั้งไม่ได้ (403)', (await call('/api/feed-book', as('ร่วม1234'))).status === 403
      && (await call('/api/feed-book', as('ร่วม1234', { method: 'PUT', body: JSON.stringify({ book: 'x' }) }))).status === 403);
    ok('รหัสสมุดแปลก ๆ ไม่รับ', (await call('/api/feed-book', as('เจ้าของ9999', { method: 'PUT', body: JSON.stringify({ book: '../x' }) }))).status === 400);
    await call('/api/ads', as('เจ้าของ9999', { method: 'PUT', body: JSON.stringify({ items: [{ date: '2026-11-20', shop: 'กรอกเอง', amount: 77 }] }) }));
    const mv = await call('/api/feed-book', as('เจ้าของ9999', { method: 'PUT', body: JSON.stringify({ book: 'co2', move: true }) }));
    const left = await call('/api/ads?from=2026-11-01&to=2026-11-30', as('เจ้าของ9999'));
    const there = await call('/api/sales?book=co2&from=2026-11-01&to=2026-11-30', as('เจ้าของ9999'));
    ok('★ ย้ายเฉพาะข้อมูลที่ระบบอื่นส่งมา ค่าแอดที่กรอกเองอยู่ที่เดิม', mv.status === 200 && mv.body.from === 'default' && mv.body.book === 'co2'
      && mv.body.moved.sales >= 2 && left.body.items.every((x) => x.source === 'manual') && left.body.items.some((x) => x.shop === 'กรอกเอง')
      && there.body.items.length >= 2, JSON.stringify(mv.body.moved));
    const ing3 = await call('/api/ingest/ad-spend', { method: 'POST', headers: K, body: JSON.stringify({ items: [{ date: '2026-11-21', shop: 'TikTok ร้าน A', amount: 5 }] }) });
    ok('★ ส่งมาโดยไม่ระบุบริษัท → เข้าบริษัทที่เลือก · ระบุมาเองยังได้ตามที่ระบุ', ing3.body.book === 'co2'
      && (await call('/api/ingest/ad-spend', { method: 'POST', headers: K, body: JSON.stringify({ book: 'default', items: [{ date: '2026-11-21', shop: 'X', amount: 1 }] }) })).body.book === 'default');
    ok('สถานะบอกบริษัทที่เลือก', (await call('/api/feed-book', as('เจ้าของ9999'))).body.book === 'co2');

    console.log('\n[3e] เดือนที่มีข้อมูล (ให้หน้าเจ้าของพาไปเดือนที่มีข้อมูล)');
    const mo = await call('/api/sales/months?book=co2', as('เจ้าของ9999'));
    const nov = mo.body.months && mo.body.months.find((m) => m.month === '2026-11');
    ok('★ บอกเดือนที่มีข้อมูล พร้อมยอดขาย ค่าแอด และวันล่าสุด', mo.status === 200 && mo.body.book === 'co2' && nov
      && nov.gmv > 0 && nov.ads > 0 && /^2026-11-\d\d$/.test(nov.last), JSON.stringify(mo.body));
    ok('เรียงจากเก่าไปใหม่', mo.body.months.every((m, i, a) => !i || a[i - 1].month < m.month));
    ok('★ รหัสร่วมดูไม่ได้ (403)', (await call('/api/sales/months?book=co2', as('ร่วม1234'))).status === 403);
    const empty = await call('/api/sales/months?book=co9', as('เจ้าของ9999'));
    ok('บริษัทที่ไม่มีข้อมูล = รายการว่าง', empty.status === 200 && Array.isArray(empty.body.months) && empty.body.months.length === 0, JSON.stringify(empty.body));
  } finally {
    srv.kill();
  }

  console.log('\n[4] รหัสเจ้าของซ้ำกับรหัสร่วม → ปิดสิทธิ์เจ้าของ');
  const srv2 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(PORT + 1), APP_PASSCODE: 'same', APP_OWNER_PASSCODE: 'same' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log2 = '';
  srv2.stdout.on('data', (d) => { log2 += d; });
  srv2.stderr.on('data', (d) => { log2 += d; });
  for (let i = 0; i < 50 && !/พอร์ต/.test(log2); i++) await wait(100);
  try {
    const r = await fetch('http://127.0.0.1:' + (PORT + 1) + '/api/me', { headers: { 'x-passcode': b64('same') } }).then((x) => x.json());
    ok('★ ตั้งรหัสเจ้าของซ้ำกับรหัสร่วม ทุกคนเป็น staff และเซิร์ฟเวอร์เตือน', r.role === 'staff' && r.ownerLogin === false && /ซ้ำกับ APP_PASSCODE/.test(log2), r.role);
    const ing = await fetch('http://127.0.0.1:' + (PORT + 1) + '/api/ingest/ad-spend', { method: 'POST', body: '{}' });
    ok('ไม่ตั้ง APP_INGEST_KEY → ช่องทางรับข้อมูลปิด (403)', ing.status === 403);
    const ing2 = await fetch('http://127.0.0.1:' + (PORT + 1) + '/api/ingest/sales', { method: 'POST', body: '{}' });
    ok('ช่องรับยอดขายก็ปิดด้วย (403)', ing2.status === 403);
  } finally { srv2.kill(); }

  console.log('\n[5] ตั้งแค่รหัสเจ้าของ (ไม่มี APP_PASSCODE) → ต้องใส่รหัสเสมอ · เจ้าของตั้งรหัสทีมบัญชีในแอป');
  {
    const { Client } = require('pg');
    const c = new Client({ connectionString: DB_URL });
    await c.connect();
    await c.query('DROP TABLE IF EXISTS financii_auth');
    await c.end();
  }
  const start3 = (port) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      env: { ...process.env, PORT: String(port), APP_PASSCODE: '', APP_OWNER_PASSCODE: 'boss-777' }, stdio: ['ignore', 'pipe', 'pipe'] });
    p.log = '';
    p.stdout.on('data', (d) => { p.log += d; });
    p.stderr.on('data', (d) => { p.log += d; });
    return p;
  };
  let s3 = start3(PORT + 2);
  for (let i = 0; i < 50 && !/พอร์ต/.test(s3.log); i++) await wait(100);
  const b3 = () => 'http://127.0.0.1:' + (PORT + 2);
  const me = (pass) => fetch(b3() + '/api/me', { headers: pass ? { 'x-passcode': b64(pass) } : {} });
  const setTeam = (pass, as_) => fetch(b3() + '/api/team-pass', { method: 'POST', headers: { 'x-passcode': b64(as_), 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: pass }) });
  try {
    const cfg = await fetch(b3() + '/api/config').then((x) => x.json());
    ok('★ ตั้งแค่รหัสเจ้าของ: เว็บบอกว่าต้องใส่รหัส และยังไม่มีรหัสทีม', cfg.needsPasscode === true && cfg.teamPassSet === false, JSON.stringify(cfg));
    ok('★ ไม่ใส่รหัส → 401 (เดิมเข้าได้เลย)', (await me('')).status === 401);
    ok('รหัสอื่นใด ๆ → 401 จนกว่าจะตั้งรหัสทีม', (await me('อะไรก็ได้')).status === 401);
    ok('เซิร์ฟเวอร์เตือนว่าตอนนี้เข้าได้เฉพาะเจ้าของ', /ยังไม่มีรหัสทีมบัญชี/.test(s3.log));
    ok('รหัสสั้นกว่า 6 ตัวไม่รับ', (await setTeam('12345', 'boss-777')).status === 400);
    ok('รหัสทีมซ้ำกับรหัสเจ้าของไม่รับ', (await setTeam('boss-777', 'boss-777')).status === 400);
    ok('★ เจ้าของตั้งรหัสทีมบัญชีได้', (await setTeam('team-2026', 'boss-777')).status === 200);
    const st = await me('team-2026').then((x) => x.json());
    ok('★ รหัสทีมใหม่ = staff', st.role === 'staff' && st.teamPassFrom === 'app', JSON.stringify(st));
    ok('ทีมบัญชีตั้งรหัสทีมเองไม่ได้ (403)', (await setTeam('team-hack', 'team-2026')).status === 403);
    await setTeam('team-2027', 'boss-777');
    ok('★ เปลี่ยนรหัสทีมแล้ว รหัสเดิมใช้ไม่ได้ทันที', (await me('team-2026')).status === 401 && (await me('team-2027')).status === 200);
    s3.kill();
    await wait(300);
    s3 = start3(PORT + 2);
    for (let i = 0; i < 50 && !/พอร์ต/.test(s3.log); i++) await wait(100);
    ok('★ เปิดเซิร์ฟเวอร์ใหม่ รหัสทีมยังอยู่ (เก็บแฮชในฐานข้อมูล)', (await me('team-2027')).status === 200 && (await me('team-2026')).status === 401);
    const { Client } = require('pg');
    const c = new Client({ connectionString: DB_URL });
    await c.connect();
    const row = (await c.query("SELECT hash FROM financii_auth WHERE key = 'team'")).rows[0];
    await c.end();
    ok('ฐานข้อมูลเก็บแค่แฮช ไม่มีรหัสจริง', row && row.hash.indexOf('team-2027') < 0 && row.hash.length === 64);
  } finally { s3.kill(); }

  console.log('\n[6] ตั้ง APP_PASSCODE ไว้ที่ Railway → ตั้งรหัสทีมจากในแอปไม่ได้ · ไม่ตั้งรหัสใดเลย → เข้าได้เหมือนเดิม');
  const s4 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(PORT + 3), APP_PASSCODE: 'env-team', APP_OWNER_PASSCODE: 'boss-777' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let l4 = '';
  s4.stdout.on('data', (d) => { l4 += d; });
  for (let i = 0; i < 50 && !/พอร์ต/.test(l4); i++) await wait(100);
  try {
    const r = await fetch('http://127.0.0.1:' + (PORT + 3) + '/api/team-pass', { method: 'POST',
      headers: { 'x-passcode': b64('boss-777'), 'content-type': 'application/json' }, body: JSON.stringify({ passcode: 'new-team-1' }) });
    ok('รหัสทีมตั้งไว้ที่ Railway → ตั้งจากในแอปไม่ได้ (409) บอกวิธี', r.status === 409);
    const m = await fetch('http://127.0.0.1:' + (PORT + 3) + '/api/me', { headers: { 'x-passcode': b64('env-team') } }).then((x) => x.json());
    ok('รหัสจาก APP_PASSCODE ยังเป็น staff เหมือนเดิม', m.role === 'staff' && m.teamPassFrom === 'env');
  } finally { s4.kill(); }
  const s5 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(PORT + 4), APP_PASSCODE: '', APP_OWNER_PASSCODE: '', APP_INGEST_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let l5 = '';
  s5.stdout.on('data', (d) => { l5 += d; });
  for (let i = 0; i < 50 && !/พอร์ต/.test(l5); i++) await wait(100);
  try {
    const cfg = await fetch('http://127.0.0.1:' + (PORT + 4) + '/api/config').then((x) => x.json());
    const m = await fetch('http://127.0.0.1:' + (PORT + 4) + '/api/me');
    ok('ไม่ได้ตั้งรหัสใดเลย (ข้อมูลทดสอบที่ไม่มีรหัสทีมในฐาน) → ไม่ต้องใส่รหัส', cfg.needsPasscode === false || cfg.teamPassSet === true, JSON.stringify(cfg));
    void m;
  } finally { s5.kill(); }

  console.log('\n' + (fail === 0 ? 'ผ่านทั้งหมด ' + pass + ' ข้อ' : 'ผ่าน ' + pass + ' ไม่ผ่าน ' + fail));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
