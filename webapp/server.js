/* เสิร์ฟหน้าเว็บ และถ้ามีฐานข้อมูลก็เก็บสมุดบัญชีไว้บนเซิร์ฟเวอร์ให้ด้วย
   ไม่มีฐานข้อมูล = ทำงานเหมือนเดิมทุกอย่าง เก็บในเบราว์เซอร์ */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const widget = require('./widget');
const affiliatehub = require('./affiliatehub');

const PORT = Number(process.env.PORT || 3000);
const PASSCODE = String(process.env.APP_PASSCODE || '');
/* รหัสเจ้าของ — เข้าได้ทุกหน้าเหมือนรหัสร่วม และเห็นหน้ายอดขาย กำไร ค่าแอด (ข้อมูลค่าแอดส่งให้เฉพาะรหัสนี้)
   ตั้งซ้ำกับรหัสร่วมไม่ได้ ไม่งั้นทุกคนกลายเป็นเจ้าของ — ระบบปิดสิทธิ์เจ้าของไว้แทน */
const OWNER_PASSCODE = process.env.APP_OWNER_PASSCODE && process.env.APP_OWNER_PASSCODE !== PASSCODE
  ? String(process.env.APP_OWNER_PASSCODE) : '';
/* กุญแจสำหรับระบบอื่นส่งค่าแอดเข้ามา (เช่น SellerHub) — แยกจากรหัสเจ้าของ ไม่ต้องฝากรหัสเจ้าของไว้ในระบบอื่น */
const INGEST_KEY = String(process.env.APP_INGEST_KEY || '');
/* บริษัทที่รับข้อมูลจาก SellerHub และ AffiliateHub เมื่อระบบนั้นไม่ได้ระบุ book มา — เจ้าของเลือกจากในแอป
   (ไม่ตั้ง = สมุดหลัก) อ่านจากฐานข้อมูลตอนเริ่ม เก็บไว้ในหน่วยความจำ */
let FEED = null;
const feedBook = () => FEED || store.DEFAULT_BOOK;
affiliatehub.setBookSource(async () => feedBook());
/* รหัสทีมบัญชีที่เจ้าของตั้งจากหน้าตั้งค่า (ใช้เมื่อไม่ได้ตั้ง APP_PASSCODE) — เก็บแฮชไว้ในฐานข้อมูล อ่านมาไว้ในหน่วยความจำตอนเริ่ม */
let TEAM = null;          // { hash, salt } | null
const scrypt = (pass, salt) => crypto.scryptSync(String(pass), Buffer.from(salt, 'hex'), 32).toString('hex');
const teamPassSet = () => Boolean(PASSCODE || TEAM);
/* scrypt ช้าโดยตั้งใจ — จำผลตรวจของรหัสที่เพิ่งตรวจไว้ (เก็บแค่แฮช sha256 ของรหัส) ไม่ต้องคิดใหม่ทุกครั้งที่บันทึก
   เปลี่ยนรหัสทีมแล้วล้างทิ้งทั้งหมด */
const TEAM_OK = new Map();
function teamMatch(got) {
  const k = crypto.createHash('sha256').update(String(got)).digest('hex');
  if (TEAM_OK.has(k)) return TEAM_OK.get(k);
  const ok = sameSecret(scrypt(got, TEAM.salt), TEAM.hash);
  if (TEAM_OK.size > 50) TEAM_OK.clear();
  TEAM_OK.set(k, ok);
  return ok;
}
/* ตั้งรหัสใดรหัสหนึ่งไว้ = ต้องใส่รหัสก่อนเข้าทุกครั้ง (ไม่มีรหัสทีมแต่มีรหัสเจ้าของ = เข้าได้เฉพาะเจ้าของ จนกว่าจะตั้งรหัสทีม) */
const needsPass = () => Boolean(PASSCODE || TEAM || OWNER_PASSCODE);
const html = fs.readFileSync(path.join(__dirname, 'index.html'));
/* ไฟล์ประกอบที่เปิดให้โหลดได้ — ไอคอน (โลโก้ หน้าจอโฮม แท็บเบราว์เซอร์) และแมนิเฟสต์ของแอป
   รายชื่อตายตัวตอนเริ่ม ไม่อ่านตามเส้นทางที่ผู้ใช้ส่งมา จึงไม่มีทางหลุดไปอ่านไฟล์อื่น */
const STATIC = new Map();
function addStatic(urlPath, file, type, maxAge) {
  try { STATIC.set(urlPath, { body: fs.readFileSync(path.join(__dirname, file)), type, maxAge }); }
  catch (e) { console.warn('ไม่พบไฟล์ ' + file); }
}
try {
  fs.readdirSync(path.join(__dirname, 'icons')).filter((f) => /^[a-z0-9-]+\.png$/.test(f))
    .forEach((f) => addStatic('/icons/' + f, 'icons/' + f, 'image/png', 86400));
} catch (e) { /* ไม่มีโฟลเดอร์ไอคอน */ }
addStatic('/favicon.ico', 'icons/favicon-32.png', 'image/png', 86400);
addStatic('/apple-touch-icon.png', 'icons/apple-touch-icon.png', 'image/png', 86400);
addStatic('/manifest.webmanifest', 'manifest.webmanifest', 'application/manifest+json; charset=utf-8', 0);
addStatic('/widget/financii-widget.js', 'scriptable/financii-widget.js', 'text/plain; charset=utf-8', 0);   // ต้นแบบสคริปต์วิดเจ็ต
const etag = '"' + crypto.createHash('sha1').update(html).digest('hex').slice(0, 16) + '"';

const json = (res, code, body) => {
  const b = Buffer.from(JSON.stringify(body));
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': b.length });
  res.end(b);
};

/**
 * เทียบรหัสผ่านแบบใช้เวลาคงที่ ไม่ให้เดาทีละตัวอักษรจากเวลาที่ตอบกลับ
 * ★ ส่วนหัวของ HTTP รับได้แค่อักขระ ASCII รหัสผ่านภาษาไทยจึงต้องเข้ารหัส base64 มา
 *   ไม่งั้นเบราว์เซอร์จะโยนข้อผิดพลาดตั้งแต่ตอนตั้งค่าส่วนหัว
 */
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function sameSecret(got, want) {
  const a = crypto.createHash('sha256').update(String(got)).digest();
  const b = crypto.createHash('sha256').update(String(want)).digest();
  return crypto.timingSafeEqual(a, b);
}
/** สิทธิ์ของผู้เรียก: owner (รหัสเจ้าของ) · staff (รหัสทีมบัญชี หรือไม่ได้ตั้งรหัสใดเลย) · null = รหัสผิด/ไม่มีรหัส */
function roleOf(req) {
  const raw = String(req.headers['x-passcode'] || '');
  const got = raw ? Buffer.from(raw, 'base64').toString('utf8') : '';
  if (OWNER_PASSCODE && got && sameSecret(got, OWNER_PASSCODE)) return 'owner';
  if (!needsPass()) return 'staff';
  if (!got) return null;
  if (PASSCODE) return sameSecret(got, PASSCODE) ? 'staff' : null;
  if (TEAM) return teamMatch(got) ? 'staff' : null;
  return null;
}
const passOk = (req) => roleOf(req) !== null;
/** กุญแจของระบบที่ส่งข้อมูลเข้า — Authorization: Bearer <กุญแจ> หรือ x-api-key */
function ingestOk(req) {
  if (!INGEST_KEY) return false;
  const h = String(req.headers.authorization || '');
  const got = /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '') : String(req.headers['x-api-key'] || '');
  return !!got && sameSecret(got, INGEST_KEY);
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('ข้อมูลใหญ่เกินไป'), { code: 'TOO_LARGE' })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')); }
      catch (e) { reject(Object.assign(new Error('เนื้อหาไม่ใช่ JSON ที่ถูกต้อง'), { code: 'BAD_JSON' })); }
    });
    req.on('error', reject);
  });
}

async function api(req, res, url, query) {
  if (url === '/api/config') {
    return json(res, 200, {
      storage: store.enabled() ? 'server' : 'browser',
      needsPasscode: needsPass(),
      ownerLogin: Boolean(OWNER_PASSCODE),
      teamPassSet: teamPassSet(),
      book: store.DEFAULT_BOOK,
      multiCompany: true,
      build: etag.slice(1, -1),          // รุ่นของหน้าเว็บ — หน้าที่เปิดค้างไว้ใช้เทียบว่ามีรุ่นใหม่ขึ้นแล้วหรือยัง
    });
  }
  if (!store.enabled()) {
    return json(res, 404, { error: { code: 'NO_SERVER_STORAGE',
      message: 'บริการนี้ยังไม่ได้ต่อฐานข้อมูล ข้อมูลถูกเก็บในเบราว์เซอร์' } });
  }
  /* ระบบอื่นส่งข้อมูลรายวันเข้ามา — ใช้กุญแจ ไม่ใช้รหัสผ่าน (ข้อมูลของเจ้าของ เก็บแยกจากสมุดบัญชี)
     POST /api/ingest/ad-spend { book?, source?, items: [{ date: "YYYY-MM-DD", shop, amount }] }
     POST /api/ingest/sales    { book?, source?, items: [{ date, shop, gmv, orders?, received?, cogs?, pending?,
                                 fees?: [{ key, name, amount }], fee_total?, seller_discount?, cancelled_orders?,
                                 cancelled_gmv?, returns?, refund? }] } — ยอดขายรายวันจาก SellerHub
     POST /api/ingest/products { book?, source?, shop, from, to, items: [{ date, sku, name, qty, sales, received, fee, cogs }] }
                               — ยอดขายรายสินค้า แทนที่ทั้งช่วง from–to ของร้านนั้น (items ว่าง = ล้างช่วงนั้น) */
  const INGEST = {
    '/api/ingest/ad-spend': (b, body) => store.adsUpsert(b, body && body.items, (body && body.source) || 'ingest', false),
    '/api/ingest/sales': (b, body) => store.salesUpsert(b, body && body.items, (body && body.source) || 'sellerhub'),
    '/api/ingest/products': (b, body) => store.productsReplace(b, body, (body && body.source) || 'sellerhub'),
  };
  if (INGEST[url]) {
    if (!INGEST_KEY) {
      return json(res, 403, { error: { code: 'INGEST_DISABLED', message: 'ยังไม่ได้ตั้งกุญแจ APP_INGEST_KEY ที่เซิร์ฟเวอร์' } });
    }
    if (!ingestOk(req)) return json(res, 401, { error: { code: 'BAD_KEY', message: 'กุญแจไม่ถูกต้อง' } });
    if (req.method !== 'POST') return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'ใช้ POST' } });
    let body;
    try { body = await readBody(req, 2 * 1024 * 1024); }
    catch (e) { return json(res, 400, { error: { code: e.code || 'BAD_BODY', message: e.message } }); }
    const target = (body && body.book) || query.get('book') || feedBook();
    if (!store.validBook(target)) return json(res, 400, { error: { code: 'BAD_BOOK', message: 'รหัสสมุดไม่ถูกต้อง' } });
    try {
      const r = await INGEST[url](target, body);
      return json(res, 200, Object.assign({ ok: true, book: target }, r));
    } catch (e) {
      if (e.code) return json(res, 400, { error: { code: e.code, message: e.message } });
      throw e;
    }
  }

  /* วิดเจ็ต iPhone อ่านตัวเลขสรุป — ใช้กุญแจวิดเจ็ตที่เจ้าของสร้าง (อ่านอย่างเดียว ไม่ใช่รหัสผ่าน)
     GET /api/widget?book=… · ส่วนหัว Authorization: Bearer <กุญแจ> */
  if (url === '/api/widget') {
    if (req.method !== 'GET') return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'ใช้ GET' } });
    const wbook = query.get('book') || store.DEFAULT_BOOK;
    if (!store.validBook(wbook)) return json(res, 400, { error: { code: 'BAD_BOOK', message: 'รหัสสมุดไม่ถูกต้อง' } });
    const h = String(req.headers.authorization || '');
    const key = h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
    const rec = key ? await store.authGet('widget:' + wbook) : null;
    if (!rec || !sameSecret(sha256(key), rec.hash)) {
      return json(res, 401, { error: { code: 'BAD_WIDGET_KEY', message: 'กุญแจวิดเจ็ตไม่ถูกต้อง หรือถูกยกเลิกแล้ว — สร้างสคริปต์ใหม่ที่หน้าตั้งค่า' } });
    }
    const s = await store.read(wbook);
    if (!s.data) return json(res, 404, { error: { code: 'NOT_FOUND', message: 'ไม่พบสมุดบัญชีนี้' } });
    const r = widget.adsFrom(s.data);
    const ads = await store.adsList(wbook, r.from, r.today);
    res.setHeader('cache-control', 'no-store');
    return json(res, 200, Object.assign({ book: wbook, version: s.version }, widget.summarize(s.data, ads)));
  }

  const role = roleOf(req);
  if (!role) {
    return json(res, 401, { error: { code: 'PASSCODE_REQUIRED', message: 'รหัสผ่านไม่ถูกต้อง' } });
  }

  const book = query.get('book') || store.DEFAULT_BOOK;
  if (!store.validBook(book)) {
    return json(res, 400, { error: { code: 'BAD_BOOK',
      message: 'รหัสสมุดใช้ได้เฉพาะ a-z A-Z 0-9 ขีดกลาง และขีดล่าง' } });
  }

  if (url === '/api/me' && req.method === 'GET') {
    return json(res, 200, { role, ownerLogin: Boolean(OWNER_PASSCODE), ingest: Boolean(INGEST_KEY), affiliatehub: affiliatehub.enabled(),
      affiliateLabel: affiliatehub.LABEL,
      teamPassSet: teamPassSet(), teamPassFrom: PASSCODE ? 'env' : TEAM ? 'app' : null });
  }
  /* เจ้าของตั้ง/เปลี่ยนรหัสทีมบัญชีจากหน้าตั้งค่า — ทุกเครื่องที่ใช้รหัสเดิมต้องเข้าใหม่ */
  if (url === '/api/team-pass' && req.method === 'POST') {
    if (role !== 'owner') return json(res, 403, { error: { code: 'OWNER_ONLY', message: 'เฉพาะเจ้าของตั้งรหัสทีมบัญชีได้' } });
    if (PASSCODE) {
      return json(res, 409, { error: { code: 'ENV_MANAGED',
        message: 'รหัสทีมบัญชีตั้งไว้ที่ Railway (APP_PASSCODE) — ลบตัวแปรนั้นก่อน แล้วค่อยตั้งจากในแอป' } });
    }
    let body;
    try { body = await readBody(req, 4096); } catch (e) { return json(res, 400, { error: { code: 'BAD_BODY', message: e.message } }); }
    const pass = String((body && body.passcode) || '');
    if (pass.length < 6) return json(res, 400, { error: { code: 'TOO_SHORT', message: 'รหัสทีมบัญชีต้องยาวอย่างน้อย 6 ตัวอักษร' } });
    if (OWNER_PASSCODE && pass === OWNER_PASSCODE) {
      return json(res, 400, { error: { code: 'SAME_AS_OWNER', message: 'รหัสทีมบัญชีต้องไม่ซ้ำกับรหัสเจ้าของ' } });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = scrypt(pass, salt);
    await store.authSet('team', hash, salt);
    TEAM = { hash, salt };
    TEAM_OK.clear();
    return json(res, 200, { ok: true });
  }
  /* กุญแจวิดเจ็ต iPhone — เฉพาะเจ้าของ · หนึ่งกุญแจต่อสมุดหนึ่งเล่ม สร้างใหม่ = กุญแจเดิมใช้ไม่ได้ทันที
     เก็บเฉพาะแฮช sha256 (กุญแจสุ่ม 192 บิต ไม่ต้องใช้ scrypt) กุญแจจริงเห็นครั้งเดียวตอนสร้าง */
  if (url === '/api/widget-key') {
    if (role !== 'owner') return json(res, 403, { error: { code: 'OWNER_ONLY', message: 'เฉพาะเจ้าของสร้างวิดเจ็ตได้' } });
    const k = 'widget:' + book;
    if (req.method === 'GET') {
      const rec = await store.authGet(k);
      return json(res, 200, { book, set: Boolean(rec), updatedAt: rec ? rec.updatedAt : null });
    }
    if (req.method === 'POST') {
      const key = crypto.randomBytes(24).toString('base64url');
      await store.authSet(k, sha256(key), 'sha256');
      return json(res, 200, { ok: true, book, key });
    }
    if (req.method === 'DELETE') {
      await store.authDel(k);
      return json(res, 200, { ok: true, book });
    }
    return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'วิธีเรียกไม่ถูกต้อง' } });
  }
  /* ค่าแอดรายวัน — เฉพาะรหัสเจ้าของ (รหัสร่วมได้ 403 ข้อมูลไม่ออกจากเซิร์ฟเวอร์) */
  if (url === '/api/ads') {
    if (role !== 'owner') return json(res, 403, { error: { code: 'OWNER_ONLY', message: 'หน้านี้สำหรับเจ้าของเท่านั้น' } });
    if (req.method === 'GET') {
      const day = (k) => { const v = query.get(k); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
      return json(res, 200, { book, items: await store.adsList(book, day('from'), day('to')) });
    }
    if (req.method === 'PUT') {
      let body;
      try { body = await readBody(req, 2 * 1024 * 1024); }
      catch (e) { return json(res, 400, { error: { code: e.code || 'BAD_BODY', message: e.message } }); }
      try { return json(res, 200, Object.assign({ ok: true }, await store.adsUpsert(book, body && body.items, 'manual', true))); }
      catch (e) {
        if (e.code) return json(res, 400, { error: { code: e.code, message: e.message } });
        throw e;
      }
    }
    return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'วิธีเรียกไม่ถูกต้อง' } });
  }

  /* ยอดขายรายวันที่ SellerHub ส่งมา — เฉพาะรหัสเจ้าของ เหมือนค่าแอด (อ่านอย่างเดียว แก้ได้ที่ SellerHub) */
  if (url === '/api/sales') {
    if (role !== 'owner') return json(res, 403, { error: { code: 'OWNER_ONLY', message: 'หน้านี้สำหรับเจ้าของเท่านั้น' } });
    if (req.method !== 'GET') return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'ใช้ GET' } });
    const day = (k) => { const v = query.get(k); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
    return json(res, 200, { book, items: await store.salesList(book, day('from'), day('to')) });
  }

  /* บริษัทที่รับข้อมูลจาก SellerHub และ AffiliateHub — ดู / ให้บริษัทนี้รับแทน (ย้ายข้อมูลที่รับมาแล้วมาด้วย) เฉพาะเจ้าของ */
  if (url === '/api/feed-book') {
    if (role !== 'owner') return json(res, 403, { error: { code: 'OWNER_ONLY', message: 'เฉพาะเจ้าของตั้งได้' } });
    const nameOf = async (b) => { const x = (await store.listBooks()).find((y) => y.book === b); return x ? x.name : b; };
    if (req.method === 'GET') return json(res, 200, { book: feedBook(), name: await nameOf(feedBook()) });
    if (req.method === 'PUT') {
      let body;
      try { body = await readBody(req, 4096); } catch (e) { return json(res, 400, { error: { code: 'BAD_BODY', message: e.message } }); }
      const to = String((body && body.book) || '');
      if (!store.validBook(to)) return json(res, 400, { error: { code: 'BAD_BOOK', message: 'รหัสสมุดไม่ถูกต้อง' } });
      const from = feedBook();
      const moved = body && body.move === false ? { ads: 0, sales: 0, products: 0 } : await store.moveFed(from, to);
      await store.settingSet('feed_book', to);
      FEED = to;
      if (affiliatehub.enabled()) affiliatehub.tick(true);    // เติมฝั่งนายหน้าลงบริษัทใหม่ทันที ไม่ต้องรอรอบ
      return json(res, 200, { ok: true, book: to, name: await nameOf(to), from, moved });
    }
    return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'วิธีเรียกไม่ถูกต้อง' } });
  }

  /* ฝั่งนายหน้าจาก AffiliateHub — สถานะการดึงล่าสุด และสั่งดึงย้อนหลังเต็มช่วงตอนนี้ (เฉพาะเจ้าของ) */
  if (url === '/api/affiliatehub' || url === '/api/affiliatehub/run') {
    if (role !== 'owner') return json(res, 403, { error: { code: 'OWNER_ONLY', message: 'หน้านี้สำหรับเจ้าของเท่านั้น' } });
    if (url === '/api/affiliatehub' && req.method === 'GET') return json(res, 200, affiliatehub.status());
    if (url === '/api/affiliatehub/run' && req.method === 'POST') {
      if (!affiliatehub.enabled()) return json(res, 409, { error: { code: 'NOT_CONFIGURED', message: 'ยังไม่ได้ตั้ง AFFILIATEHUB_API_BASE และ AFFILIATEHUB_API_KEY ที่เซิร์ฟเวอร์' } });
      await affiliatehub.tick(true);
      return json(res, 200, affiliatehub.status());
    }
    return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'วิธีเรียกไม่ถูกต้อง' } });
  }

  /* ค่าแอดรายช่องจาก AffiliateHub ของช่วงที่ขอ — เฉพาะเจ้าของ */
  if (url === '/api/ads/channels') {
    if (role !== 'owner') return json(res, 403, { error: { code: 'OWNER_ONLY', message: 'หน้านี้สำหรับเจ้าของเท่านั้น' } });
    if (req.method !== 'GET') return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'ใช้ GET' } });
    const day = (k) => { const v = query.get(k); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
    return json(res, 200, { book, items: await store.channelsList(book, day('from'), day('to')) });
  }

  /* เดือนที่มีข้อมูลของเจ้าของในบริษัทนี้ — หน้าเจ้าของใช้พาไปเดือนที่มีข้อมูล (งวดที่เปิดอยู่อาจยังว่าง) */
  if (url === '/api/sales/months') {
    if (role !== 'owner') return json(res, 403, { error: { code: 'OWNER_ONLY', message: 'หน้านี้สำหรับเจ้าของเท่านั้น' } });
    if (req.method !== 'GET') return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'ใช้ GET' } });
    return json(res, 200, { book, months: await store.ownerMonths(book) });
  }

  if (url === '/api/sales/products') {
    if (role !== 'owner') return json(res, 403, { error: { code: 'OWNER_ONLY', message: 'หน้านี้สำหรับเจ้าของเท่านั้น' } });
    if (req.method !== 'GET') return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'ใช้ GET' } });
    const day = (k) => { const v = query.get(k); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
    return json(res, 200, { book, items: await store.productsList(book, day('from'), day('to')) });
  }

  if (url === '/api/books' && req.method === 'GET') {
    return json(res, 200, { books: await store.listBooks(), active: book });
  }
  const fail = (e) => json(res, e.code === 'NOT_FOUND' ? 404 : e.code === 'CONFIRM_MISMATCH' ? 409 : e.code ? 400 : 500,
    { error: { code: e.code || 'FAILED', message: e.message } });
  if (url === '/api/books' && req.method === 'DELETE') {
    let body;
    try { body = await readBody(req, 64 * 1024); } catch (e) { return fail(e); }
    try { return json(res, 200, Object.assign({ ok: true }, await store.removeBook(book, body || {}))); }
    catch (e) { return fail(e); }
  }
  if (url === '/api/trash' && req.method === 'GET') {
    return json(res, 200, { items: await store.listTrash() });
  }
  if (url === '/api/trash/restore' && req.method === 'POST') {
    try { return json(res, 200, Object.assign({ ok: true }, await store.restoreTrash(Number(query.get('id'))))); }
    catch (e) { return fail(e); }
  }
  if (url === '/api/trash' && req.method === 'DELETE') {
    let body;
    try { body = await readBody(req, 64 * 1024); } catch (e) { return fail(e); }
    try { await store.purgeTrash(Number(query.get('id')), body && body.confirmName); return json(res, 200, { ok: true }); }
    catch (e) { return fail(e); }
  }

  if (url === '/api/state' && req.method === 'GET') {
    const s = await store.read(book);
    return json(res, 200, { book: s.book, version: s.version, data: s.data, updatedAt: s.updatedAt });
  }
  if (url === '/api/state' && req.method === 'PUT') {
    let body;
    try { body = await readBody(req, 16 * 1024 * 1024); }
    catch (e) { return json(res, 413, { error: { code: e.code || 'BAD_BODY', message: e.message } }); }
    if (!body || typeof body !== 'object' || !body.data) {
      return json(res, 400, { error: { code: 'BAD_BODY', message: 'ต้องส่ง { version, data }' } });
    }
    try {
      const r = await store.write(book, body.version || 0, body.data);
      return json(res, 200, { book: book, version: r.version });
    } catch (e) {
      if (e.code === 'VERSION_CONFLICT') {
        const s = await store.read(book);
        return json(res, 409, {
          error: { code: 'VERSION_CONFLICT',
            message: 'มีการบันทึกจากอีกเครื่องแทรกเข้ามา ระบบจึงไม่เขียนทับให้' },
          version: s.version, data: s.data,
        });
      }
      if (e.code === 'TOO_LARGE') return json(res, 413, { error: { code: e.code, message: e.message } });
      console.error(e);
      return json(res, 500, { error: { code: 'STORAGE_ERROR', message: 'บันทึกลงฐานข้อมูลไม่สำเร็จ' } });
    }
  }
  return json(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'วิธีเรียกไม่ถูกต้อง' } });
}

const server = http.createServer(function (req, res) {
  const url = (req.url || '/').split('?')[0];

  if (url === '/health' || url === '/healthz') {
    return store.healthy().then((db) => json(res, 200, {
      ok: true, service: 'financii-webapp',
      storage: store.enabled() ? (db ? 'server' : 'server-unreachable') : 'browser',
    }));
  }
  if (url.startsWith('/api/')) {
    const query = new URLSearchParams((req.url || '').split('?')[1] || '');
    return api(req, res, url, query).catch(function (e) {
      console.error(e);
      json(res, 500, { error: { code: 'INTERNAL', message: 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์' } });
    });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' });
    return res.end();
  }
  const st = STATIC.get(url);
  if (st) {
    res.writeHead(200, { 'content-type': st.type, 'content-length': st.body.length,
      'cache-control': st.maxAge ? 'public, max-age=' + st.maxAge : 'no-cache', 'x-content-type-options': 'nosniff' });
    return res.end(req.method === 'HEAD' ? undefined : st.body);
  }
  if (req.headers['if-none-match'] === etag) { res.writeHead(304); return res.end(); }

  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': html.length,
    etag: etag,
    'cache-control': 'no-cache',
    'content-security-policy': [
      "default-src 'self'",
      "script-src 'unsafe-inline'",
      "style-src 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; '),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  });
  res.end(req.method === 'HEAD' ? undefined : html);
});

store.init()
  .then(async function (on) {
    if (on) {
      try { const t = await store.authGet('team'); TEAM = t ? { hash: t.hash, salt: t.salt } : null; }
      catch (e) { console.error('อ่านรหัสทีมบัญชีไม่ได้: ' + e.message); }
      try { FEED = await store.settingGet('feed_book'); }
      catch (e) { console.error('อ่านบริษัทที่รับข้อมูลไม่ได้: ' + e.message); }
    }
    return on;
  })
  .then(function (on) {
    server.listen(PORT, '0.0.0.0', function () {
      console.log('Financii — พอร์ต ' + PORT + ' · เก็บข้อมูล: '
        + (on ? 'ฐานข้อมูลบนเซิร์ฟเวอร์ · รองรับหลายบริษัท' : 'เบราว์เซอร์ของผู้ใช้')
        + (needsPass() ? ' · ต้องใส่รหัสผ่าน' : '') + (OWNER_PASSCODE ? ' · มีรหัสเจ้าของ' : '')
        + (INGEST_KEY ? ' · รับค่าแอดและยอดขายจากระบบอื่นได้' : ''));
      /* ฝั่งนายหน้า: ดึงจาก AffiliateHub เองเมื่อตั้งกุญแจไว้ (ต้องมีฐานข้อมูล) */
      if (on && affiliatehub.start()) {
        console.log('ดึงฝั่งนายหน้าจาก AffiliateHub ทุก ' + affiliatehub.status().everyMinutes + ' นาที');
      }
      if (process.env.APP_OWNER_PASSCODE && !OWNER_PASSCODE) {
        console.warn('★ APP_OWNER_PASSCODE ซ้ำกับ APP_PASSCODE — ปิดสิทธิ์เจ้าของไว้ ตั้งรหัสเจ้าของให้ต่างจากรหัสร่วม');
      }
      if (on && !needsPass()) {
        console.warn('★ ยังไม่ได้ตั้งรหัสผ่านใด ๆ (APP_OWNER_PASSCODE / APP_PASSCODE) — ใครที่รู้ URL จะอ่านและแก้ข้อมูลบัญชีได้ทั้งหมด');
      } else if (on && !teamPassSet()) {
        console.warn('★ ยังไม่มีรหัสทีมบัญชี — ตอนนี้เข้าได้เฉพาะเจ้าของ ให้เจ้าของเข้าแล้วตั้งรหัสทีมที่หน้าตั้งค่า');
      }
    });
  })
  .catch(function (e) {
    console.error('ต่อฐานข้อมูลไม่สำเร็จ: ' + e.message);
    console.error('ตรวจ DATABASE_URL ของบริการนี้ — จะเปิดเว็บให้ก่อนโดยเก็บข้อมูลในเบราว์เซอร์');
    server.listen(PORT, '0.0.0.0', function () {
      console.log('Financii — พอร์ต ' + PORT + ' · เก็บข้อมูล: เบราว์เซอร์ (ต่อฐานข้อมูลไม่ได้)');
    });
  });
