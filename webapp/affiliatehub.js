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
   ค่าแอด: AffiliateHub คิดจากค่าที่อ่านรายชั่วโมง เก็บไว้ 45 วัน — เว็บบัญชีดึงทุก 5 นาทีจึงเก็บสะสมไว้เองได้ครบ
   ค่าคอม: AffiliateHub เก็บรายวันไว้นานกว่า — ดึงย้อนหลัง EARN_DEEP_DAYS วันวันละครั้ง (ดูทั้งปีได้)
   ทุกรอบตรวจ: ค่าแอดทั้งหมดใน AffiliateHub แยกเป็นของร้าน / นายหน้า / ลูกค้า พร้อมชื่อช่อง
   และเทียบยอดนายหน้ารายวันกับที่เก็บไว้ในเว็บบัญชี — หน้าเจ้าของแสดง และเขียนสรุปลง log ทุกชั่วโมง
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
const EARN_DEEP_DAYS = 400;
const DEEP_EVERY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 30000;

const STATUS = { at: null, ok: null, error: '', from: '', to: '', spend: 0, commission: 0, days: 0, readAt: '', commissionError: '', book: '',
  earnFrom: '', oldest: '', breakdown: null, check: null, wide: null };
/* wide = ผลของรอบ 45 วันล่าสุด { from, to, at, breakdown, check, oldest } — หน้าเจ้าของใช้อันนี้ (รอบ 5 นาทีอ่านแค่ 7 วัน) */
let lastWide = 0;
let lastDeep = 0;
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

/* AffiliateHub รับช่วงวันที่ได้ครั้งละไม่เกิน 93 วัน — ช่วงยาวกว่านั้นขอเป็นท่อน ๆ ละ 90 วันแล้วรวมแถว */
const MAX_SPAN = 90;
const addDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
async function getChunked(path, from, to) {
  const rows = [];
  let updated = '';
  for (let a = from; a <= to; a = addDay(a, MAX_SPAN)) {
    const b = addDay(a, MAX_SPAN - 1) < to ? addDay(a, MAX_SPAN - 1) : to;
    const r = await get(path, a, b);
    (r.rows || []).forEach((x) => rows.push(x));
    if (r.updated_at && r.updated_at > updated) updated = r.updated_at;
  }
  return { rows, updated_at: updated };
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

const KINDS = ['brand', 'affiliate', 'client'];
const r2 = (x) => Math.round(x * 100) / 100;
/** ค่าแอดทั้งหมดที่ AffiliateHub อ่านได้ แยกตามว่าเป็นของใคร พร้อมชื่อช่อง — ให้ตรวจได้ว่าแยกถูก
    { brand: { spend, channels: [{ name, spend }] }, affiliate: {...}, client: {...} } ช่องเรียงจากยอดมากไปน้อย */
/** ชื่อช่องของแถวค่าแอด และรู้ไหมว่าเป็นช่องไหน — Product GMV Max เป็นของร้าน · บัญชี TikTok "0" หรือว่าง
    กับช่องว่าง = AffiliateHub ไม่รู้ช่อง (แคมเปญที่ลบไปแล้ว) ใช้ชื่อแคมเปญแทน */
function channelOf(r) {
  if (r.format === 'product') return { name: 'Product GMV Max', known: true };
  const acct = String(r.tiktok_account || '').trim();
  const ch = String(r.channel || '').trim();
  if (acct && acct !== '0') return { name: acct, known: true };
  if (ch) return { name: ch, known: true };
  return { name: String(r.campaign_name || '').trim() || 'ไม่ทราบช่อง', known: false };
}
const sideOf = (r) => (KINDS.indexOf(r.belongs_to) >= 0 ? r.belongs_to : 'affiliate');

/** ค่าแอดรายวันรายช่อง [{ date, side, name, amount, known }] — ทุกวันที่ AffiliateHub ตอบมา (รวมแถวศูนย์ ให้แทนที่วันนั้นได้ครบ) */
function channelRows(payload) {
  const acc = {};
  ((payload && payload.rows) || []).forEach(function (r) {
    if (!r.date) return;
    const c = channelOf(r);
    const k = r.date + '|' + sideOf(r) + '|' + c.name;
    const o = acc[k] || (acc[k] = { date: r.date, side: sideOf(r), name: c.name, amount: 0, known: c.known });
    o.amount += Number(r.spend) || 0;
  });
  return Object.keys(acc).sort().map((k) => Object.assign(acc[k], { amount: r2(acc[k].amount) }));
}

function spendBreakdown(payload) {
  const acc = {};
  KINDS.forEach((k) => { acc[k] = {}; });
  ((payload && payload.rows) || []).forEach(function (r) {
    const k = sideOf(r);
    const name = channelOf(r).name;
    acc[k][name] = (acc[k][name] || 0) + (Number(r.spend) || 0);
  });
  const out = {};
  KINDS.forEach(function (k) {
    const channels = Object.keys(acc[k]).map((n) => ({ name: n, spend: r2(acc[k][n]) }))
      .filter((c) => c.spend > 0).sort((a, b) => b.spend - a.spend);
    out[k] = { spend: r2(channels.reduce((s, c) => s + c.spend, 0)), channels };
  });
  return out;
}

/** เทียบค่าแอดนายหน้ารายวันที่ AffiliateHub บอก กับที่เก็บไว้ในเว็บบัญชี (ช่วงเดียวกัน ไม่นับวันแรกของช่วง
    ซึ่ง AffiliateHub อาจลบค่ารายชั่วโมงไปแล้วบางส่วน) · ได้ { ok, days, ah, stored, diff: [{ date, ah, stored }] } */
function compareStored(spend, stored, from, to) {
  const mine = {};
  stored.forEach((a) => { if (a.shop === LABEL) mine[a.date] = Number(a.amount) || 0; });
  const days = Array.from(new Set(Object.keys(spend).concat(Object.keys(mine))))
    .filter((d) => d > from && d <= to).sort();
  const diff = [];
  let ah = 0, kept = 0;
  days.forEach(function (d) {
    const a = spend[d] || 0, b = mine[d] || 0;
    ah += a; kept += b;
    if (Math.abs(a - b) > 0.005) diff.push({ date: d, ah: r2(a), stored: r2(b) });
  });
  return { ok: diff.length === 0, days: days.length, ah: r2(ah), stored: r2(kept), diff: diff.slice(0, 20) };
}

/** สรุปหนึ่งบรรทัดลง log — ดูใน Railway ได้ว่าค่าแอดแต่ละฝั่งเท่าไร ช่องไหนเป็นของใคร และตรงกับที่เก็บไว้ไหม */
function summaryLine() {
  const b = STATUS.breakdown;
  const money = (x) => Number(x || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const side = (k, label) => label + ' ' + money(b[k].spend)
    + (b[k].channels.length ? ' (' + b[k].channels.slice(0, 25).map((c) => c.name + ' ' + money(c.spend)).join(', ')
      + (b[k].channels.length > 25 ? ' …' : '') + ')' : '');
  const c = STATUS.check;
  return 'AffiliateHub ' + STATUS.from + '–' + STATUS.to + ' → ' + STATUS.book + ' · ค่าแอด: '
    + side('affiliate', 'นายหน้า') + ' · ' + side('brand', 'ของร้าน (ไปทาง SellerHub)') + ' · ' + side('client', 'ของลูกค้า (ไม่นับ)')
    + ' · ค่าแอดเก่าสุดที่ AffiliateHub มี ' + (STATUS.oldest || '—')
    + ' · ค่าคอมนายหน้า ' + money(STATUS.commission) + ' (' + (STATUS.earnFrom || '—') + '–' + STATUS.to + ')'
    + (STATUS.commissionError ? ' · ค่าคอมดึงไม่ได้: ' + STATUS.commissionError : '')
    + ' · ตรวจกับที่เก็บไว้: ' + (c ? (c.ok ? 'ตรงกัน ' + c.days + ' วัน' : 'ต่าง ' + c.diff.length + ' วัน '
      + c.diff.slice(0, 5).map((x) => x.date + ' ' + x.ah + '≠' + x.stored).join(', ')) : '—');
}

/** ค่าแอดนายหน้ารายช่องของแต่ละเดือนในช่วง (จากที่เก็บไว้) หนึ่งบรรทัดต่อเดือน — ดูใน log ของ Railway ได้ */
async function monthLines(book, from, to) {
  const money = (x) => Number(x || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const out = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addDay(m + '-28', 7).slice(0, 7)) {
    const a = m + '-01' < from ? from : m + '-01';
    const end = addDay(addDay(m + '-28', 7).slice(0, 7) + '-01', -1);
    const b = end > to ? to : end;
    const list = (await store.channelsList(book, a, b)).filter((x) => x.side === 'affiliate' && Number(x.amount) > 0);
    const total = list.reduce((s, x) => s + Number(x.amount), 0);
    out.push('AffiliateHub ค่าแอดนายหน้ารายช่อง ' + a + '–' + b + ' → ' + book + ' · รวม ' + money(total) + ' · '
      + (list.length ? list.map((x) => x.name + (x.known ? '' : ' [ไม่รู้ช่อง]') + ' ' + money(x.amount)).join(' · ') : 'ไม่มี'));
  }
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

/** ดึงและเขียนหนึ่งรอบ — days = จำนวนวันย้อนหลังของค่าแอด · earnDays = ของค่าคอม (ไม่ส่ง = เท่าค่าแอด) · say = เขียนสรุปลง log */
async function runOnce(days, earnDays, say) {
  if (!enabled() || !store.enabled()) return STATUS;
  if (running) return STATUS;
  running = true;
  const w = windowDays(days);
  const ew = windowDays(Math.max(days, earnDays || 0));
  try {
    const BOOK = BOOK_ENV || (await bookOf()) || store.DEFAULT_BOOK;
    STATUS.book = BOOK;
    const spendPayload = await get('/api/v1/ads/spend', w.from, w.to);
    const spend = spendByDay(spendPayload);
    if (spend === null) throw new Error('AffiliateHub รุ่นนี้ยังไม่บอกว่าแอดเป็นของใคร (belongs_to) — อัปเดต AffiliateHub ก่อน');
    const items = Object.keys(spend).sort().map((d) => ({ date: d, shop: LABEL, amount: spend[d] }));
    if (items.length) await store.adsUpsert(BOOK, items, 'affiliatehub', false);
    await store.channelsReplace(BOOK, channelRows(spendPayload));
    STATUS.spend = Object.keys(spend).reduce((s, d) => s + spend[d], 0);
    STATUS.days = items.length;
    STATUS.readAt = spendPayload.updated_at || '';
    STATUS.breakdown = spendBreakdown(spendPayload);
    const withSpend = ((spendPayload && spendPayload.rows) || []).filter((r) => Number(r.spend) > 0).map((r) => r.date).sort();
    if (days >= WIDE_DAYS) STATUS.oldest = withSpend[0] || '';
    STATUS.check = compareStored(spend, await store.adsList(BOOK, w.from, w.to), w.from, w.to);
    if (days >= WIDE_DAYS) {
      STATUS.wide = { from: w.from, to: w.to, at: new Date().toISOString(), book: BOOK,
        breakdown: STATUS.breakdown, check: STATUS.check, oldest: STATUS.oldest };
    } else if (STATUS.wide && STATUS.wide.book === BOOK && !STATUS.check.ok) {
      STATUS.wide.check = Object.assign({}, STATUS.wide.check, { ok: false, diff: STATUS.check.diff });
    }
    /* ค่าคอมแยกขั้น — ดึงไม่ได้ เสียเฉพาะค่าคอม ค่าแอดยังเข้า */
    try {
      const earn = earningsByDay(await getChunked('/api/v1/affiliate/earnings', ew.from, w.to));
      const sales = Object.keys(earn).sort().map((d) => ({ date: d, shop: LABEL, kind: 'affiliate',
        gmv: earn[d].gmv, orders: 0, received: earn[d].commission, cogs: 0 }));
      for (let i = 0; i < sales.length; i += 1000) await store.salesUpsert(BOOK, sales.slice(i, i + 1000), 'affiliatehub');
      STATUS.commission = Object.keys(earn).reduce((s, d) => s + earn[d].commission, 0);
      STATUS.earnFrom = ew.from;
      STATUS.commissionError = '';
    } catch (e) {
      STATUS.commissionError = e.message;
    }
    Object.assign(STATUS, { ok: true, error: '', from: w.from, to: w.to });
    if (say || (STATUS.check && !STATUS.check.ok)) console.log(summaryLine());
    if (say) (await monthLines(BOOK, w.from, w.to)).forEach((l) => console.log(l));
  } catch (e) {
    Object.assign(STATUS, { ok: false, error: e.message });
    console.warn('AffiliateHub: ' + e.message);
  } finally {
    STATUS.at = new Date().toISOString();
    running = false;
  }
  return STATUS;
}

/** รอบตามเวลา: ครั้งแรกหลังเปิดเซิร์ฟเวอร์และทุกชั่วโมงอ่านย้อนหลัง 45 วัน (เขียนสรุปลง log) รอบอื่นอ่าน 7 วัน
    ค่าคอมย้อนหลัง 400 วัน: ครั้งแรกและวันละครั้ง */
function tick(full) {
  const now = Date.now();
  const wide = full || now - lastWide >= WIDE_EVERY_MS;
  const deep = full || now - lastDeep >= DEEP_EVERY_MS;
  if (wide) lastWide = now;
  if (deep) lastDeep = now;
  return runOnce(wide ? WIDE_DAYS : RECENT_DAYS, deep ? EARN_DEEP_DAYS : 0, wide);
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

module.exports = { enabled, start, tick, runOnce, status, spendByDay, earningsByDay, spendBreakdown, channelRows, compareStored, windowDays, setBookSource, LABEL };
