/* ทดสอบวิดเจ็ต iPhone บนเซิร์ฟเวอร์จริง (server.js + store.js + PostgreSQL) + ไอคอนหน้าจอโฮม
   ต้องมี DATABASE_URL — รันด้วย DATABASE_URL=... node webapp/widgettest.js
   สคริปต์ Scriptable รันใน Node ด้วยตัวจำลอง API ของ Scriptable (ListWidget Request FileManager …) ไม่ต้องมี iPhone */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { ctx } = require('./testlib');

let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  ✓ ' + n + (x ? ' — ' + x : '')); }
  else { fail++; console.log('  ✗ ' + n + (x ? ' — ' + x : '')); }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const OWNER = 'เจ้าของ9999', TEAM = 'ร่วม1234';

/* ---------- ตัวจำลอง API ของ Scriptable — เก็บข้อความทุกบรรทัดที่วิดเจ็ตวาด ---------- */
function scriptable(family, files) {
  const texts = [];
  class Color { constructor(hex, a) { this.hex = hex; this.a = a; } static white() { return new Color('#ffffff'); } }
  const Font = new Proxy({}, { get: (t, k) => (size) => ({ font: String(k), size }) });
  class Size { constructor(w, h) { this.width = w; this.height = h; } }
  class Rect { constructor(x, y, w, h) { Object.assign(this, { x, y, w, h }); } }
  class Path { addRoundedRect(r) { if (!(r instanceof Rect)) throw new Error('addRoundedRect ต้องได้ Rect'); } }
  class LinearGradient {}
  class DrawContext {
    setFillColor() {} addPath() {} fillPath() {} setFont() {} setTextColor() {} setTextAlignedCenter() {}
    drawTextInRect(t, r) { if (!(r instanceof Rect)) throw new Error('drawTextInRect ต้องได้ Rect'); texts.push(String(t)); }
    getImage() { if (!(this.size instanceof Size)) throw new Error('DrawContext ไม่ได้ตั้ง size'); return { image: true }; }
  }
  class Stack {
    constructor() { this.children = []; }
    layoutHorizontally() {} layoutVertically() {} centerAlignContent() {} setPadding() {} addSpacer() {}
    addStack() { const s = new Stack(); this.children.push(s); return s; }
    addText(t) { if (typeof t !== 'string') throw new Error('addText ต้องได้ข้อความ ได้ ' + typeof t); texts.push(t); return {}; }
    addImage(i) { if (!i) throw new Error('addImage ได้ภาพว่าง'); return {}; }
  }
  class ListWidget extends Stack { async presentSmall() {} async presentMedium() {} async presentLarge() {} }
  class Request {
    constructor(url) { this.url = url; this.headers = {}; }
    async loadJSON() {
      const r = await fetch(this.url, { headers: this.headers, signal: AbortSignal.timeout(5000) });
      this.response = { statusCode: r.status };
      return r.json();
    }
    async loadImage() {
      const r = await fetch(this.url, { signal: AbortSignal.timeout(5000) });
      if (!r.ok || !/image\/png/.test(r.headers.get('content-type'))) throw new Error('ไม่ใช่ภาพ');
      return { image: true };
    }
  }
  const fm = { documentsDirectory: () => '/docs', joinPath: (a, b) => a + '/' + b, writeString: (p, s) => { files[p] = s; },
    readString: (p) => files[p], fileExists: (p) => p in files, writeImage: (p, i) => { files[p] = i; }, readImage: (p) => files[p] };
  const out = { widget: null };
  const env = { Color, Font, Size, Rect, Path, LinearGradient, DrawContext, ListWidget, Request,
    FileManager: { local: () => fm }, config: { runsInWidget: true, widgetFamily: family },
    Script: { setWidget: (w) => { out.widget = w; }, complete() {} }, Device: { screenSize: () => new Size(393, 852) }, args: {} };
  return { env, texts, out };
}
async function runWidget(source, family, files) {
  const s = scriptable(family, files || {});
  const AsyncFunction = (async () => {}).constructor;
  await new AsyncFunction(...Object.keys(s.env), source)(...Object.values(s.env));
  return { texts: s.texts, widget: s.out.widget };
}

(async () => {
  const DB_URL = process.env.DATABASE_URL;
  if (!DB_URL) { console.error('ต้องตั้ง DATABASE_URL'); process.exit(1); }
  const PORT = 3931;
  const srv = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), APP_PASSCODE: TEAM, APP_OWNER_PASSCODE: OWNER },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  srv.stdout.on('data', (d) => { log += d; });
  srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 50 && !/พอร์ต/.test(log); i++) await wait(100);
  const base = 'http://127.0.0.1:' + PORT;
  const H = (p) => ({ 'content-type': 'application/json', 'x-passcode': b64(p) });
  const BOOK = 'wtest' + Date.now().toString(36);

  try {
    console.log('\n[1] โลโก้ ไอคอนหน้าจอโฮม แมนิเฟสต์');
    const icon = await fetch(base + '/icons/apple-touch-icon.png');
    const buf = Buffer.from(await icon.arrayBuffer());
    ok('★ ไอคอนหน้าจอโฮม iPhone เป็นภาพ PNG 180×180', icon.status === 200 && /image\/png/.test(icon.headers.get('content-type'))
      && buf.readUInt32BE(16) === 180 && buf.readUInt32BE(20) === 180, icon.status + ' ' + buf.readUInt32BE(16) + '×' + buf.readUInt32BE(20));
    const man = await (await fetch(base + '/manifest.webmanifest')).json();
    ok('แมนิเฟสต์บอกชื่อแอป ไอคอน 192/512 และแบบ maskable เปิดเต็มจอ', man.short_name === 'Financii' && man.display === 'standalone'
      && man.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
    const okIcons = await Promise.all(man.icons.map((i) => fetch(base + '/' + i.src).then((r) => r.status)));
    ok('ไอคอนทุกตัวในแมนิเฟสต์โหลดได้', okIcons.every((s) => s === 200), okIcons.join(','));
    const page = await (await fetch(base + '/')).text();
    ok('หน้าเว็บประกาศไอคอนหน้าจอโฮม แมนิเฟสต์ และชื่อแอป', /rel="apple-touch-icon" href="icons\/apple-touch-icon\.png"/.test(page)
      && /rel="manifest"/.test(page) && /apple-mobile-web-app-title" content="Financii"/.test(page));
    const sneaky = await (await fetch(base + '/icons/..%2Fserver.js')).text();
    const sneaky2 = await (await fetch(base + '/icons/../store.js')).text();
    ok('★ เส้นทางไฟล์แปลก ๆ ไม่ได้ไฟล์โค้ดเซิร์ฟเวอร์ (ได้หน้าเว็บแทน)', sneaky.indexOf("require('./store')") < 0 && sneaky2.indexOf('withClient') < 0);

    console.log('\n[2] กุญแจวิดเจ็ต — เฉพาะเจ้าของ');
    ctx.buildSeed();
    const data = JSON.parse(JSON.stringify(ctx.DB));
    const put = await fetch(base + '/api/state?book=' + BOOK, { method: 'PUT', headers: H(TEAM), body: JSON.stringify({ version: 0, data }) });
    ok('สร้างสมุดทดสอบ (บริษัทข้อมูลตัวอย่าง)', put.status === 200, String(put.status));
    ok('ไม่มีกุญแจ อ่านวิดเจ็ตไม่ได้', (await fetch(base + '/api/widget?book=' + BOOK)).status === 401);
    ok('★ รหัสทีมสร้างกุญแจวิดเจ็ตไม่ได้ (403)', (await fetch(base + '/api/widget-key?book=' + BOOK, { method: 'POST', headers: H(TEAM) })).status === 403);
    const st0 = await (await fetch(base + '/api/widget-key?book=' + BOOK, { headers: H(OWNER) })).json();
    ok('เริ่มต้นยังไม่มีวิดเจ็ต', st0.set === false);
    const k1 = await (await fetch(base + '/api/widget-key?book=' + BOOK, { method: 'POST', headers: H(OWNER) })).json();
    ok('เจ้าของสร้างกุญแจได้ (สุ่มยาว ใช้ในลิงก์ได้)', /^[A-Za-z0-9_-]{32}$/.test(k1.key || '') && k1.book === BOOK);
    const auth = (k) => ({ headers: { authorization: 'Bearer ' + k } });

    console.log('\n[3] ตัวเลขในวิดเจ็ตตรงกับเครื่องบัญชี');
    await fetch(base + '/api/ads?book=' + BOOK, { method: 'PUT', headers: H(OWNER), body: JSON.stringify({ items: [
      { date: '2026-07-30', shop: 'TikTok A', amount: 1500.5 }, { date: '2026-07-31', shop: 'TikTok A', amount: 900 }] }) });
    const w = await (await fetch(base + '/api/widget?book=' + BOOK, auth(k1.key))).json();
    const T = '2026-07-31';
    ctx.loadState(data);
    const bt = (v) => Math.round(v / 100) / 100;
    const ar = ctx.aging('ar', T);
    const cmp = ctx.adsCompare('2026-07-01', T, [{ date: '2026-07-30', amount: '1500.50' }, { date: '2026-07-31', amount: '900' }]);
    ok('★ ข้อมูล ณ วันที่ของบริษัทตัวอย่าง · ยอดขายเดือนนี้ กำไรสุทธิ เงินสด ตรงกับเครื่องบัญชี', w.asOf === T && w.demo === true
      && w.month.sales === bt(cmp.totals.sales) && w.month.profit === bt(ctx.incomeStatement('2026-07-01', T).net)
      && w.cash === bt(ctx.balBySub(ctx.CASH_SUB, T)), JSON.stringify({ sales: w.month.sales, profit: w.month.profit, cash: w.cash }));
    ok('★ ค่าแอดจากหน้าเจ้าของเข้ามาในวิดเจ็ต: วันนี้ 900 · ทั้งเดือน 2,400.50 · กำไรหลังค่าแอดหักแล้ว', w.today.ad === 900 && w.month.ad === 2400.5
      && w.month.net === bt(cmp.totals.net), JSON.stringify(w.month));
    ok('ลูกหนี้ เจ้าหนี้ และยอดขาย 7 วัน', w.ar.total === bt(ar.totals.total) && w.ar.overdueCount === 5 && w.ap.due7Count === 2
      && w.last7.length === 7 && w.last7[6].date === T, JSON.stringify({ ar: w.ar, ap: w.ap }));
    ok('ไม่ส่งข้อมูลดิบของสมุดบัญชีออกไป (มีแต่ตัวเลขสรุป)', !('entries' in w) && !('docs' in w) && JSON.stringify(w).length < 3000);

    console.log('\n[4] กุญแจผิด เปลี่ยน และปิด');
    ok('กุญแจผิด → 401', (await fetch(base + '/api/widget?book=' + BOOK, auth('x' + k1.key.slice(1)))).status === 401);
    ok('★ กุญแจของสมุดนี้ใช้กับสมุดอื่นไม่ได้', (await fetch(base + '/api/widget?book=default', auth(k1.key))).status === 401);
    ok('รหัสผ่านใช้แทนกุญแจวิดเจ็ตไม่ได้', (await fetch(base + '/api/widget?book=' + BOOK, { headers: H(OWNER) })).status === 401);
    const k2 = await (await fetch(base + '/api/widget-key?book=' + BOOK, { method: 'POST', headers: H(OWNER) })).json();
    const old = await fetch(base + '/api/widget?book=' + BOOK, auth(k1.key));
    const neu = await fetch(base + '/api/widget?book=' + BOOK, auth(k2.key));
    ok('★ สร้างสคริปต์ใหม่แล้ว กุญแจเดิมใช้ไม่ได้ทันที กุญแจใหม่ใช้ได้', old.status === 401 && neu.status === 200);

    console.log('\n[5] สคริปต์ Scriptable ทำงานจริง (ตัวจำลอง)');
    const tpl = await (await fetch(base + '/widget/financii-widget.js')).text();
    ok('ต้นแบบสคริปต์โหลดได้ มีช่องให้เติมที่อยู่ สมุด กุญแจ', /__SITE__/.test(tpl) && /__BOOK__/.test(tpl) && /__KEY__/.test(tpl));
    const fill = (site, key) => tpl.replace('__SITE__', site).replace('__BOOK__', BOOK).replace('__KEY__', key);
    const files = {};
    const med = await runWidget(fill(base, k2.key), 'medium', files);
    ok('★ วิดเจ็ตขนาดกลาง: ยอดขายวันนี้ เดือนนี้ กำไรหลังค่าแอด เงินสด ลูกหนี้เกินกำหนด · แตะแล้วเปิดเว็บ',
      ['ยอดขายวันนี้', 'ยอดขายเดือนนี้', 'กำไรหลังค่าแอด', '15.28 ล้าน', 'เกินกำหนด 5 ใบ', '6.39 ล้าน', 'จ่ายใน 7 วัน 2 ราย'].every((t) => med.texts.indexOf(t) >= 0)
      && med.widget && med.widget.url === base, med.texts.join(' | '));
    const sm = await runWidget(fill(base, k2.key), 'small', files);
    ok('วิดเจ็ตเล็ก: ยอดขายวันนี้ตัวใหญ่ + เดือนนี้ กำไร เงินสด', ['ยอดขายวันนี้', 'เดือนนี้', '2.82 ล้าน', 'เงินสด'].every((t) => sm.texts.indexOf(t) >= 0), sm.texts.join(' | '));
    const lg = await runWidget(fill(base, k2.key), 'large', files);
    ok('★ วิดเจ็ตใหญ่: วันนี้ เดือนนี้ เงินเข้าออก กำไรสุทธิตามบัญชี และกราฟยอดขาย 7 วัน (25/7–31/7)',
      ['วันนี้', 'เดือนนี้', 'เงินเข้าออก', 'กำไรสุทธิ (บัญชี)', '602,180', 'ยอดขาย 7 วันล่าสุด', '25/7', '31/7'].every((t) => lg.texts.indexOf(t) >= 0), lg.texts.join(' | '));
    const acc = await runWidget(fill(base, k2.key), 'accessoryRectangular', files);
    ok('วิดเจ็ตหน้าจอล็อก: 3 บรรทัดสั้น', acc.texts.length === 3 && /^ขายวันนี้/.test(acc.texts[1]), acc.texts.join(' | '));
    const off = await runWidget(fill('http://127.0.0.1:1', k2.key), 'medium', files);
    ok('★ เน็ตหลุด: ใช้ตัวเลขล่าสุดที่เก็บไว้ บอกว่าออฟไลน์', off.texts.some((t) => /ออฟไลน์/.test(t)) && off.texts.indexOf('15.28 ล้าน') >= 0, off.texts.slice(0, 2).join(' | '));
    const bad = await runWidget(fill(base, k1.key), 'medium', {});
    ok('กุญแจถูกยกเลิก: บอกให้สร้างสคริปต์ใหม่', bad.texts.indexOf('กุญแจวิดเจ็ตใช้ไม่ได้แล้ว') >= 0, bad.texts.join(' | '));

    console.log('\n[6] หน้าตั้งค่าในเว็บ: เจ้าของสร้างและคัดลอกสคริปต์');
    const browser = await chromium.launch();
    const bctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await bctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    const P = await bctx.newPage();
    const errs = [];
    P.on('pageerror', (e) => errs.push(e.message));
    await P.goto(base);
    await P.waitForSelector('[name="passcode"]');
    ok('หน้าเข้าสู่ระบบมีโลโก้', await P.$('.login-brand img[src="icons/mark-128.png"]') !== null);
    await P.fill('[name="passcode"]', TEAM);
    await P.click('[data-act="pass:submit"]');
    await P.waitForFunction(() => typeof SYNC !== 'undefined' && SYNC.role === 'staff', null, { timeout: 15000 });
    await P.evaluate(() => { STATE.screen = 'settings'; render(); });
    await P.waitForTimeout(500);
    ok('★ รหัสทีมไม่เห็นการ์ดวิดเจ็ต', await P.evaluate(() => !/วิดเจ็ต iPhone/.test(document.getElementById('main').textContent)));
    await P.evaluate(() => { passForget(); });
    await P.goto(base);
    await P.waitForSelector('[name="passcode"]');
    await P.fill('[name="passcode"]', OWNER);
    await P.click('[data-act="pass:submit"]');
    await P.waitForFunction(() => typeof SYNC !== 'undefined' && SYNC.role === 'owner', null, { timeout: 15000 });
    await P.evaluate(() => { STATE.screen = 'settings'; render(); });
    await P.waitForSelector('#main [data-act="widget:new"]', { timeout: 10000 });
    await P.click('#main [data-act="widget:new"]');
    await P.waitForSelector('#modal.show #f_widgetScript', { timeout: 10000 });
    const script = await P.$eval('#f_widgetScript', (e) => e.value);
    ok('★ สคริปต์ที่ได้เติมที่อยู่เว็บ สมุด และกุญแจแล้ว', script.indexOf('const SITE = "' + base + '"') >= 0 && !/__KEY__|__SITE__|__BOOK__/.test(script)
      && /const KEY = "[A-Za-z0-9_-]{32}"/.test(script));
    await P.click('#modal [data-act="modal:submit"]');
    await P.waitForTimeout(300);
    const clip = await P.evaluate(() => navigator.clipboard.readText());
    ok('กดคัดลอกแล้วสคริปต์อยู่ในคลิปบอร์ดครบ', clip === script, clip.length + ' ตัวอักษร');
    const fromUi = await runWidget(clip, 'medium', {});
    ok('★ สคริปต์ที่คัดลอกจากเว็บใช้งานได้จริง', fromUi.texts.indexOf('ยอดขายวันนี้') >= 0 && fromUi.texts.indexOf('กุญแจวิดเจ็ตใช้ไม่ได้แล้ว') < 0,
      fromUi.texts.slice(0, 4).join(' | '));
    await P.click('#modal [data-act="modal:close"]').catch(() => {});
    await P.evaluate(() => { STATE.screen = 'settings'; render(); });
    await P.waitForSelector('#main [data-act="widget:off"]');
    P.once('dialog', (d) => d.accept());
    await P.click('#main [data-act="widget:off"]');
    await P.waitForTimeout(800);
    const afterOff = await runWidget(clip, 'medium', {});
    ok('★ กดปิดวิดเจ็ตแล้ว สคริปต์เดิมขึ้นว่ากุญแจใช้ไม่ได้', afterOff.texts.indexOf('กุญแจวิดเจ็ตใช้ไม่ได้แล้ว') >= 0);
    ok('ไม่มีข้อผิดพลาดในคอนโซล', errs.length === 0, errs.slice(0, 2).join(' | '));
    await browser.close();
  } catch (e) {
    console.error(e);
    fail++;
  } finally {
    srv.kill();
  }
  console.log('\n' + (fail === 0 ? 'ผ่านทั้งหมด ' + pass + ' ข้อ' : 'ผ่าน ' + pass + ' ไม่ผ่าน ' + fail));
  process.exit(fail ? 1 : 0);
})();
