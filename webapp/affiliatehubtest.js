/* ทดสอบฝั่งนายหน้าจาก AffiliateHub — เว็บบัญชีดึงเอง (affiliatehub.js + server.js + PostgreSQL)
   AffiliateHub จำลองด้วยเซิร์ฟเวอร์ในไฟล์นี้ · ต้องมี DATABASE_URL ชี้ไปฐานข้อมูลเปล่า
   รันด้วย DATABASE_URL=... node webapp/affiliatehubtest.js */
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');

let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  ✓ ' + n + (x ? ' — ' + x : '')); }
  else { fail++; console.log('  ✗ ' + n + (x ? ' — ' + x : '')); }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

const ah = require('./affiliatehub');

(async () => {
  console.log('\n[1] แยกฝั่งนายหน้าจากคำตอบของ AffiliateHub');
  const SPEND = { updated_at: '2026-11-29T10:00:00Z', rows: [
    { date: '2026-11-27', belongs_to: 'brand', spend: 900, format: 'product' },   // Product GMV Max — ของร้าน มาทาง SellerHub
    { date: '2026-11-27', belongs_to: 'affiliate', spend: 300.25, format: 'live', tiktok_account: 'ช่องนายหน้า ก' },
    { date: '2026-11-27', belongs_to: 'affiliate', spend: 100, format: 'live', tiktok_account: 'ช่องนายหน้า ข' },
    { date: '2026-11-27', belongs_to: 'client', spend: 777, format: 'live', tiktok_account: 'บาโบรีวิว' },  // ของลูกค้า — ไม่เข้า
    { date: '2026-11-28', belongs_to: 'client', spend: 50, format: 'live', tiktok_account: 'บาโบรีวิว' },   // วันที่มีแต่ของลูกค้า → นายหน้า 0
  ] };
  const EARN = { rows: [
    { date: '2026-11-27', belongs_to: 'affiliate', gmv: 12000, commission: 1500.5 },
    { date: '2026-11-27', belongs_to: 'client', gmv: 9000, commission: 900 },
    { date: '2026-11-28', belongs_to: 'affiliate', gmv: 3000, commission: 400 },
  ] };
  ok('★ ค่าแอดนายหน้าต่อวัน: เฉพาะช่องนายหน้า ไม่รวมช่องแบรนด์และของลูกค้า · วันที่มีแต่ของลูกค้าได้ 0',
    JSON.stringify(ah.spendByDay(SPEND)) === JSON.stringify({ '2026-11-27': 400.25, '2026-11-28': 0 }), JSON.stringify(ah.spendByDay(SPEND)));
  ok('★ ค่าคอมต่อวัน: เฉพาะช่องนายหน้า', JSON.stringify(ah.earningsByDay(EARN))
    === JSON.stringify({ '2026-11-27': { gmv: 12000, commission: 1500.5 }, '2026-11-28': { gmv: 3000, commission: 400 } }));
  ok('AffiliateHub รุ่นที่ยังไม่บอก belongs_to → แยกไม่ได้ (null) ไม่เขียนอะไร', ah.spendByDay({ rows: [{ date: '2026-11-27', spend: 5 }] }) === null);
  const bd = ah.spendBreakdown(SPEND);
  ok('★ แยกค่าแอดทั้งหมดเป็นของร้าน / นายหน้า / ลูกค้า พร้อมชื่อช่อง เรียงจากยอดมาก', bd.brand.spend === 900 && bd.brand.channels[0].name === 'Product GMV Max'
    && bd.affiliate.spend === 400.25 && bd.affiliate.channels.map((c) => c.name).join() === 'ช่องนายหน้า ก,ช่องนายหน้า ข'
    && bd.client.spend === 827 && bd.client.channels[0].name === 'บาโบรีวิว', JSON.stringify(bd));
  const cmp = ah.compareStored({ '2026-11-26': 5, '2026-11-27': 400.25, '2026-11-28': 0 },
    [{ date: '2026-11-27', shop: 'TikTok นายหน้า', amount: '400.25' }, { date: '2026-11-29', shop: 'TikTok นายหน้า', amount: '10.00' },
      { date: '2026-11-29', shop: 'ร้าน A', amount: '99' }], '2026-11-26', '2026-11-30');
  ok('★ เทียบกับที่เก็บไว้: วันที่ตรงไม่ฟ้อง · วันที่เก็บไว้แต่ AffiliateHub ไม่มีฟ้อง · ไม่นับวันแรกของช่วง · ไม่นับร้านอื่น',
    cmp.ok === false && cmp.days === 3 && cmp.diff.length === 1 && cmp.diff[0].date === '2026-11-29' && cmp.diff[0].stored === 10
    && cmp.ah === 400.25 && cmp.stored === 410.25, JSON.stringify(cmp));
  const chRows = ah.channelRows({ rows: SPEND.rows.concat([
    { date: '2026-11-27', belongs_to: 'affiliate', format: 'live', tiktok_account: 'ช่องนายหน้า ก', spend: 0.5 },
    { date: '2026-11-26', belongs_to: 'affiliate', format: 'live', tiktok_account: '0', campaign_name: 'ช่องโบว์14_20261113', spend: 20 },
    { date: '2026-11-26', belongs_to: 'affiliate', format: 'live', tiktok_account: '', campaign_name: '', spend: 3 }]) });
  const chOf = (d, n) => chRows.find((x) => x.date === d && x.name === n);
  ok('★ ค่าแอดรายวันรายช่อง: รวมหลายแคมเปญของช่องเดียวกัน · Product GMV Max เป็นของร้าน · ไม่รู้ช่องใช้ชื่อแคมเปญและบอกว่าไม่รู้',
    chOf('2026-11-27', 'ช่องนายหน้า ก').amount === 300.75 && chOf('2026-11-27', 'Product GMV Max').side === 'brand'
    && chOf('2026-11-26', 'ช่องโบว์14_20261113').known === false && chOf('2026-11-26', 'ไม่ทราบช่อง').amount === 3
    && chOf('2026-11-28', 'บาโบรีวิว').side === 'client' && chOf('2026-11-27', 'ช่องนายหน้า ข').known === true, JSON.stringify(chRows));
  const w = ah.windowDays(7, Date.parse('2026-11-29T20:00:00Z'));
  ok('ช่วง 7 วันตามเวลาไทย (ตี 3 วันที่ 30 ไทย = วันที่ 30)', w.from === '2026-11-24' && w.to === '2026-11-30', w.from + ' – ' + w.to);

  const DB_URL = process.env.DATABASE_URL;
  if (!DB_URL) { console.log('\n(ข้ามส่วนเซิร์ฟเวอร์ — ไม่ได้ตั้ง DATABASE_URL)'); return finish(); }
  {
    const { Client } = require('pg');
    const c = new Client({ connectionString: DB_URL });
    await c.connect();
    await c.query('DROP TABLE IF EXISTS financii_ad_spend, financii_shop_sales, financii_shop_products, financii_settings');
    await c.end();
  }

  /* AffiliateHub จำลอง — รับเฉพาะกุญแจที่ถูก ตอบตามช่วงที่ขอ */
  const seen = [];
  let earningsDown = false;
  const fake = http.createServer(function (req, res) {
    const u = new URL(req.url, 'http://x');
    seen.push({ path: u.pathname, from: u.searchParams.get('from'), to: u.searchParams.get('to'), auth: req.headers.authorization });
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.headers.authorization !== 'Bearer ah-key-1') return send(401, { detail: 'กุญแจ API ไม่ถูกต้องหรือถูกยกเลิกแล้ว' });
    /* เหมือน AffiliateHub จริง: ขอได้ครั้งละไม่เกิน 93 วัน */
    const span = (Date.parse(u.searchParams.get('to')) - Date.parse(u.searchParams.get('from'))) / 86400000 + 1;
    if (span > 93) return send(400, { detail: 'ขอได้ครั้งละไม่เกิน 93 วัน' });
    /* ตอบเฉพาะแถวในช่วงที่ขอ เหมือน AffiliateHub จริง */
    const inRange = (body) => Object.assign({}, body, { rows: body.rows.filter((r) => r.date >= u.searchParams.get('from') && r.date <= u.searchParams.get('to')) });
    if (u.pathname === '/api/v1/ads/spend') return send(200, inRange(SPEND));
    if (u.pathname === '/api/v1/affiliate/earnings') return earningsDown ? send(404, { detail: 'Not Found' }) : send(200, inRange(EARN));
    return send(404, { detail: 'Not Found' });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const FAKE = 'http://127.0.0.1:' + fake.address().port;

  const PORT = 3961;
  const srv = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), APP_PASSCODE: 'staff-111', APP_OWNER_PASSCODE: 'owner-999',
      AFFILIATEHUB_API_BASE: FAKE + '/', AFFILIATEHUB_API_KEY: 'ah-key-1', AFFILIATEHUB_MINUTES: '5' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  srv.stdout.on('data', (d) => { log += d; });
  srv.stderr.on('data', (d) => { log += d; });
  const base = 'http://127.0.0.1:' + PORT;
  const call = async (url, o) => {
    const r = await fetch(base + url, o);
    let body = null;
    try { body = await r.json(); } catch (e) { body = null; }
    return { status: r.status, body };
  };
  const as = (p, extra) => ({ headers: { 'content-type': 'application/json', 'x-passcode': b64(p) }, ...(extra || {}) });
  try {
    for (let i = 0; i < 80 && !/ดึงฝั่งนายหน้า/.test(log); i++) await wait(100);
    console.log('\n[2] เซิร์ฟเวอร์ดึงจาก AffiliateHub เองเมื่อเปิด');
    ok('เปิดเซิร์ฟเวอร์แล้วบอกว่าดึงฝั่งนายหน้าจาก AffiliateHub ทุก 5 นาที', /ดึงฝั่งนายหน้าจาก AffiliateHub ทุก 5 นาที/.test(log), log.split('\n').slice(0, 2).join(' | '));
    let ads = null;
    for (let i = 0; i < 80; i++) {
      ads = await call('/api/ads?from=2026-11-01&to=2026-11-30', as('owner-999'));
      if (ads.body && ads.body.items && ads.body.items.length) break;
      await wait(100);
    }
    const first = seen.find((x) => x.path === '/api/v1/ads/spend');
    ok('★ รอบแรกอ่านย้อนหลัง 45 วัน ด้วยกุญแจ Bearer', first && first.auth === 'Bearer ah-key-1'
      && (Date.parse(first.to) - Date.parse(first.from)) / 86400000 === 44, first && first.from + ' – ' + first.to);
    const byDay = {};
    (ads.body.items || []).forEach((x) => { byDay[x.date] = x; });
    ok('★ ค่าแอดนายหน้าเข้าเป็นรายการ "TikTok นายหน้า" ที่มา AffiliateHub: 27 พ.ย. 400.25 · 28 พ.ย. 0 (มีแต่ของลูกค้า)',
      byDay['2026-11-27'] && byDay['2026-11-27'].shop === 'TikTok นายหน้า' && byDay['2026-11-27'].amount === '400.25'
      && byDay['2026-11-27'].source === 'affiliatehub' && byDay['2026-11-28'].amount === '0.00' && ads.body.items.length === 2,
      JSON.stringify(ads.body.items.map((x) => x.date + ' ' + x.shop + ' ' + x.amount)));
    const earnCalls = seen.filter((x) => x.path === '/api/v1/affiliate/earnings');
    const firstRound = [];
    for (const c of earnCalls) { if (firstRound.length && c.from <= firstRound[firstRound.length - 1].to) break; firstRound.push(c); }
    const span = (c) => (Date.parse(c.to) - Date.parse(c.from)) / 86400000 + 1;
    const joined = firstRound.every((c, i) => !i || Date.parse(c.from) - Date.parse(firstRound[i - 1].to) === 86400000);
    ok('★ ค่าคอมรอบแรกอ่านย้อนหลัง 400 วัน เป็นท่อนละไม่เกิน 93 วัน ต่อกันไม่ขาด (AffiliateHub รับครั้งละไม่เกิน 93 วัน)',
      firstRound.length === 5 && firstRound.every((c) => span(c) <= 93) && joined
      && (Date.parse(firstRound[4].to) - Date.parse(firstRound[0].from)) / 86400000 === 399,
      firstRound.map((c) => c.from + '–' + c.to).join(' · '));
    for (let i = 0; i < 50 && !/ตรวจกับที่เก็บไว้/.test(log); i++) await wait(100);
    const line = log.split('\n').find((x) => /^AffiliateHub \d{4}-/.test(x)) || '';
    ok('★ เขียนสรุปลง log: นายหน้า 400.25 (ชื่อช่อง) · ของร้าน 900 · ของลูกค้า 827 (บาโบรีวิว) · ค่าคอม · ตรงกับที่เก็บไว้',
      /นายหน้า 400\.25 \(ช่องนายหน้า ก 300\.25, ช่องนายหน้า ข 100\.00\)/.test(line) && /ของร้าน \(ไปทาง SellerHub\) 900\.00 \(Product GMV Max/.test(line)
      && /ของลูกค้า \(ไม่นับ\) 827\.00 \(บาโบรีวิว 827\.00\)/.test(line) && /ค่าคอมนายหน้า 1,900\.50/.test(line)
      && /ค่าแอดเก่าสุดที่ AffiliateHub มี 2026-11-27/.test(line) && /ตรวจกับที่เก็บไว้: ตรงกัน/.test(line), line);
    const ch = await call('/api/ads/channels?from=2026-11-01&to=2026-11-30', as('owner-999'));
    const chIn = (n) => (ch.body.items || []).find((x) => x.name === n) || {};
    ok('★ ค่าแอดรายช่อง พ.ย.: นายหน้า ก 300.25 ข 100 (นายหน้าก่อน มากไปน้อย) · Product GMV Max 900 ของร้าน · บาโบรีวิว 827 ของลูกค้า',
      ch.status === 200 && ch.body.items[0].name === 'ช่องนายหน้า ก' && chIn('ช่องนายหน้า ก').amount === '300.25' && chIn('ช่องนายหน้า ข').amount === '100.00'
      && chIn('Product GMV Max').side === 'brand' && chIn('Product GMV Max').amount === '900.00' && chIn('บาโบรีวิว').side === 'client'
      && chIn('บาโบรีวิว').amount === '827.00' && chIn('บาโบรีวิว').days === 2, JSON.stringify(ch.body.items));
    ok('★ รหัสทีมบัญชีดูค่าแอดรายช่องไม่ได้ (403)', (await call('/api/ads/channels?from=2026-11-01&to=2026-11-30', as('staff-111'))).status === 403);
    for (let i = 0; i < 50 && !/ค่าแอดนายหน้ารายช่อง 2026-11-01–2026-11-30/.test(log); i++) await wait(100);
    const mline = log.split('\n').find((x) => /ค่าแอดนายหน้ารายช่อง 2026-11-01–2026-11-30/.test(x)) || '';
    ok('★ log บอกค่าแอดนายหน้ารายช่องของ พ.ย. ทั้งเดือน', /รวม 400\.25 · ช่องนายหน้า ก 300\.25 · ช่องนายหน้า ข 100\.00$/.test(mline), mline);
    const sales = await call('/api/sales?from=2026-11-01&to=2026-11-30', as('owner-999'));
    const s27 = sales.body.items.find((x) => x.date === '2026-11-27');
    ok('★ ค่าคอมเข้าเป็นรายได้ของรายการเดียวกัน (kind affiliate): ยอดขาย 12,000 ค่าคอม 1,500.50 — ไม่รวมของลูกค้า',
      s27 && s27.shop === 'TikTok นายหน้า' && s27.kind === 'affiliate' && s27.gmv === '12000.00' && s27.received === '1500.50'
      && s27.cogs === '0.00' && s27.source === 'affiliatehub', JSON.stringify(s27));
    const st = await call('/api/affiliatehub', as('owner-999'));
    ok('สถานะ: ดึงสำเร็จ บอกช่วง ค่าแอด และค่าคอมของช่วง', st.status === 200 && st.body.ok === true && st.body.on === true
      && Math.abs(st.body.spend - 400.25) < 1e-9 && Math.abs(st.body.commission - 1900.5) < 1e-9 && !!st.body.at, JSON.stringify(st.body));
    ok('สถานะมีการแยกค่าแอดตามเจ้าของ และผลตรวจกับที่เก็บไว้', st.body.breakdown && st.body.breakdown.client.spend === 827
      && st.body.check && st.body.check.ok === true && st.body.oldest === '2026-11-27' && st.body.wide
      && st.body.wide.breakdown.affiliate.spend === 400.25 && (Date.parse(st.body.wide.to) - Date.parse(st.body.wide.from)) / 86400000 === 44,
      JSON.stringify(st.body.check));
    ok('★ รหัสทีมบัญชีดูสถานะและสั่งดึงไม่ได้ (403)', (await call('/api/affiliatehub', as('staff-111'))).status === 403
      && (await call('/api/affiliatehub/run', as('staff-111', { method: 'POST' }))).status === 403);
    ok('/api/me บอกว่าดึง AffiliateHub อยู่', (await call('/api/me', as('owner-999'))).body.affiliatehub === true);

    console.log('\n[3] ดึงตอนนี้ · ค่าคอมดึงไม่ได้');
    SPEND.rows[1].spend = 500;           // AffiliateHub อ่านค่าแอดเพิ่ม
    earningsDown = true;
    const run = await call('/api/affiliatehub/run', as('owner-999', { method: 'POST' }));
    const after = await call('/api/ads?from=2026-11-27&to=2026-11-27', as('owner-999'));
    ok('★ ดึงตอนนี้: ยอดใหม่แทนยอดเดิม ไม่ซ้ำแถว (600) · ค่าคอมพังเสียเฉพาะค่าคอม', run.status === 200 && run.body.ok === true
      && /404/.test(run.body.commissionError) && after.body.items.length === 1 && after.body.items[0].amount === '600.00',
      JSON.stringify(after.body.items) + ' · ' + run.body.commissionError);
    const ch2 = await call('/api/ads/channels?from=2026-11-27&to=2026-11-27', as('owner-999'));
    ok('ดึงซ้ำ: ค่าแอดรายช่องแทนที่ทั้งวัน ไม่บวกซ้ำ (นายหน้า ก 500)', ((ch2.body.items || []).find((x) => x.name === 'ช่องนายหน้า ก') || {}).amount === '500.00',
      JSON.stringify(ch2.body.items));
  } finally {
    srv.kill();
  }

  console.log('\n[4] กุญแจผิด → เว็บยังทำงาน เก็บข้อผิดพลาดไว้ให้เจ้าของเห็น');
  const srv2 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(PORT + 1), APP_PASSCODE: 'staff-111', APP_OWNER_PASSCODE: 'owner-999',
      AFFILIATEHUB_API_BASE: FAKE, AFFILIATEHUB_API_KEY: 'wrong' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log2 = '';
  srv2.stdout.on('data', (d) => { log2 += d; });
  srv2.stderr.on('data', (d) => { log2 += d; });
  try {
    for (let i = 0; i < 80 && !/AffiliateHub ตอบ 401/.test(log2); i++) await wait(100);
    const st2 = await fetch('http://127.0.0.1:' + (PORT + 1) + '/api/affiliatehub', { headers: { 'x-passcode': b64('owner-999') } }).then((r) => r.json());
    ok('★ สถานะบอกว่าดึงไม่สำเร็จ พร้อมเหตุผลจาก AffiliateHub', st2.ok === false && /401/.test(st2.error) && /กุญแจ/.test(st2.error), st2.error);
    const h = await fetch('http://127.0.0.1:' + (PORT + 1) + '/health').then((r) => r.status);
    ok('เว็บยังเปิดได้ปกติ', h === 200);
  } finally { srv2.kill(); }

  console.log('\n[5] ไม่ตั้งกุญแจ → ไม่ดึง');
  const srv3 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(PORT + 2), APP_OWNER_PASSCODE: 'owner-999', APP_PASSCODE: 'staff-111',
      AFFILIATEHUB_API_BASE: '', AFFILIATEHUB_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log3 = '';
  srv3.stdout.on('data', (d) => { log3 += d; });
  try {
    for (let i = 0; i < 80 && !/พอร์ต/.test(log3); i++) await wait(100);
    const before = seen.length;
    await wait(300);
    const run3 = await fetch('http://127.0.0.1:' + (PORT + 2) + '/api/affiliatehub/run', { method: 'POST', headers: { 'x-passcode': b64('owner-999') } });
    ok('ไม่มีการเรียก AffiliateHub และสั่งดึงได้ 409 บอกให้ตั้งกุญแจ', seen.length === before && run3.status === 409 && !/ดึงฝั่งนายหน้า/.test(log3));
  } finally { srv3.kill(); }
  fake.close();
  finish();
})().catch((e) => { console.error(e); process.exit(1); });

function finish() {
  console.log('\n' + (fail ? 'ไม่ผ่าน ' + fail + ' ข้อ · ผ่าน ' + pass + ' ข้อ' : 'ผ่านทั้งหมด ' + pass + ' ข้อ'));
  process.exit(fail ? 1 : 0);
}
