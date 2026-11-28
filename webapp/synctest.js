/* ทดสอบการเก็บข้อมูลบนเซิร์ฟเวอร์ด้วย PostgreSQL จริงและเบราว์เซอร์จริง
   ต้องมี DATABASE_URL ชี้ไปฐานข้อมูลเปล่า */
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { spawn } = require('child_process');
const path = require('path');

let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  ✓ ' + n + (x ? ' — ' + x : '')); }
  else { fail++; console.log('  ✗ ' + n + (x ? ' — ' + x : '')); }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(env, port) {
  const p = spawn(process.execPath, [path.join(__dirname, 'server.js')],
    { env: { ...process.env, ...env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  p.stdout.on('data', (d) => { log += d; });
  p.stderr.on('data', (d) => { log += d; });
  return { p, log: () => log };
}

(async () => {
  const DB_URL = process.env.DATABASE_URL;
  if (!DB_URL) { console.error('ต้องตั้ง DATABASE_URL'); process.exit(1); }
  {
    const { Client } = require('pg');
    const c = new Client({ connectionString: DB_URL });
    await c.connect();
    await c.query('DROP TABLE IF EXISTS duly_state, duly_state_history, financii_state, financii_state_history, financii_trash');
    await c.end();
  }
  const PASSCODE = 'ลับสุดยอด-1234';

  console.log('\n[1] เซิร์ฟเวอร์ที่ไม่ได้ต่อฐานข้อมูล ต้องทำงานเหมือนเดิม');
  const s0 = startServer({ DATABASE_URL: '', APP_DATABASE_URL: '', APP_PASSCODE: '' }, 4610);
  await wait(1200);
  const c0 = await (await fetch('http://127.0.0.1:4610/api/config')).json();
  ok('รายงานว่าเก็บในเบราว์เซอร์', c0.storage === 'browser');
  const st0 = await fetch('http://127.0.0.1:4610/api/state');
  ok('เรียก /api/state แล้วบอกชัดว่ายังไม่ได้ต่อฐานข้อมูล', st0.status === 404);
  s0.p.kill();

  console.log('\n[2] ต่อฐานข้อมูลจริงและมีรหัสผ่าน');
  const s1 = startServer({ DATABASE_URL: DB_URL, APP_PASSCODE: PASSCODE }, 4611);
  await wait(2000);
  const base = 'http://127.0.0.1:4611';
  const cfg = await (await fetch(base + '/api/config')).json();
  ok('รายงานว่าเก็บบนเซิร์ฟเวอร์', cfg.storage === 'server');
  ok('บอกว่าต้องใช้รหัสผ่าน', cfg.needsPasscode === true);
  const h = await (await fetch(base + '/health')).json();
  ok('health บอกสถานะที่เก็บข้อมูล', h.storage === 'server' && h.service === 'financii-webapp',
    JSON.stringify(h));

  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
  const noPass = await fetch(base + '/api/state');
  ok('★ ไม่ใส่รหัสผ่านอ่านข้อมูลไม่ได้', noPass.status === 401);
  const wrongPass = await fetch(base + '/api/state', { headers: { 'x-passcode': b64('เดามั่ว') } });
  ok('★ รหัสผ่านผิดอ่านข้อมูลไม่ได้', wrongPass.status === 401);

  const H = { 'x-passcode': b64(PASSCODE), 'content-type': 'application/json' };
  const empty = await (await fetch(base + '/api/state', { headers: H })).json();
  ok('ฐานข้อมูลเปล่าคืน version 0', empty.version === 0 && empty.data === null, JSON.stringify(empty).slice(0, 120));

  console.log('\n[3] เบราว์เซอร์เครื่องที่หนึ่ง');
  const browser = await chromium.launch();
  const errs = [];
  const ctxA = await browser.newContext();
  const A = await ctxA.newPage();
  A.on('pageerror', (e) => errs.push('A: ' + e.message));
  await A.goto(base);
  try { await A.waitForSelector('#main .card', { timeout: 10000 }); }
  catch (e) {
    console.log('    main:', (await A.evaluate(() => document.getElementById('main').innerHTML)).slice(0, 200));
    console.log('    SYNC:', await A.evaluate(() => JSON.stringify({ m: SYNC.mode, s: SYNC.status })));
    console.log('    errs:', errs.slice(0, 3).join(' | '));
    console.log('    server log:', s1.log().slice(0, 300));
    throw e;
  }
  ok('ยังไม่ใส่รหัสผ่านจะเจอหน้าเข้าสู่ระบบ', await A.$eval('#main h2',
    (e) => e.textContent.indexOf('เข้าสู่ระบบ') >= 0).catch(() => false) && !!(await A.$('[name="passcode"]')));

  await A.fill('[name="passcode"]', 'ผิดแน่นอน');
  await A.click('[data-act="pass:submit"]');
  await A.waitForTimeout(600);
  ok('ใส่รหัสผิดยังไม่ให้เข้า', await A.$('[name="passcode"]') !== null);

  await A.fill('[name="passcode"]', PASSCODE);
  await A.click('[data-act="pass:submit"]');
  await A.waitForSelector('#main .kpis', { timeout: 10000 });
  await A.waitForTimeout(1500);
  const stA = await A.evaluate(() => ({ mode: SYNC.mode, version: SYNC.version, entries: DB.entries.length }));
  ok('เข้าได้และสร้างข้อมูลตัวอย่างขึ้นเซิร์ฟเวอร์', stA.mode === 'server' && stA.version >= 1,
    'รุ่นที่ ' + stA.version + ' · ใบสำคัญ ' + stA.entries);

  console.log('\n[4] ออกใบกำกับภาษีแล้วต้องอยู่บนเซิร์ฟเวอร์จริง');
  await A.evaluate(() => { STATE.screen = 'invoices'; STATE.sel = null; render(); });
  await A.click('[data-act="new:invoice"]');
  await A.waitForSelector('#modal.show');
  await A.selectOption('[name="l0_item"]', 'SW-220');
  await A.fill('[name="l0_qty"]', '10');
  await A.click('[data-act="modal:submit"]');
  await A.waitForFunction(() => !document.getElementById('modal').classList.contains('show'));
  await A.waitForTimeout(1500);
  const after = await A.evaluate(() => ({ version: SYNC.version, no: DB.docs.invoice[0].no, n: DB.docs.invoice.length }));
  ok('เลขรุ่นเพิ่มขึ้นหลังบันทึก', after.version > stA.version, 'รุ่นที่ ' + after.version);
  ok('ป้ายบอกว่าบันทึกขึ้นเซิร์ฟเวอร์แล้ว', await A.$eval('#syncTag',
    (e) => e.textContent.indexOf('บันทึกขึ้นเซิร์ฟเวอร์') >= 0));

  const fromDb = await (await fetch(base + '/api/state', { headers: H })).json();
  ok('★ อ่านจากฐานข้อมูลตรง ๆ แล้วเจอใบกำกับที่เพิ่งออก',
    fromDb.data.docs.invoice[0].no === after.no, after.no);
  ok('เลขรุ่นในฐานข้อมูลตรงกับที่เบราว์เซอร์ถือ', fromDb.version === after.version);

  console.log('\n[5] เบราว์เซอร์เครื่องที่สอง ต้องเห็นข้อมูลชุดเดียวกัน');
  const ctxB = await browser.newContext();
  const B = await ctxB.newPage();
  B.on('pageerror', (e) => errs.push('B: ' + e.message));
  await B.goto(base);
  await B.waitForSelector('#main .card', { timeout: 10000 });
  await B.fill('[name="passcode"]', PASSCODE);
  await B.click('[data-act="pass:submit"]');
  await B.waitForSelector('#main .kpis', { timeout: 10000 });
  const stB = await B.evaluate(() => ({ version: SYNC.version, no: DB.docs.invoice[0].no, n: DB.docs.invoice.length }));
  ok('★ เครื่องที่สองเห็นใบกำกับของเครื่องแรก', stB.no === after.no, stB.no);
  ok('เลขรุ่นตรงกันทั้งสองเครื่อง', stB.version === after.version);

  console.log('\n[6] สองเครื่องแก้พร้อมกัน ต้องไม่ทับกันเงียบ ๆ');
  await B.evaluate(() => { STATE.screen = 'invoices'; STATE.sel = null; render(); });
  await B.click('[data-act="new:invoice"]');
  await B.waitForSelector('#modal.show');
  await B.selectOption('[name="l0_item"]', 'CB-16');
  await B.fill('[name="l0_qty"]', '5');
  await B.click('[data-act="modal:submit"]');
  await B.waitForFunction(() => !document.getElementById('modal').classList.contains('show'));
  await B.waitForTimeout(1500);
  const vB = await B.evaluate(() => SYNC.version);
  ok('เครื่องที่สองบันทึกได้', vB > stB.version, 'รุ่นที่ ' + vB);

  /* เครื่องแรกยังถือรุ่นเก่าอยู่ พอบันทึกต้องถูกปฏิเสธและดึงของใหม่มาแทน */
  await A.evaluate(() => { STATE.screen = 'invoices'; STATE.sel = null; render(); });
  await A.click('[data-act="new:invoice"]');
  await A.waitForSelector('#modal.show');
  await A.selectOption('[name="l0_item"]', 'WR-25');
  await A.fill('[name="l0_qty"]', '3');
  await A.click('[data-act="modal:submit"]');
  await A.waitForFunction(() => !document.getElementById('modal').classList.contains('show'));
  await A.waitForTimeout(2000);
  const conflict = await A.evaluate(() => ({
    version: SYNC.version, status: SYNC.status,
    toast: document.getElementById('toast').textContent,
  }));
  ok('★ ระบบจับได้ว่ามีการแก้จากอีกเครื่อง', conflict.toast.indexOf('อีกเครื่อง') >= 0, conflict.toast.slice(0, 60));
  ok('ดึงข้อมูลรุ่นล่าสุดมาแทน ไม่เขียนทับของเครื่องอื่น', conflict.version === vB,
    'รุ่นที่ ' + conflict.version);
  const survived = await (await fetch(base + '/api/state', { headers: H })).json();
  ok('★ ใบกำกับของเครื่องที่สองไม่หายไป',
    survived.data.docs.invoice.some((d) => d.lines.some((l) => l.itemCode === 'CB-16')));

  console.log('\n[7] หลายบริษัทในฐานข้อมูลเดียว ต้องแยกกันเด็ดขาด');
  const before = await A.evaluate(() => ({ book: SYNC.book, invoices: DB.docs.invoice.length }));
  await A.click('[data-act="company:new"]');
  await A.waitForSelector('#modal.show');
  await A.fill('[name="coname"]', 'บริษัท ที่สอง จำกัด');
  await A.fill('[name="coyear"]', '2026');
  await A.click('[data-act="modal:submit"]');
  await A.waitForFunction(() => !document.getElementById('modal').classList.contains('show'));
  await A.waitForTimeout(2000);
  const co2 = await A.evaluate(() => ({
    book: SYNC.book, name: DB.company.name, invoices: DB.docs.invoice.length,
    entries: DB.entries.length, books: SYNC.books.length,
  }));
  ok('สร้างบริษัทที่สองบนเซิร์ฟเวอร์ได้', co2.book !== before.book && co2.name === 'บริษัท ที่สอง จำกัด');
  ok('★ บริษัทใหม่ไม่มีข้อมูลของบริษัทเดิมติดมา', co2.invoices === 0 && co2.entries === 0);
  ok('รายชื่อบริษัทมีสองเล่ม', co2.books === 2, co2.books + ' เล่ม');

  const booksApi = await (await fetch(base + '/api/books', { headers: H })).json();
  ok('★ ฐานข้อมูลเก็บแยกคนละแถว', booksApi.books.length === 2,
    booksApi.books.map((b) => b.name + '(' + b.entries + ' ใบสำคัญ)').join(' · '));
  const rowA = booksApi.books.find((b) => b.book === before.book);
  const rowB = booksApi.books.find((b) => b.book === co2.book);
  ok('แถวของบริษัทแรกยังมีรายการครบ', rowA && rowA.entries > 0, rowA && String(rowA.entries));
  ok('แถวของบริษัทที่สองว่างเปล่า', rowB && rowB.entries === 0);

  const bookA = await (await fetch(base + '/api/state?book=' + before.book, { headers: H })).json();
  const bookB = await (await fetch(base + '/api/state?book=' + co2.book, { headers: H })).json();
  ok('★ อ่านทีละบริษัทได้ข้อมูลคนละชุด',
    bookA.data.docs.invoice.length === before.invoices && bookB.data.docs.invoice.length === 0,
    before.invoices + ' ใบ vs ' + bookB.data.docs.invoice.length + ' ใบ');
  ok('เลขรุ่นนับแยกกันคนละบริษัท', bookA.version !== bookB.version || bookB.version === 1);

  /* เครื่องที่สองต้องเห็นบริษัทที่สองด้วย และสลับไปมาได้ */
  await B.reload();
  await B.waitForSelector('#main .card', { timeout: 10000 });
  await B.fill('[name="passcode"]', PASSCODE).catch(() => {});
  const needPass = await B.$('[data-act="pass:submit"]');
  if (needPass) { await B.click('[data-act="pass:submit"]'); await B.waitForSelector('#main .kpis', { timeout: 10000 }); }
  await B.waitForTimeout(800);
  ok('เครื่องที่สองเห็นครบทั้งสองบริษัท',
    await B.evaluate(() => SYNC.books.length) === 2);
  await B.selectOption('#bookSel', co2.book);
  await B.waitForTimeout(1200);
  const bView = await B.evaluate(() => ({ name: DB.company.name, invoices: DB.docs.invoice.length }));
  ok('★ สลับบริษัทจากอีกเครื่องแล้วเห็นข้อมูลถูกเล่ม',
    bView.name === 'บริษัท ที่สอง จำกัด' && bView.invoices === 0, bView.name);

  /* กลับมาบริษัทแรก ข้อมูลต้องครบเท่าเดิม */
  await A.selectOption('#bookSel', before.book);
  await A.waitForTimeout(1200);
  ok('★ กลับบริษัทแรกข้อมูลครบเท่าเดิม',
    await A.evaluate(() => DB.docs.invoice.length) === before.invoices);

  console.log('\n[8] เก็บฉบับย้อนหลังไว้กู้ได้');
  const { Client } = require('pg');
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  const hist = await c.query(
    "SELECT count(*)::int n, max(version)::int v FROM financii_state_history WHERE book NOT LIKE 'co-%'");
  ok('มีประวัติทุกรุ่นที่เคยบันทึก', hist.rows[0].n >= 3, hist.rows[0].n + ' ฉบับ ล่าสุดรุ่นที่ ' + hist.rows[0].v);
  await c.end();

  console.log('\n[9] ลบบริษัทที่เพิ่มผิด — ย้ายไปถังขยะบนเซิร์ฟเวอร์ กู้คืนได้');
  const wrong = await fetch(base + '/api/books?book=' + co2.book, { method: 'DELETE', headers: H,
    body: JSON.stringify({ confirmName: 'บริษัท ผิดชื่อ จำกัด', reason: 'ทดสอบ' }) });
  ok('★ พิมพ์ชื่อยืนยันไม่ตรง เซิร์ฟเวอร์ไม่ลบ', wrong.status === 409
    && (await (await fetch(base + '/api/books', { headers: H })).json()).books.length === 2);
  const delNoPass = await fetch(base + '/api/books?book=' + co2.book, { method: 'DELETE',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmName: 'บริษัท ที่สอง จำกัด' }) });
  ok('ไม่มีรหัสผ่านลบไม่ได้', delNoPass.status === 401);
  /* ลบบริษัทที่เปิดอยู่จากหน้าจอ */
  await A.selectOption('#bookSel', co2.book);
  await A.waitForTimeout(1200);
  await A.click('[data-act="company:manage"]');
  await A.waitForSelector('#main [data-act="company:delete:' + co2.book + '"]');
  await A.click('#main [data-act="company:delete:' + co2.book + '"]');
  await A.waitForSelector('#modal.show [name="confirmName"]');
  await A.fill('#modal [name="confirmName"]', 'บริษัท ที่สอง จำกัด');
  await A.fill('#modal [name="reason"]', 'เพิ่มผิดบริษัท ทดสอบ');
  /* จำลอง Safari: เริ่มดาวน์โหลดไฟล์เมื่อไหร่ คำขอที่กำลังส่งอยู่ถูกยกเลิกทั้งหมด (ของจริงเซิร์ฟเวอร์เห็น 499 จอขึ้น "Load failed") */
  await A.evaluate(() => {
    const live = new Set();
    const orig = window.fetch;
    window.__net = [];
    window.fetch = function (url, opts) {
      const ac = new AbortController();
      live.add(ac);
      window.__net.push((opts && opts.method) || 'GET');
      return orig(url, Object.assign({}, opts, { signal: ac.signal })).finally(() => live.delete(ac));
    };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) { window.__net.push('download(ยกเลิก ' + live.size + ' คำขอ)'); live.forEach((ac) => ac.abort()); }
      return click.call(this);
    };
  });
  const [dl] = await Promise.all([A.waitForEvent('download'), A.click('#modal [data-act="modal:submit"]')]);
  await A.waitForTimeout(1500);
  const afterUi = await A.evaluate(() => ({ book: SYNC.book, name: DB.company.name, books: SYNC.books.length, trash: COMPANY.trash.length }));
  ok('★ ลบจากหน้าจอแล้วสลับกลับบริษัทแรก รายชื่อเหลือบริษัทเดียว และมีในถังขยะ', afterUi.book === before.book
    && afterUi.books === 1 && afterUi.trash === 1, JSON.stringify(afterUi));
  ok('ได้ไฟล์สำรองของบริษัทที่ลบ', /^Financii-backup-.*\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  const net = await A.evaluate(() => window.__net);
  ok('★ ดาวน์โหลดไฟล์สำรองเป็นขั้นสุดท้าย ไม่มีคำขอค้างให้ Safari ยกเลิก (เคยขึ้น "Load failed" บนไอแพด)',
    net.indexOf('DELETE') >= 0 && net[net.length - 1] === 'download(ยกเลิก 0 คำขอ)', net.join(' → '));
  const trashApi = (await (await fetch(base + '/api/trash', { headers: H })).json()).items;
  ok('ถังขยะบนเซิร์ฟเวอร์เก็บชื่อ เหตุผล และวันที่ลบ', trashApi.length === 1 && trashApi[0].name === 'บริษัท ที่สอง จำกัด'
    && trashApi[0].reason === 'เพิ่มผิดบริษัท ทดสอบ' && !!trashApi[0].deletedAt);
  ok('บริษัทแรกบนเซิร์ฟเวอร์ไม่ถูกแตะ', (await (await fetch(base + '/api/state?book=' + before.book, { headers: H })).json())
    .data.docs.invoice.length === before.invoices);
  await B.reload();
  await B.waitForTimeout(1500);
  ok('เครื่องที่สองไม่เห็นบริษัทที่ลบแล้ว', await B.evaluate(() => SYNC.books.length) === 1);
  const rest = await (await fetch(base + '/api/trash/restore?id=' + trashApi[0].id, { method: 'POST', headers: H })).json();
  const restoredState = await (await fetch(base + '/api/state?book=' + rest.book, { headers: H })).json();
  ok('★ กู้คืนจากถังขยะได้ ข้อมูลครบและรหัสสมุดเดิม', rest.book === co2.book && restoredState.data.company.name === 'บริษัท ที่สอง จำกัด'
    && (await (await fetch(base + '/api/books', { headers: H })).json()).books.length === 2);
  await fetch(base + '/api/books?book=' + co2.book, { method: 'DELETE', headers: H,
    body: JSON.stringify({ confirmName: 'บริษัท ที่สอง จำกัด', reason: 'ลบอีกครั้งเพื่อทดสอบลบถาวร' }) });
  const t2 = (await (await fetch(base + '/api/trash', { headers: H })).json()).items[0];
  const badPurge = await fetch(base + '/api/trash?id=' + t2.id, { method: 'DELETE', headers: H, body: JSON.stringify({ confirmName: 'ผิด' }) });
  const goodPurge = await fetch(base + '/api/trash?id=' + t2.id, { method: 'DELETE', headers: H, body: JSON.stringify({ confirmName: 'บริษัท ที่สอง จำกัด' }) });
  const cc = new Client({ connectionString: DB_URL });
  await cc.connect();
  const histLeft = (await cc.query('SELECT count(*)::int n FROM financii_state_history WHERE book = $1', [co2.book])).rows[0].n;
  const histMain = (await cc.query('SELECT count(*)::int n FROM financii_state_history WHERE book = $1', [before.book])).rows[0].n;
  await cc.end();
  ok('★ ลบถาวรต้องพิมพ์ชื่อถูก แล้วถังขยะและประวัติของบริษัทนั้นหาย ส่วนประวัติบริษัทอื่นยังอยู่',
    badPurge.status === 409 && goodPurge.status === 200 && histLeft === 0 && histMain > 0
    && (await (await fetch(base + '/api/trash', { headers: H })).json()).items.length === 0);

  console.log('\n[10] หน้าที่เปิดค้างไว้รู้ว่ามีรุ่นใหม่ขึ้นเซิร์ฟเวอร์แล้ว');
  const build0 = await A.evaluate(() => SYNC.build);
  const sameBuild = await A.evaluate(() => checkBuild());
  ok('รุ่นเดียวกับเซิร์ฟเวอร์ ไม่ขึ้นแถบรุ่นใหม่', /^[0-9a-f]{16}$/.test(build0) && sameBuild === false
    && await A.evaluate(() => !document.getElementById('updBar')), build0);
  await A.evaluate(() => { SYNC.build = 'รุ่นเก่าที่เปิดค้างไว้'; });
  const found = await A.evaluate(() => checkBuild());
  const barTxt = await A.evaluate(() => (document.getElementById('updBar') || {}).textContent || '');
  ok('★ เซิร์ฟเวอร์มีรุ่นใหม่ หน้าที่เปิดค้างไว้ขึ้นแถบให้รีเฟรช (เคยกดลบบริษัทด้วยโค้ดเก่าไม่ได้)', found === true && /รุ่นใหม่/.test(barTxt), barTxt);
  await Promise.all([A.waitForNavigation(), A.click('#updBar [data-act="app:reload"]')]);
  await A.waitForTimeout(1500);
  ok('กดรีเฟรชตอนนี้แล้วโหลดรุ่นล่าสุด แถบหายไป ยังเข้าระบบอยู่', await A.evaluate(() =>
    !document.getElementById('updBar') && SYNC.build.length === 16 && SYNC.status !== 'locked'));

  ok('ไม่มีข้อผิดพลาดในคอนโซลของทั้งสองเครื่อง', errs.length === 0, errs.slice(0, 2).join(' | '));

  await browser.close();
  s1.p.kill();
  console.log('\n' + (fail === 0 ? 'ผ่านทั้งหมด ' + pass + ' ข้อ' : 'ผ่าน ' + pass + ' ไม่ผ่าน ' + fail));
  process.exit(fail ? 1 : 0);
})();
