/* ทดสอบหน้าเจ้าของ: ยอดขาย กำไร เทียบค่าแอด รายวัน — รันด้วย node webapp/uitest-owner.js (สร้าง index.html ก่อน)
   ส่วนที่ 1–3 เปิดไฟล์ตรง (เก็บในเบราว์เซอร์) · ส่วนที่ 4 ต้องมี DATABASE_URL — เปิดผ่าน server.js จริง ทดสอบรหัสร่วมกับรหัสเจ้าของ */
const { spawn } = require('child_process');
const path = require('path');
const T = require('./uitestlib');
const ok = T.ok;
const { chromium } = require('/opt/node22/lib/node_modules/playwright');

(async () => {
  const { page, errors } = await T.open();
  await T.blank(page, '2026-10');
  await page.evaluate(() => {
    const cust = savePartner({ kind:'customer', name:'บริษัท ลูกค้าดี จำกัด', taxId:'0105540022881', branch:'00000', address:'1 ถนนสุขุมวิท', termDays: 30 }).partner.code;
    const it = saveItem({ name:'ครีม ก', type:'stock', uom:'ชิ้น', price:'300' }).item.code;
    saveStockAdj({ kind:'opening', date:'2026-10-01', lines:[{ itemCode: it, qty: 50, value:'5000' }] });
    issueInvoice({ partnerCode: cust, date:'2026-10-02', lines:[{ itemCode: it, desc:'ครีม ก', qty: 5, price:'300', taxCode:'VAT7' }] });
    issueInvoice({ partnerCode: cust, date:'2026-10-03', lines:[{ itemCode: it, desc:'ครีม ก', qty: 2, price:'300', taxCode:'VAT7' }] });
    save(); STATE.screen = 'dashboard'; render();
  });

  console.log('\n[1] เมนูและหน้าเจ้าของ (เปิดแบบเก็บในเบราว์เซอร์ = ผู้ใช้คนเดียว เห็นหน้าเจ้าของ)');
  const navHas = () => page.evaluate(() => Array.from(document.querySelectorAll('#nav .nav-i')).some((e) => /ยอดขาย กำไร ค่าแอด/.test(e.textContent)));
  ok('เมนูภาพรวมมี "ยอดขาย กำไร ค่าแอด"', await navHas());
  await page.evaluate(() => dispatch('go:ownerdaily'));
  await page.waitForTimeout(250);
  const pk = await page.evaluate(() => ({ label: document.querySelector('#periodWrap .pw-label').textContent,
    val: document.getElementById('periodSel').value, now: ownerToday().slice(0, 7), period: STATE.period }));
  ok('★ ปุ่มมุมขวาบนในหน้านี้เป็น "ดูข้อมูล" เริ่มที่เดือนปัจจุบัน', pk.label === 'ดูข้อมูล' && pk.val === 'm:' + pk.now, JSON.stringify(pk));
  await page.selectOption('#periodSel', 'm:2026-10');
  await page.waitForTimeout(250);
  ok('เลือกเดือนที่ดูในหน้านี้ ไม่เปลี่ยนงวดบัญชี', await page.evaluate(() => STATE.period) === pk.period);
  const k0 = await page.evaluate(() => document.querySelector('#main .kpis').textContent);
  ok('★ ยอดขาย 2,100 (ก่อนภาษี) กำไรขั้นต้น 1,400 ก่อนมีค่าแอด', /2,100\.00/.test(k0) && /1,400\.00/.test(k0), k0.slice(0, 120));

  console.log('\n[2] กรอกค่าแอด แก้ ลบ เลือกร้าน');
  async function addAd(date, shop, amount) {
    await page.click('#main [data-act="owner:ad"]');
    await page.waitForSelector('#modal.show');
    await page.fill('#modal [name="adDate"]', date);
    await page.fill('#modal [name="adShop"]', shop);
    await page.fill('#modal [name="adAmount"]', amount);
    await page.click('#modal [data-act="modal:submit"]');
    await T.closed(page);
    await page.waitForTimeout(200);
  }
  await addAd('2026-10-02', 'TikTok ร้าน A', '400');
  await addAd('2026-10-02', 'TikTok ร้าน B', '100.50');
  await addAd('2026-10-03', 'TikTok ร้าน A', '900');
  const row = (d) => page.evaluate((d) => { const tr = Array.from(document.querySelectorAll('#main table.dt tbody tr')).find((x) => x.textContent.indexOf(d) >= 0);
    return tr ? Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.trim()) : null; }, d);
  const r2 = await row('02/10/2569');
  ok('★ 2 ต.ค.: ขาย 1,500 ต้นทุน 500 กำไรขั้นต้น 1,000 ค่าแอด 500.50 กำไรหลังค่าแอด 499.50 ROAS 3.00', r2 && r2[1] === '1,500.00'
    && r2[2] === '500.00' && r2[4] === '500.50' && r2[5] === '499.50' && r2[6] === '3.00 เท่า', JSON.stringify(r2));
  const r3 = await row('03/10/2569');
  ok('★ 3 ต.ค. ค่าแอด 900 มากกว่ากำไรขั้นต้น 400 → ขาดทุน (500.00) แสดงสีติดลบ', r3 && r3[5] === '(500.00)'
    && await page.evaluate(() => Array.from(document.querySelectorAll('#main table.dt tbody tr')).find((x) => /03\/10\/2569/.test(x.textContent)).querySelectorAll('td')[5].classList.contains('neg')), JSON.stringify(r3));
  const k1 = await page.evaluate(() => document.querySelector('#main .kpis').textContent);
  ok('สรุปบนสุด: ค่าแอด 1,400.50 กำไรหลังค่าแอด (0.50) ขาดทุน 1 วัน', /1,400\.50/.test(k1) && /\(0\.50\)/.test(k1) && /ขาดทุนหลังค่าแอด 1 วัน/.test(k1), k1.slice(0, 200));
  ok('กราฟรายวันมีแท่งยอดขายและค่าแอด พร้อมคำอธิบาย', await page.evaluate(() => document.querySelectorAll('#main svg.chart path.mk').length === 4
    && /ยอดขาย/.test(document.querySelector('#main .legend').textContent) && /ค่าแอด/.test(document.querySelector('#main .legend').textContent)));
  await page.click('#main [data-act="ownshop:' + encodeURIComponent('TikTok ร้าน B') + '"]');
  await page.waitForTimeout(150);
  const kB = await page.evaluate(() => document.querySelector('#main .kpis').textContent);
  ok('★ เลือกเฉพาะร้าน B: ค่าแอด 100.50 ยอดขายเท่าเดิม', /100\.50/.test(kB) && /2,100\.00/.test(kB), kB.slice(0, 160));
  await page.click('#main [data-act="ownshop:"]');
  await page.waitForTimeout(150);
  await page.click('#main [data-act="owner:edit:' + encodeURIComponent('2026-10-03|TikTok ร้าน A') + '"]');
  await page.waitForSelector('#modal.show');
  await page.fill('#modal [name="adAmount"]', '300');
  await page.click('#modal [data-act="modal:submit"]');
  await T.closed(page);
  await page.waitForTimeout(200);
  const r3b = await row('03/10/2569');
  ok('แก้ค่าแอด 3 ต.ค. เป็น 300 → กำไรหลังค่าแอด 100.00', r3b && r3b[4] === '300.00' && r3b[5] === '100.00', JSON.stringify(r3b));
  await page.click('#main [data-act="owner:del:' + encodeURIComponent('2026-10-02|TikTok ร้าน B') + '"]');
  await page.waitForTimeout(250);
  ok('ลบค่าแอดร้าน B แล้วเหลือ 2 รายการ', await page.evaluate(() => OWNER.ads.length === 2));
  await page.click('#main [data-act="owner:ad"]');
  await page.waitForSelector('#modal.show');
  await page.fill('#modal [name="adAmount"]', '-5');
  await page.click('#modal [data-act="modal:submit"]');
  await page.waitForTimeout(150);
  ok('ค่าแอดติดลบไม่รับ หน้าต่างยังเปิดอยู่', await page.evaluate(() => document.getElementById('modal').classList.contains('show')
    && /ตั้งแต่ 0/.test(document.getElementById('toast').textContent)));
  await page.click('#modal [data-act="modal:close"]');

  console.log('\n[3] จอโทรศัพท์');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => render());
  await page.waitForTimeout(150);
  ok('หน้าเจ้าของบนจอ 375px ไม่ล้นแนวนอน', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  ok('ไม่มีข้อผิดพลาดในคอนโซล (ส่วนเก็บในเบราว์เซอร์)', errors.length === 0, errors.slice(0, 2).join(' | '));

  console.log('\n[4] ผ่านเซิร์ฟเวอร์จริง: รหัสร่วมไม่เห็น รหัสเจ้าของเห็น SellerHub ส่งค่าแอดเข้ามา');
  if (!process.env.DATABASE_URL) {
    console.log('  (ข้าม — ไม่ได้ตั้ง DATABASE_URL)');
  } else {
    const { Client } = require('pg');
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    await c.query('DROP TABLE IF EXISTS financii_state, financii_state_history, financii_trash, financii_ad_spend, financii_shop_sales, financii_shop_products, financii_settings');
    await c.end();
    const PORT = 3931;
    const srv = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      env: { ...process.env, PORT: String(PORT), APP_PASSCODE: 'staff-111', APP_OWNER_PASSCODE: 'owner-999', APP_INGEST_KEY: 'k-123' },
      stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    srv.stdout.on('data', (d) => { log += d; });
    srv.stderr.on('data', (d) => { log += d; });
    for (let i = 0; i < 60 && !/พอร์ต/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 950 } });
      const errs = [];
      p.on('pageerror', (e) => errs.push(e.message));
      p.on('dialog', (d) => d.accept());
      const base = 'http://127.0.0.1:' + PORT + '/';
      await p.goto(base);
      await p.waitForSelector('[name="passcode"]');
      await p.fill('[name="passcode"]', 'staff-111');
      await p.click('[data-act="pass:submit"]');
      await p.waitForFunction(() => SYNC.role !== null, null, { timeout: 15000 });
      const st = await p.evaluate(() => ({ role: SYNC.role, nav: Array.from(document.querySelectorAll('#nav .nav-i')).some((e) => /ค่าแอด/.test(e.textContent)) }));
      ok('★ เข้าด้วยรหัสร่วม: สิทธิ์ staff ไม่มีเมนูยอดขาย กำไร ค่าแอด', st.role === 'staff' && !st.nav, JSON.stringify(st));
      await p.evaluate(() => dispatch('go:ownerdaily'));
      await p.waitForTimeout(300);
      ok('รหัสร่วมเปิดหน้าเจ้าของตรง ๆ ก็เห็นแค่ข้อความให้เข้าด้วยรหัสเจ้าของ', await p.evaluate(() => /หน้านี้สำหรับเจ้าของ/.test(document.getElementById('main').textContent)
      && !document.querySelector('#main .kpis')));
      const ing = await fetch(base + 'api/ingest/ad-spend', { method: 'POST', headers: { authorization: 'Bearer k-123', 'content-type': 'application/json' },
        body: JSON.stringify({ source: 'sellerhub', items: [{ date: '2026-07-10', shop: 'TikTok ร้าน A', amount: 1234.5 }] }) });
      ok('SellerHub ส่งค่าแอดเข้ามาด้วยกุญแจได้', ing.status === 200);
      await p.evaluate(() => dispatch('go:settings'));
      await p.waitForTimeout(200);
      ok('หน้าตั้งค่ามีการ์ดการเข้าใช้งาน ปุ่มเข้าสู่ระบบเจ้าของและออกจากระบบ', await p.evaluate(() => !!document.querySelector('#main [data-act="owner:login"]')
        && !!document.querySelector('#main [data-act="owner:logout"]')));
      await p.click('#main [data-act="owner:login"]');
      await p.waitForSelector('#modal.show');
      await p.fill('#modal [name="ownerPass"]', 'ผิด');
      await p.click('#modal [data-act="modal:submit"]');
      await p.waitForTimeout(500);
      ok('รหัสเจ้าของผิด ไม่ได้สิทธิ์ และยังใช้งานด้วยรหัสร่วมต่อได้', await p.evaluate(() => SYNC.role === 'staff' && SYNC.passcode === 'staff-111'));
      await p.fill('#modal [name="ownerPass"]', 'owner-999');
      await p.click('#modal [data-act="modal:submit"]');
      await p.waitForFunction(() => SYNC.role === 'owner', null, { timeout: 10000 });
      await p.evaluate(() => { STATE.screen = 'ownerdaily'; render(); dispatch('ownview:m:2026-07'); });
      await p.waitForFunction(() => OWNER.ads.length > 0, null, { timeout: 10000 });
      const ow = await p.evaluate(() => ({ nav: Array.from(document.querySelectorAll('#nav .nav-i')).some((e) => /ค่าแอด/.test(e.textContent)),
        list: document.getElementById('main').textContent }));
      ok('★ เข้าด้วยรหัสเจ้าของ: มีเมนู เห็นค่าแอดที่ SellerHub ส่งมา 1,234.50', ow.nav && /1,234\.50/.test(ow.list) && /SellerHub/.test(ow.list));
      ok('★ การ์ดเชื่อม AffiliateHub (ฝั่งนายหน้า) แยกจาก SellerHub บอกว่ายังไม่ได้ตั้งกุญแจ', /เชื่อมกับ AffiliateHub \(ฝั่งนายหน้า\)ยังไม่ได้ตั้งกุญแจ/.test(ow.list)
        && /AFFILIATEHUB_API_KEY/.test(ow.list));
      ok('การ์ดเชื่อม SellerHub บอกที่อยู่ส่งข้อมูลและสมุดบัญชี', /\/api\/ingest\/ad-spend/.test(ow.list) && /\/api\/ingest\/sales/.test(ow.list)
        && /เปิดรับข้อมูลแล้ว/.test(ow.list));
      /* การ์ดตามชื่อ และตัวเลขสรุปของการ์ดนั้น */
      const cardText = (title) => p.evaluate((t) => { const c = Array.from(document.querySelectorAll('#main section.card'))
        .find((x) => x.querySelector('h2') && x.querySelector('h2').textContent.indexOf(t) === 0); return c ? c.textContent : ''; }, title);
      const rowIn = (title, day) => p.evaluate((a) => { const c = Array.from(document.querySelectorAll('#main section.card'))
        .find((x) => x.querySelector('h2') && x.querySelector('h2').textContent.indexOf(a[0]) === 0);
        const tr = c && Array.from(c.querySelectorAll('table.dt tbody tr')).find((x) => x.textContent.indexOf(a[1]) >= 0);
        return tr ? Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.trim()) : null; }, [title, day]);
      ok('★ ยังไม่มีข้อมูลจากระบบอื่น → เปิดแท็บ "ตามบัญชี" ให้เอง · มีแท็บร้านค้า นายหน้า ตามบัญชี และสรุปสองฝั่งบนสุด', await p.evaluate(() =>
        !!document.querySelector('#main [data-act="owntab:shop"]') && !!document.querySelector('#main [data-act="owntab:aff"]')
        && document.querySelector('#main [data-act="owntab:books"]').classList.contains('on')
        && /^ภาพรวม/.test(document.querySelector('#main section.card h2').textContent)));
      /* SellerHub ส่งยอดขายสองร้าน · ค่าแอดร้าน A 1,234.50 (ส่งไว้ข้างบน) */
      const sIng = await fetch(base + 'api/ingest/sales', { method: 'POST', headers: { authorization: 'Bearer k-123', 'content-type': 'application/json' },
        body: JSON.stringify({ source: 'sellerhub', items: [
          { date: '2026-07-10', shop: 'TikTok ร้าน A', gmv: 10000, orders: 40, received: 8000, cogs: 3000, pending: 2 },
          { date: '2026-07-10', shop: 'TikTok ร้าน B', gmv: 4000, orders: 10, received: 3000, cogs: 1000 }] }) });
      ok('SellerHub ส่งยอดขายเข้ามาด้วยกุญแจได้', sIng.status === 200);
      await p.evaluate(() => { OWNER.tab = ''; });
      await p.click('#main [data-act="owner:reload"]');
      await p.waitForFunction(() => OWNER.sales.length === 2, null, { timeout: 10000 });
      await p.waitForTimeout(150);
      const sh1 = await rowIn('ร้านค้า (SellerHub)', '10/07/2569');
      /* ทุกร้าน: ยอดขาย 14,000 · 50 ออร์เดอร์ · ได้รับ 11,000 · ต้นทุน 4,000 · ค่าแอด 1,234.50 · สุทธิ 5,765.50 · ROAS 11.34 */
      ok('★ มียอดขายจาก SellerHub → เปิดแท็บร้านค้า: 10 ก.ค. ขาย 14,000 · 50 ออร์เดอร์ · ได้รับ 11,000 · ต้นทุน 4,000 · ค่าแอดร้าน 1,234.50 · กำไร 5,765.50',
        sh1 && sh1[1] === '14,000.00' && sh1[2] === '50' && sh1[3] === '11,000.00' && sh1[4] === '4,000.00' && sh1[5] === '1,234.50'
        && sh1[6] === '5,765.50' && sh1[7] === '11.34 เท่า', JSON.stringify(sh1));
      const kSH = await cardText('ร้านค้า (SellerHub)');
      ok('บอกว่ายอดมาจาก SellerHub และมีออร์เดอร์ที่รอค่าธรรมเนียม 2 ออร์เดอร์', /ยอดขายจาก SellerHub/.test(kSH) && /2 ออร์เดอร์ที่ TikTok ยังไม่ส่งค่าธรรมเนียม/.test(kSH));
      /* ฝั่งนายหน้า (AffiliateHub): ค่าแอด 765.50 และค่าคอม 2,400 ของวันเดียวกัน */
      const AH = { authorization: 'Bearer k-123', 'content-type': 'application/json' };
      await fetch(base + 'api/ingest/ad-spend', { method: 'POST', headers: AH,
        body: JSON.stringify({ source: 'affiliatehub', items: [{ date: '2026-07-10', shop: 'TikTok นายหน้า', amount: 765.5 }] }) });
      await fetch(base + 'api/ingest/sales', { method: 'POST', headers: AH,
        body: JSON.stringify({ source: 'affiliatehub', items: [{ date: '2026-07-10', shop: 'TikTok นายหน้า', kind: 'affiliate', gmv: 20000, received: 2400 }] }) });
      await p.click('#main [data-act="owner:reload"]');
      await p.waitForFunction(() => OWNER.sales.some((x) => x.kind === 'affiliate') && OWNER.ads.some((a) => a.shop === 'TikTok นายหน้า'), null, { timeout: 10000 });
      await p.waitForTimeout(150);
      const shop2 = await rowIn('ร้านค้า (SellerHub)', '10/07/2569');
      ok('★ ค่าแอดนายหน้าไม่ปนฝั่งร้าน: ร้านค้ายังเป็นค่าแอด 1,234.50 กำไร 5,765.50', shop2 && shop2[5] === '1,234.50' && shop2[6] === '5,765.50', JSON.stringify(shop2));
      const sum = await cardText('ภาพรวม');
      /* ร้านค้า 5,765.50 · นายหน้า 2,400 − 765.50 = 1,634.50 · รวม 7,400 */
      ok('★ สรุปบนสุด: ร้านค้า 5,765.50 · นายหน้า 1,634.50 (ค่าคอม 2,400 ค่าแอด 765.50) · รวมสองฝั่ง 7,400', /5,765\.50/.test(sum)
        && /1,634\.50/.test(sum) && /ค่าคอม 2,400\.00/.test(sum) && /ค่าแอดนายหน้า 765\.50/.test(sum) && /7,400\.00/.test(sum), sum.slice(0, 220));
      await p.click('#main [data-act="owntab:aff"]');
      await p.waitForTimeout(150);
      const nRow = await rowIn('นายหน้า (AffiliateHub)', '10/07/2569');
      /* นายหน้า 10 ก.ค.: ขายได้ 20,000 ค่าคอม 2,400 ค่าแอด 765.50 → กำไร 1,634.50 · ROAS 26.13 · ค่าแอด 31.9% ของค่าคอม */
      ok('★ แท็บนายหน้า: ยอดขายของช่อง 20,000 · ค่าคอม 2,400 · ค่าแอด 765.50 · กำไร 1,634.50 · ROAS 26.13 · ค่าแอด 31.9% ของค่าคอม',
        nRow && nRow[1] === '20,000.00' && nRow[2] === '2,400.00' && nRow[3] === '765.50' && nRow[4] === '1,634.50'
        && nRow[5] === '26.13 เท่า' && nRow[6] === '31.9%', JSON.stringify(nRow));
      const affText = await p.evaluate(() => document.getElementById('main').textContent);
      ok('แท็บนายหน้า: รายการค่าแอดนายหน้ามีแต่ของนายหน้า ที่มา AffiliateHub', /ค่าแอดนายหน้า/.test(affText) && /AffiliateHub/.test(affText)
        && !(await cardText('ค่าแอดนายหน้า')).includes('TikTok ร้าน A'));
      await p.click('#main [data-act="owntab:shop"]');
      await p.waitForTimeout(150);
      /* รายละเอียดการขายของร้าน A: ค่าธรรมเนียมแยกหมวด ยกเลิก คืนเงิน และรายสินค้า */
      const H = { authorization: 'Bearer k-123', 'content-type': 'application/json' };
      await fetch(base + 'api/ingest/sales', { method: 'POST', headers: H, body: JSON.stringify({ items: [
        { date: '2026-07-10', shop: 'TikTok ร้าน A', gmv: 10000, orders: 40, received: 8000, cogs: 3000, pending: 2,
          fees: [{ key: 'commission', name: 'ค่าคอมมิชชั่น', amount: 1200 }, { key: 'transaction', name: 'ค่าธรรมเนียมธุรกรรม', amount: 300 }],
          fee_total: 1500, seller_discount: 250, cancelled_orders: 3, cancelled_gmv: 870, returns: 1, refund: 199 }] }) });
      await fetch(base + 'api/ingest/products', { method: 'POST', headers: H, body: JSON.stringify({ shop: 'TikTok ร้าน A', from: '2026-07-01', to: '2026-07-31',
        items: [{ date: '2026-07-10', sku: 'S1', name: 'เจลฟอกฟัน · 50 ml', qty: 20, sales: 6000, received: 5000, fee: 900, cogs: 1800 },
          { date: '2026-07-10', sku: 'S2', name: 'สครับ', qty: 5, sales: 2500, received: 2100, fee: 350, cogs: null }] }) });
      await p.click('#main [data-act="owner:reload"]');
      await p.waitForFunction(() => OWNER.products.length === 2, null, { timeout: 10000 });
      await p.waitForTimeout(150);
      const feeCard = await cardText('ค่าธรรมเนียม ยกเลิก และคืนเงิน');
      ok('★ การ์ดค่าธรรมเนียม: รวม 1,500 ค่าคอม 1,200 ส่วนลดผู้ขาย 250 ยกเลิก 870 (3 ออร์เดอร์) คืนเงิน 199 (1 รายการ)',
        /1,500\.00/.test(feeCard) && /ค่าคอมมิชชั่น1,200\.00/.test(feeCard) && /250\.00/.test(feeCard) && /870\.00/.test(feeCard)
        && /3 ออร์เดอร์/.test(feeCard) && /199\.00/.test(feeCard) && /1 รายการ/.test(feeCard), feeCard.slice(0, 200));
      const pr1 = await rowIn('ยอดขายรายสินค้า', 'เจลฟอกฟัน');
      ok('★ การ์ดรายสินค้า: เจลฟอกฟัน 20 ชิ้น ยอด 6,000 ได้รับ 5,000 ต้นทุน 1,800 กำไร 3,200 (53.3%)', pr1 && pr1[1] === '20' && pr1[2] === '6,000.00'
        && pr1[4] === '5,000.00' && pr1[5] === '1,800.00' && pr1[6] === '3,200.00' && pr1[7] === '53.3%', JSON.stringify(pr1));
      const pr2 = await rowIn('ยอดขายรายสินค้า', 'สครับ');
      ok('สินค้าที่ยังไม่ใส่ต้นทุน: บอกว่ายังไม่ใส่ ไม่คิดกำไร', pr2 && pr2[5] === 'ยังไม่ใส่ต้นทุน' && pr2[6] === '—', JSON.stringify(pr2));
      await p.click('#main [data-act="ownshop:' + encodeURIComponent('TikTok ร้าน B') + '"]');
      await p.waitForTimeout(150);
      ok('เลือกร้าน B: การ์ดรายสินค้าว่าง (สินค้าเป็นของร้าน A)', /ยังไม่มียอดขายรายสินค้าในช่วงนี้/.test(await cardText('ยอดขายรายสินค้า')));
      const shB = await rowIn('ร้านค้า (SellerHub)', '10/07/2569');
      ok('★ เลือกร้าน B: ยอดขาย 4,000 ไม่มีค่าแอด (ค่าแอดเป็นของร้าน A) กำไร 2,000', shB && shB[1] === '4,000.00' && shB[5] === '—' && shB[6] === '2,000.00', JSON.stringify(shB));
      ok('ตัวเลือกร้านในแท็บร้านค้าไม่มีรายการนายหน้า', !(await p.evaluate(() => !!document.querySelector('#main [data-act="ownshop:' + encodeURIComponent('TikTok นายหน้า') + '"]'))));
      await p.click('#main [data-act="ownshop:"]');
      await p.click('#main [data-act="owntab:books"]');
      await p.waitForTimeout(150);
      ok('★ แท็บตามบัญชี: สมุดว่าง ยอดขาย 0 ค่าแอดทุกร้านรวมนายหน้า 2,000', /ยอดขายตามบัญชี/.test(await cardText('ตามบัญชี'))
        && /2,000\.00/.test(await cardText('ตามบัญชี')));

      /* บริษัทที่รับข้อมูล: ย้ายไปบริษัทอื่นแล้วกดให้บริษัทนี้รับกลับ */
      const OWN = { 'content-type': 'application/json', 'x-passcode': Buffer.from('owner-999').toString('base64') };
      const away = await fetch(base + 'api/feed-book', { method: 'PUT', headers: OWN, body: JSON.stringify({ book: 'other-co', move: true }) }).then((r) => r.json());
      ok('ย้ายข้อมูลที่รับมาไปบริษัทอื่นได้ (ค่าแอดที่ระบบส่ง · ยอดขาย · รายสินค้า)', away.ok && away.moved.ads === 2 && away.moved.sales === 3
        && away.moved.products === 2, JSON.stringify(away.moved));
      await p.evaluate(() => { OWNER.feed = undefined; OWNER.key = ''; OWNER.tab = ''; render(); });
      await p.waitForSelector('#main [data-act="feed:here"]', { timeout: 10000 });
      const gone = await p.evaluate(() => ({ note: document.getElementById('main').textContent, sales: OWNER.sales.length }));
      ok('★ หน้านี้บอกว่าข้อมูลส่งเข้าบริษัทอื่นอยู่ พร้อมปุ่มให้บริษัทนี้รับแทน · ยอดของบริษัทนี้หายไปตามที่ย้าย',
        /ส่งเข้าบริษัทอื่นอยู่/.test(gone.note) && /other-co/.test(gone.note) && gone.sales === 0, gone.sales + '');
      await p.click('#main [data-act="feed:here"]');
      await p.waitForFunction(() => OWNER.feed && OWNER.feed.book === SYNC.book && OWNER.sales.length === 3, null, { timeout: 10000 });
      await p.waitForTimeout(150);
      ok('★ กดให้บริษัทนี้รับแทน: ข้อมูลย้ายกลับ ปุ่มหายไป กลับมาที่แท็บร้านค้า', await p.evaluate(() => !document.querySelector('#main [data-act="feed:here"]')
        && document.querySelector('#main [data-act="owntab:shop"]').classList.contains('on')));
      const ing2 = await fetch(base + 'api/ingest/ad-spend', { method: 'POST', headers: AH,
        body: JSON.stringify({ items: [{ date: '2026-07-11', shop: 'TikTok ร้าน A', amount: 10 }] }) }).then((r) => r.json());
      ok('ระบบอื่นส่งมาโดยไม่ระบุบริษัท → เข้าบริษัทที่เลือกไว้', ing2.book === (await p.evaluate(() => SYNC.book)), ing2.book);

      /* ปุ่ม "ดูข้อมูล": เริ่มที่เดือนปัจจุบันทุกครั้งที่เข้าหน้านี้ · ทั้งปีสรุปรายเดือน · ไม่เปลี่ยนงวดบัญชี · ช่วงที่ว่างบอกเดือนที่มีข้อมูล */
      await fetch(base + 'api/ingest/sales', { method: 'POST', headers: AH, body: JSON.stringify({ items: [
        { date: '2026-11-05', shop: 'TikTok ร้าน A', gmv: 3000, orders: 9, received: 2500, cogs: 900 }] }) });
      const acct = await p.evaluate(() => STATE.period);
      await p.evaluate(() => dispatch('go:dashboard'));
      await p.waitForTimeout(150);
      const top = await p.evaluate(() => ({ label: document.querySelector('#periodWrap .pw-label').textContent, val: document.getElementById('periodSel').value }));
      ok('หน้าอื่นปุ่มมุมขวาบนกลับเป็น "งวดบัญชี" ตามเดิม', top.label === 'งวดบัญชี' && top.val === acct, JSON.stringify(top));
      await p.evaluate(() => { OWNER.tab = ''; dispatch('go:ownerdaily'); });
      await p.waitForFunction(() => !OWNER.loading && OWNER.key.indexOf(ownerToday().slice(0, 7)) > 0, null, { timeout: 10000 });
      const v = await p.evaluate(() => ({ view: OWNER.view, now: ownerToday().slice(0, 7), sel: document.getElementById('periodSel').value,
        label: document.querySelector('#periodWrap .pw-label').textContent,
        opts: Array.from(document.querySelectorAll('#periodSel option')).map((o) => o.value) }));
      ok('★ ออกไปหน้าอื่นแล้วกลับมา → เริ่มที่เดือนปัจจุบันเสมอ (ไม่ค้างที่ ก.ค. ที่เลือกไว้)', v.view.kind === 'month' && v.view.code === v.now
        && v.sel === 'm:' + v.now && v.label === 'ดูข้อมูล', JSON.stringify(v.view) + ' ' + v.sel);
      ok('ตัวเลือก: ทั้งปี 2569 และรายเดือน ไม่มีเดือนในอนาคต', v.opts.indexOf('y:2026') >= 0 && v.opts.indexOf('m:2026-07') >= 0
        && v.opts.every((o) => o[0] !== 'm' || o.slice(2) <= v.now), v.opts.slice(0, 6).join(','));
      await p.selectOption('#periodSel', 'y:2026');
      await p.waitForFunction(() => !OWNER.loading && OWNER.key.indexOf('2026-01-01|2026-12-31') > 0, null, { timeout: 10000 });
      await p.evaluate(() => dispatch('owntab:shop'));
      await p.waitForTimeout(150);
      const yJul = await rowIn('ร้านค้า (SellerHub)', 'กรกฎาคม 2569');
      const yNov = await rowIn('ร้านค้า (SellerHub)', 'พฤศจิกายน 2569');
      ok('★ ทั้งปี 2569: ร้านค้าสรุปรายเดือน ก.ค. ยอดขาย 14,000 · 50 ออร์เดอร์ · ค่าแอดร้าน 1,244.50 · พ.ย. 3,000', yJul && yJul[1] === '14,000.00'
        && yJul[2] === '50' && yJul[5] === '1,244.50' && yNov && yNov[1] === '3,000.00', JSON.stringify([yJul, yNov]));
      const yInfo = await p.evaluate(() => ({ title: document.querySelector('#main section.card h2').textContent, period: STATE.period,
        unit: (document.querySelector('#main .legend .unit') || {}).textContent }));
      ok('ภาพรวมบอก "ทั้งปี 2569" · กราฟเป็นรายเดือน · งวดบัญชีไม่เปลี่ยน', /ภาพรวม ทั้งปี 2569/.test(yInfo.title) && /เดือน/.test(yInfo.unit)
        && yInfo.period === acct, JSON.stringify(yInfo));
      const yAd = await rowIn('ค่าแอดร้านค้า', 'กรกฎาคม 2569');
      ok('ทั้งปี: รายการค่าแอดรวมเป็นรายเดือนต่อร้าน (ร้าน A ก.ค. 2 วัน 1,244.50) ไม่มีปุ่มแก้', yAd && yAd[1] === 'TikTok ร้าน A' && yAd[2] === '2'
        && yAd[3] === '1,244.50' && !(await p.$('#main [data-act^="owner:edit"]')), JSON.stringify(yAd));
      await p.evaluate(() => dispatch('owntab:aff'));
      await p.waitForTimeout(150);
      const yAff = await rowIn('นายหน้า (AffiliateHub)', 'กรกฎาคม 2569');
      ok('ทั้งปี: นายหน้าสรุปรายเดือน ก.ค. ค่าคอม 2,400 ค่าแอด 765.50', yAff && yAff[2] === '2,400.00' && yAff[3] === '765.50', JSON.stringify(yAff));
      await p.evaluate(() => dispatch('owntab:shop'));
      await p.selectOption('#periodSel', 'm:2026-09');
      await p.waitForFunction(() => !OWNER.loading && OWNER.key.indexOf('2026-09-01') > 0, null, { timeout: 10000 });
      await p.waitForTimeout(150);
      const note = await cardText('กันยายน 2569 ยังไม่มีข้อมูล');
      ok('★ เลือกเดือนที่ไม่มีข้อมูล: บอกว่าไม่มี · เดือนที่มีข้อมูลพร้อมยอด · ปุ่มไปดู พ.ย.', /ข้อมูลล่าสุดถึง 05\/11\/2569/.test(note)
        && !!(await p.$('#main [data-act="ownview:m:2026-11"]')), note.slice(0, 200));
      const nov = await rowIn('กันยายน 2569 ยังไม่มีข้อมูล', 'พฤศจิกายน 2569');
      const jul = await rowIn('กันยายน 2569 ยังไม่มีข้อมูล', 'กรกฎาคม 2569');
      ok('ตารางเดือนที่มีข้อมูล: พ.ย. ยอดขายร้าน 3,000 · ก.ค. ค่าคอม 2,400 ค่าแอด 2,010 · ล่าสุดอยู่บน', nov && nov[1] === '3,000.00' && nov[3] === '—'
        && jul && jul[2] === '2,400.00' && jul[3] === '2,010.00', JSON.stringify([nov, jul]));
      await p.click('#main [data-act="ownview:m:2026-11"]');
      await p.waitForFunction(() => !OWNER.loading && OWNER.view.code === '2026-11' && OWNER.key.indexOf('2026-11-01') > 0, null, { timeout: 10000 });
      await p.waitForTimeout(150);
      ok('กดไปดู → เปิด พ.ย. การ์ดแจ้งหายไป ปุ่มมุมขวาบนเป็น พ.ย.', !(await cardText('กันยายน 2569 ยังไม่มีข้อมูล'))
        && (await p.evaluate(() => document.getElementById('periodSel').value)) === 'm:2026-11'
        && ((await rowIn('ร้านค้า (SellerHub)', '05/11/2569')) || [])[1] === '3,000.00');
      await p.selectOption('#periodSel', 'y:2025');
      await p.waitForFunction(() => !OWNER.loading && OWNER.key.indexOf('2025-01-01') > 0, null, { timeout: 10000 });
      await p.waitForTimeout(150);
      ok('ทั้งปีที่ไม่มีข้อมูล (2568) ก็บอกเหมือนกัน', !!(await cardText('ทั้งปี 2568 ยังไม่มีข้อมูล')));

      /* แถบเลือกช่วงบนหน้า (ปุ่มธรรมดา กดได้ทุกเครื่อง) · ปุ่มมุมขวาบนใช้รายการของเบราว์เซอร์ ไม่เปิดกล่องค้นหา */
      await p.evaluate(() => dispatch('ownview:m:' + ownerToday().slice(0, 7)));
      await p.waitForFunction(() => !OWNER.loading && OWNER.key.indexOf(ownerToday().slice(0, 7) + '-01') > 0, null, { timeout: 10000 });
      const ym = await p.evaluate(() => { const n = ownerToday().slice(0, 7); const d = new Date(Date.UTC(+n.slice(0, 4), +n.slice(5, 7) - 2, 1)); return { now: n, prev: d.toISOString().slice(0, 7) }; });
      const bar = await p.evaluate(() => Array.from(document.querySelectorAll('#main .owner-period .chip')).map((c) => (c.getAttribute('data-act') || 'ON') + '=' + c.textContent));
      ok('★ แถบบนหน้า: ‹ เดือนก่อน · เดือนนี้ (เลือกอยู่) · ทั้งปี — ไม่มีเดือนในอนาคต', bar[0] === 'ownview:m:' + ym.prev + '=‹ ' + (await p.evaluate((m) => thPeriod(m), ym.prev))
        && /^ON=/.test(bar[1]) && !bar.some((x) => /›/.test(x)) && bar.some((x) => x.indexOf('ownview:y:' + ym.now.slice(0, 4)) === 0), bar.join(' | '));
      await p.click('#main .owner-period [data-act="ownview:m:' + ym.prev + '"]');
      await p.waitForFunction((m) => !OWNER.loading && OWNER.key.indexOf(m + '-01') > 0, ym.prev, { timeout: 10000 });
      const afterPrev = await p.evaluate(() => ({ view: OWNER.view.code, sel: document.getElementById('periodSel').value,
        next: !!document.querySelector('#main .owner-period [data-act="ownview:m:' + ownerToday().slice(0, 7) + '"]') }));
      ok('★ กด ‹ เดือนก่อนบนหน้า → เปลี่ยนเดือนและโหลดข้อมูล · ปุ่มมุมขวาบนตามไปด้วย · มีปุ่มกลับเดือนนี้', afterPrev.view === ym.prev
        && afterPrev.sel === 'm:' + ym.prev && afterPrev.next, JSON.stringify(afterPrev));
      await p.click('#main .owner-period [data-act="ownview:y:' + ym.prev.slice(0, 4) + '"]');
      await p.waitForFunction(() => !OWNER.loading && OWNER.view.kind === 'year', null, { timeout: 10000 });
      ok('กดทั้งปีบนหน้า → ดูทั้งปี', (await p.evaluate(() => document.getElementById('periodSel').value)) === 'y:' + ym.prev.slice(0, 4));
      const nat = await p.evaluate(() => document.getElementById('periodSel').hasAttribute('data-nosearch'));
      await p.click('#periodSel');
      await p.waitForTimeout(150);
      const box = await p.evaluate(() => !!document.querySelector('#selPick.show'));
      await p.keyboard.press('Escape');
      ok('★ ปุ่ม "ดูข้อมูล" มุมขวาบนใช้รายการของเบราว์เซอร์ ไม่เปิดกล่องค้นหา (กล่องค้นหาชนกับ Safari บน iPad)', nat && !box, 'nosearch=' + nat + ' box=' + box);
      await p.evaluate(() => dispatch('go:dashboard'));
      await p.waitForTimeout(100);
      ok('หน้าอื่นปุ่มงวดบัญชีกลับเป็นแบบเดิม', !(await p.evaluate(() => document.getElementById('periodSel').hasAttribute('data-nosearch'))));
      await p.evaluate(() => dispatch('go:ownerdaily'));
      await p.waitForTimeout(150);
      await p.click('#main [data-act="owner:logout"]');
      await p.waitForSelector('[name="passcode"]', { timeout: 10000 });
      ok('★ ออกจากระบบแล้วเบราว์เซอร์ลืมรหัส กลับมาหน้าใส่รหัสผ่าน', await p.evaluate(() => !localStorage.getItem('financii.pass.v2')
        && !sessionStorage.getItem('financii.pass.v2')));
      /* ไม่ติ๊กจำไว้ = เปิดเบราว์เซอร์ใหม่ต้องใส่รหัสอีก · ติ๊กจำไว้ = เข้าได้เลย */
      await p.fill('[name="passcode"]', 'staff-111');
      await p.click('[data-act="pass:submit"]');
      await p.waitForFunction(() => SYNC.role === 'staff', null, { timeout: 15000 });
      const ctx2 = await browser.newContext();
      const p2 = await ctx2.newPage();
      await p2.goto(base);
      await p2.waitForSelector('[name="passcode"]', { timeout: 15000 });
      ok('★ ไม่ติ๊ก "จำไว้ในเครื่องนี้" → เปิดใหม่ต้องใส่รหัส (ไม่เข้าเว็บเองเหมือนเดิม)', await p.evaluate(() => !localStorage.getItem('financii.pass.v2')
        && !!sessionStorage.getItem('financii.pass.v2')) && !!(await p2.$('[name="passcode"]')));
      await p2.fill('[name="passcode"]', 'staff-111');
      await p2.check('[name="passRemember"]');
      await p2.click('[data-act="pass:submit"]');
      await p2.waitForFunction(() => SYNC.role === 'staff', null, { timeout: 15000 });
      ok('ติ๊กจำไว้ → เก็บไว้ในเครื่องนี้', await p2.evaluate(() => !!localStorage.getItem('financii.pass.v2')));
      ok('แถบบนมีปุ่มผู้ใช้บอกสิทธิ์ "ทีมบัญชี"', await p2.evaluate(() => { const b = document.getElementById('userBtn'); return !b.hidden && /ทีมบัญชี/.test(b.textContent); }));
      await ctx2.close();
      ok('ไม่มีข้อผิดพลาดในคอนโซล (ส่วนเซิร์ฟเวอร์)', errs.length === 0, errs.slice(0, 2).join(' | '));
    } finally {
      await browser.close();
      srv.kill();
    }
  }
  /* T.done ตรวจข้อผิดพลาดของหน้าแรกซ้ำ — หน้าแรกตรวจไปแล้วข้างบน */
  errors.length = 0;
  await T.done();
})().catch((e) => { console.error(e); process.exit(1); });
