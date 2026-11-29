/* =====================================================================
   ฝั่งนายหน้าจาก AffiliateHub — เว็บบัญชีดึงเอง ไม่ผ่าน SellerHub
   "บัญชีเป็นจุดศูนย์กลาง sellerhub เป็นที่แสดงข้อมูลฝั่ง seller ฝั่ง affiliateHub เป็นข้อมูลฝั่งนายหน้า"

   ทุก AFFILIATEHUB_MINUTES นาที (5) ด้วยกุญแจ API ของ AffiliateHub (จัดการ → API ค่าแอด) อ่านอย่างเดียว:
     ค่าแอดช่องนายหน้า  GET /api/v1/ads/spend         แถวที่ belongs_to = affiliate รวมรายวัน
     ค่าคอมช่องนายหน้า  GET /api/v1/affiliate/earnings แถวที่ belongs_to = affiliate รวมรายวัน
   เขียนเป็นรายการ AFFILIATEHUB_LABEL ("TikTok นายหน้า") ในส่วนที่เห็นเฉพาะเจ้าของ (ไม่ใช่สมุดบัญชี):
     ค่าแอด → financii_ad_spend · ค่าคอม → financii_shop_sales kind affiliate (ยอดขาย = ที่ช่องขายได้ เงินที่ได้รับ = ค่าคอม)
   ช่องของร้าน (brand) มาทาง SellerHub · ช่องของลูกค้า (client) ไม่เข้าเลย
   ทุกวันที่ AffiliateHub มีข้อมูลได้ยอด รวมวันที่เป็นศูนย์ — ย้ายช่องไปเป็นของลูกค้าแล้วยอดลดตาม ไม่ค้าง
   ล้มเหลวไม่กระทบเว็บ เก็บข้อผิดพลาดไว้ให้หน้าเจ้าของแสดง แล้วลองใหม่รอบถัดไป
   ===================================================================== */
const store = require('./store');

const BASE = String(process.env.AFFILIATEHUB_API_BASE || '').replace(/\/+$/, '');
const KEY = String(process.env.AFFILIATEHUB_API_KEY || '');
const LABEL = String(process.env.AFFILIATEHUB_LABEL || 'TikTok นายหน้า').trim().slice(0, 80);
/* บริษัทที่รับ: ตั้งตายตัวด้วย AFFILIATEHUB_BOOK หรือตามที่เจ้าของเลือกในแอป (บริษัทที่รับข้อมูลจากระบบอื่น) */
let bookOf = async () => store.DEFAULT_BOOK;
const setBookSource = (fn) => { bookOf = fn; };
const BOOK_ENV = String(process.env.AFFILIATEHUB_BOOK || '');
const MINUTES = Math.max(1, Number(process.env.AFFILIATEHUB_MINUTES || 5));
/* ย้อนหลังเท่าที่ AffiliateHub เก็บค่าแอดรายชั่วโมงไว้ · รอบปกติอ่านสัปดาห์ล่าสุด (ค่าคอมขยับอีกหลายวันหลังขาย) */
const WIDE_DAYS = 45;
const RECENT_DAYS = 7;
const WIDE_EVERY_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 30000;

const STATUS = { at: null, ok: null, error: '', from: '', to: '', spend: 0, commission: 0, days: 0, readAt: '', commissionError: '', book: '' };
let lastWide = 0;
let running = false;
let timer = null;

const enabled = () => Boolean(BASE && KEY);

/** วันนี้ตามเวลาไทย และช่วง n วันล่าสุด (รวมวันนี้) */
function windowDays(n, now) {
  const today = new Date((now || Date.now()) + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const from = new Date(Date.parse(today + 'T00:00:00Z') - (n - 1) * 86400000).toISOString().slice(0, 10);
  return { from, to: today };
}

async function get(path, from, to) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(BASE + path + '?from=' + from + '&to=' + to,
      { headers: { authorization: 'Bearer ' + KEY, accept: 'application/json' }, signal: ctl.signal });
    const b = await r.json().catch(() => null);
    if (!r.ok) throw new Error('AffiliateHub ตอบ ' + r.status + (b && b.detail ? ': ' + b.detail : ''));
    return b || {};
  } finally { clearTimeout(t); }
}

/** ค่าแอดช่องนายหน้าต่อวัน { day: บาท } — AffiliateHub รุ่นที่ยังไม่บอก belongs_to ได้ null (แยกไม่ได้ ไม่เขียน) */
function spendByDay(payload) {
  const rows = (payload && payload.rows) || [];
  if (rows.some((r) => !('belongs_to' in r))) return null;
  const out = {};
  rows.forEach(function (r) {
    if (!r.date) return;
    out[r.date] = (out[r.date] || 0) + (r.belongs_to === 'affiliate' ? Number(r.spend) || 0 : 0);
  });
  Object.keys(out).forEach((d) => { out[d] = Math.round(out[d] * 100) / 100; });
  return out;
}

/** ค่าคอมและยอดขายของช่องนายหน้าต่อวัน { day: { gmv, commission } } */
function earningsByDay(payload) {
  const out = {};
  ((payload && payload.rows) || []).forEach(function (r) {
    if (!r.date) return;
    const d = out[r.date] || (out[r.date] = { gmv: 0, commission: 0 });
    if ((r.belongs_to || 'affiliate') !== 'affiliate') return;
    d.gmv += Number(r.gmv) || 0;
    d.commission += Number(r.commission) || 0;
  });
  Object.keys(out).forEach(function (d) {
    out[d].gmv = Math.round(out[d].gmv * 100) / 100;
    out[d].commission = Math.round(out[d].commission * 100) / 100;
  });
  return out;
}

/** ดึงและเขียนหนึ่งรอบ — days = จำนวนวันย้อนหลัง */
async function runOnce(days) {
  if (!enabled() || !store.enabled()) return STATUS;
  if (running) return STATUS;
  running = true;
  const w = windowDays(days);
  try {
    const BOOK = BOOK_ENV || (await bookOf()) || store.DEFAULT_BOOK;
    STATUS.book = BOOK;
    const spendPayload = await get('/api/v1/ads/spend', w.from, w.to);
    const spend = spendByDay(spendPayload);
    if (spend === null) throw new Error('AffiliateHub รุ่นนี้ยังไม่บอกว่าแอดเป็นของใคร (belongs_to) — อัปเดต AffiliateHub ก่อน');
    const items = Object.keys(spend).sort().map((d) => ({ date: d, shop: LABEL, amount: spend[d] }));
    if (items.length) await store.adsUpsert(BOOK, items, 'affiliatehub', false);
    STATUS.spend = Object.keys(spend).reduce((s, d) => s + spend[d], 0);
    STATUS.days = items.length;
    STATUS.readAt = spendPayload.updated_at || '';
    /* ค่าคอมแยกขั้น — ดึงไม่ได้ เสียเฉพาะค่าคอม ค่าแอดยังเข้า */
    try {
      const earn = earningsByDay(await get('/api/v1/affiliate/earnings', w.from, w.to));
      const sales = Object.keys(earn).sort().map((d) => ({ date: d, shop: LABEL, kind: 'affiliate',
        gmv: earn[d].gmv, orders: 0, received: earn[d].commission, cogs: 0 }));
      if (sales.length) await store.salesUpsert(BOOK, sales, 'affiliatehub');
      STATUS.commission = Object.keys(earn).reduce((s, d) => s + earn[d].commission, 0);
      STATUS.commissionError = '';
    } catch (e) {
      STATUS.commissionError = e.message;
    }
    Object.assign(STATUS, { ok: true, error: '', from: w.from, to: w.to });
  } catch (e) {
    Object.assign(STATUS, { ok: false, error: e.message });
    console.warn('AffiliateHub: ' + e.message);
  } finally {
    STATUS.at = new Date().toISOString();
    running = false;
  }
  return STATUS;
}

/** รอบตามเวลา: ครั้งแรกหลังเปิดเซิร์ฟเวอร์และทุกชั่วโมงอ่านย้อนหลัง 45 วัน รอบอื่นอ่าน 7 วัน */
function tick(full) {
  const now = Date.now();
  const wide = full || now - lastWide >= WIDE_EVERY_MS;
  if (wide) lastWide = now;
  return runOnce(wide ? WIDE_DAYS : RECENT_DAYS);
}

function start() {
  if (!enabled() || !store.enabled() || timer) return false;
  tick(true);
  timer = setInterval(() => { tick(false); }, MINUTES * 60 * 1000);
  if (timer.unref) timer.unref();
  return true;
}

function status() {
  return Object.assign({ on: enabled(), label: LABEL, everyMinutes: MINUTES }, STATUS);
}

module.exports = { enabled, start, tick, runOnce, status, spendByDay, earningsByDay, windowDays, setBookSource, LABEL };
