/* ===================================================================
   หน้าของเจ้าของ — ยอดขาย กำไร เทียบค่าแอด รายวัน (ตัวเลขคิดใน owner.js)
   เห็นเฉพาะคนที่เข้าด้วยรหัสเจ้าของ (APP_OWNER_PASSCODE) — เซิร์ฟเวอร์ไม่ส่งค่าแอดให้รหัสร่วมเลย หน้าจอแค่ซ่อนเมนูตาม
   ค่าแอดมาจาก: กรอกเองในหน้านี้ หรือ SellerHub ส่งเข้ามาที่ /api/ingest/ad-spend (กุญแจ APP_INGEST_KEY)
   ยอดขายรายร้านจาก SellerHub ส่งเข้ามาที่ /api/ingest/sales (กุญแจเดียวกัน) — มีแล้วหน้านี้ใช้ยอดนั้นเป็นหลัก สลับกลับไปดูยอดตามบัญชีได้
   เปิดแบบไม่มีเซิร์ฟเวอร์ (เก็บในเบราว์เซอร์) ไม่มีรหัสให้แยก — ค่าแอดเก็บในเบราว์เซอร์เครื่องนั้น (ยอดขายจาก SellerHub ต้องมีเซิร์ฟเวอร์)
   =================================================================== */
/* basis: '' = เลือกให้เอง (มียอดจาก SellerHub ในงวด = ใช้ยอดนั้น) · 'sellerhub' · 'books' */
/* tab: '' = เลือกให้เอง · shop = ร้านค้า (SellerHub) · aff = นายหน้า (AffiliateHub) · books = ตามบัญชี
   feed = บริษัทที่รับข้อมูลจาก SellerHub และ AffiliateHub { book, name } */
const OWNER = { key: '', ads: [], sales: [], products: [], ah: undefined, feed: undefined, loading: false, error: '', salesError: '',
  pick: [], tab: '', widget: undefined, months: undefined, view: null, onScreen: false, channels: [] };
/* months = เดือนที่มีข้อมูลในบริษัทนี้ [{ month, ads, gmv, commission, last }]
   view = ช่วงที่ดูในหน้านี้ { kind: 'month', code: 'YYYY-MM' } หรือ { kind: 'year', code: 'YYYY' } — แยกจากงวดบัญชี
   onScreen = กำลังเปิดหน้านี้อยู่ (ออกไปหน้าอื่นแล้วกลับมา = เริ่มที่เดือนปัจจุบันใหม่) */
function ownerVisible() { return SYNC.mode !== 'server' || SYNC.role === 'owner'; }
const adsLocalKey = () => 'financii.ads.' + SYNC.book;
function adsLocalAll() { try { return JSON.parse(lsGet(adsLocalKey()) || '[]'); } catch (e) { return []; } }
const AD_SOURCE = { manual: 'กรอกเอง', ingest: 'ระบบอื่นส่งมา', sellerhub: 'SellerHub', affiliatehub: 'AffiliateHub' };

async function ownerAdsFetch(from, to) {
  if (SYNC.mode !== 'server') return adsLocalAll().filter((a) => a.date >= from && a.date <= to);
  const r = await fetch('/api/ads?book=' + encodeURIComponent(SYNC.book) + '&from=' + from + '&to=' + to, { headers: syncHeaders() });
  const b = await r.json().catch(() => null);
  if (!r.ok) throw new Error((b && b.error && b.error.message) || 'อ่านค่าแอดไม่ได้ (HTTP ' + r.status + ')');
  return b.items || [];
}
/** ยอดขายรายร้านที่ SellerHub ส่งมา — มีเฉพาะเมื่อเปิดผ่านเซิร์ฟเวอร์ */
async function ownerSalesFetch(from, to) {
  if (SYNC.mode !== 'server') return [];
  const r = await fetch('/api/sales?book=' + encodeURIComponent(SYNC.book) + '&from=' + from + '&to=' + to, { headers: syncHeaders() });
  const b = await r.json().catch(() => null);
  if (!r.ok) throw new Error((b && b.error && b.error.message) || 'อ่านยอดขายจาก SellerHub ไม่ได้ (HTTP ' + r.status + ')');
  return b.items || [];
}
/** ยอดขายรายสินค้าที่ SellerHub ส่งมา — มีเฉพาะเมื่อเปิดผ่านเซิร์ฟเวอร์ */
async function ownerProductsFetch(from, to) {
  if (SYNC.mode !== 'server') return [];
  const r = await fetch('/api/sales/products?book=' + encodeURIComponent(SYNC.book) + '&from=' + from + '&to=' + to, { headers: syncHeaders() });
  const b = await r.json().catch(() => null);
  if (!r.ok) throw new Error((b && b.error && b.error.message) || 'อ่านยอดขายรายสินค้าไม่ได้ (HTTP ' + r.status + ')');
  return b.items || [];
}
/** เดือนที่มีข้อมูลของเจ้าของ (ค่าแอด ยอดขายร้าน ค่าคอม) — อ่านไม่ได้ก็แค่ไม่มีตัวช่วยพาไปเดือนที่มีข้อมูล */
async function ownerMonthsFetch() {
  if (SYNC.mode !== 'server') return [];
  const r = await fetch('/api/sales/months?book=' + encodeURIComponent(SYNC.book), { headers: syncHeaders() });
  const b = await r.json().catch(() => null);
  if (!r.ok || !b) return [];
  return (b.months || []).filter((m) => m.ads || m.gmv || m.commission);
}
/* ---------- ช่วงที่ดู: เปิดหน้านี้ทุกครั้งเริ่มที่เดือนปัจจุบัน · เลือกเดือนอื่นหรือทั้งปีที่ปุ่มมุมขวาบน ---------- */
/** วันนี้ของหน้านี้ — ข้อมูลจาก SellerHub / AffiliateHub เป็นของจริง ใช้วันที่จริงตามเวลาไทย (เปิดแบบเก็บในเบราว์เซอร์ใช้วันเดียวกับบัญชี) */
function ownerToday() {
  if (SYNC.mode !== 'server') return TODAY;
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}
function ownerView() {
  if (!OWNER.view) OWNER.view = { kind: 'month', code: ownerToday().slice(0, 7) };
  return OWNER.view;
}
const thYear = (y) => String(Number(y) + 543);
/** { from, to, year, label } ของช่วงที่ดู */
function ownerRange() {
  const v = ownerView();
  if (v.kind === 'year') return { from: v.code + '-01-01', to: v.code + '-12-31', year: true, label: 'ทั้งปี ' + thYear(v.code) };
  return { from: v.code + '-01', to: endOfMonth(v.code + '-01'), year: false, label: thPeriod(v.code) };
}
/** ตัวเลือกของปุ่มมุมขวาบนในหน้านี้: แต่ละปีมี "ทั้งปี" แล้วเดือนล่าสุดก่อน (ไม่เกินเดือนปัจจุบัน)
    ปีที่มี = ปีนี้ ปีก่อน และปีที่มีข้อมูล */
function ownerViewOptions() {
  const v = ownerView();
  const now = ownerToday().slice(0, 7);
  const years = new Set([now.slice(0, 4), String(Number(now.slice(0, 4)) - 1), v.code.slice(0, 4)]);
  (OWNER.months || []).forEach((m) => years.add(m.month.slice(0, 4)));
  const opt = (val, label, on) => '<option value="' + val + '"' + (on ? ' selected' : '') + '>' + esc(label) + '</option>';
  return Array.from(years).filter((y) => y <= now.slice(0, 4)).sort().reverse().map(function (y) {
    let h = opt('y:' + y, 'ทั้งปี ' + thYear(y), v.kind === 'year' && v.code === y);
    for (let m = 12; m >= 1; m--) {
      const code = y + '-' + String(m).padStart(2, '0');
      if (code <= now || (v.kind === 'month' && v.code === code)) h += opt('m:' + code, thPeriod(code), v.kind === 'month' && v.code === code);
    }
    return '<optgroup label="ปี ' + thYear(y) + '">' + h + '</optgroup>';
  }).join('');
}
/** เรียกจาก render() — หน้าเจ้าของใช้ปุ่มมุมขวาบนเลือกช่วงที่ดูแทนงวดบัญชี · คืน '' = หน้าอื่น ใช้งวดบัญชีตามเดิม */
function ownerTopPicker() {
  const lab = document.querySelector('#periodWrap .pw-label');
  const sel = document.getElementById('periodSel');
  if (STATE.screen !== 'ownerdaily' || !ownerVisible()) {
    OWNER.onScreen = false;
    if (lab) lab.textContent = 'งวดบัญชี';
    if (sel) { sel.setAttribute('aria-label', 'เลือกงวดบัญชี'); sel.removeAttribute('data-nosearch'); }
    return '';
  }
  if (!OWNER.onScreen) { OWNER.onScreen = true; OWNER.view = null; }
  if (lab) lab.textContent = 'ดูข้อมูล';
  /* ใช้รายการของเบราว์เซอร์ตรง ๆ ไม่ใช่กล่องค้นหา (ตัวเลือกเกิน 15 รายการ) — กล่องค้นหาชนกับรายการของ Safari บน iPad */
  if (sel) { sel.setAttribute('aria-label', 'เลือกเดือนหรือทั้งปีที่ดู'); sel.setAttribute('data-nosearch', ''); }
  return ownerViewOptions();
}
/** แถบเลือกช่วงบนหน้า (นอกจากปุ่ม "ดูข้อมูล" มุมขวาบน): เดือนก่อน · เดือนที่ดู · เดือนถัดไป · เดือนนี้ · ทั้งปี
    ปุ่มธรรมดา กดได้ทุกเครื่อง · ไม่มีเดือนหรือปีในอนาคต */
function ownerPeriodBar() {
  const v = ownerView();
  const now = ownerToday().slice(0, 7), yNow = now.slice(0, 4);
  const shift = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
  const on = (label) => '<button class="chip on" aria-current="true">' + esc(label) + '</button>';
  let h;
  if (v.kind === 'year') {
    const prev = String(Number(v.code) - 1), next = String(Number(v.code) + 1);
    h = chip('ownview:y:' + prev, '‹ ทั้งปี ' + thYear(prev)) + on('ทั้งปี ' + thYear(v.code))
      + (next <= yNow ? chip('ownview:y:' + next, 'ทั้งปี ' + thYear(next) + ' ›') : '')
      + chip('ownview:m:' + now, 'เดือนนี้');
  } else {
    const prev = shift(v.code, -1), next = shift(v.code, 1);
    h = chip('ownview:m:' + prev, '‹ ' + thPeriod(prev)) + on(thPeriod(v.code))
      + (next <= now ? chip('ownview:m:' + next, thPeriod(next) + ' ›') : '')
      + (v.code !== now ? chip('ownview:m:' + now, 'เดือนนี้') : '')
      + chip('ownview:y:' + v.code.slice(0, 4), 'ทั้งปี ' + thYear(v.code.slice(0, 4)));
  }
  return '<div class="chips owner-period" role="group" aria-label="เลือกช่วงที่ดู" style="margin:0 0 12px">' + h + '</div>';
}

/** เลือกช่วงที่ดู: 'm:YYYY-MM' หรือ 'y:YYYY' */
function ownerSetView(val) {
  const m = /^m:(\d{4}-\d{2})$/.exec(val), y = /^y:(\d{4})$/.exec(val);
  if (!m && !y) return false;
  OWNER.view = m ? { kind: 'month', code: m[1] } : { kind: 'year', code: y[1] };
  OWNER.key = '';
  render();
  return true;
}
EXTRA_CHANGE.push(function (t) {
  if (t.id !== 'periodSel' || STATE.screen !== 'ownerdaily' || !ownerVisible()) return false;
  return ownerSetView(t.value);
});
/** แถวรายวันเป็นรายเดือน (ดูทั้งปี) — บวกยอด แล้วคิดอัตราส่วนใหม่จากยอดรวม ไม่เอาค่าเฉลี่ยของอัตราส่วน */
function ownerByMonth(rows, keys, ratios) {
  const out = {};
  rows.forEach(function (r) {
    const m = r.date.slice(0, 7);
    const o = out[m] || (out[m] = { date: m });
    keys.forEach((k) => { o[k] = (o[k] || 0) + (r[k] || 0); });
  });
  const ratio = (a, b) => (b ? a / b : null);
  return Object.keys(out).sort().map(function (m) {
    const o = out[m];
    Object.keys(ratios).forEach((k) => { o[k] = ratio(o[ratios[k][0]], o[ratios[k][1]]); });
    return o;
  });
}
/** ช่องวันที่ของตาราง: รายวัน "จ. 30/11/2569" · ทั้งปี "พฤศจิกายน 2569" */
const ownerDayCell = (d) => (d.length === 7 ? thPeriod(d) : weekdayTh(d) + ' ' + thDateNum(d));
const ownerLatestNote = () => (ownerRange().year ? 'ทั้งปีแสดงเป็นรายเดือน เดือนล่าสุดอยู่บนสุด' : 'วันล่าสุดอยู่บนสุด');

/** โหลดค่าแอดและยอดขายจาก SellerHub ของช่วงที่ดูอยู่ — เสร็จแล้ววาดหน้าใหม่ (อันหนึ่งพัง อีกอันยังแสดงได้) */
function ownerAdsLoad(key, from, to) {
  OWNER.loading = true;
  OWNER.key = key;
  const ads = ownerAdsFetch(from, to)
    .then(function (items) { OWNER.ads = items; OWNER.error = ''; })
    .catch(function (e) { OWNER.ads = []; OWNER.error = e.message; });
  const sales = Promise.all([ownerSalesFetch(from, to), ownerProductsFetch(from, to)])
    .then(function (r) { OWNER.sales = r[0]; OWNER.products = r[1]; OWNER.salesError = ''; })
    .catch(function (e) { OWNER.sales = []; OWNER.products = []; OWNER.salesError = e.message; });
  const months = ownerMonthsFetch()
    .then(function (m) { OWNER.months = m; })
    .catch(function () { OWNER.months = []; });
  /* ค่าแอดรายช่องจาก AffiliateHub — อ่านไม่ได้ก็แค่ไม่มีตารางรายช่อง */
  const channels = (SYNC.mode === 'server' ? fetch('/api/ads/channels?book=' + encodeURIComponent(SYNC.book) + '&from=' + from + '&to=' + to,
    { headers: syncHeaders() }).then((r) => (r.ok ? r.json() : { items: [] })) : Promise.resolve({ items: [] }))
    .then(function (b) { OWNER.channels = (b && b.items) || []; })
    .catch(function () { OWNER.channels = []; });
  return Promise.all([ads, sales, months, channels])
    .then(function () { OWNER.loading = false; if (STATE.screen === 'ownerdaily') render(); });
}
/** บันทึกค่าแอด — items = [{ date, shop, amount }] · amount null = ลบ */
async function ownerAdsSave(items) {
  if (SYNC.mode !== 'server') {
    const all = adsLocalAll();
    items.forEach(function (x) {
      const i = all.findIndex((a) => a.date === x.date && a.shop === x.shop);
      if (x.amount === null) { if (i >= 0) all.splice(i, 1); return; }
      const row = { date: x.date, shop: x.shop, amount: x.amount, source: 'manual', updatedAt: new Date().toISOString() };
      if (i >= 0) all[i] = row; else all.push(row);
    });
    if (!lsSet(adsLocalKey(), JSON.stringify(all))) throw new Error('เบราว์เซอร์นี้ไม่ให้เก็บข้อมูล');
    return;
  }
  const r = await fetch('/api/ads?book=' + encodeURIComponent(SYNC.book), { method: 'PUT', headers: syncHeaders(), body: JSON.stringify({ items }) });
  const b = await r.json().catch(() => null);
  if (!r.ok) throw new Error((b && b.error && b.error.message) || 'บันทึกค่าแอดไม่สำเร็จ (HTTP ' + r.status + ')');
}

const roasText = (x) => (x === null ? '—' : x.toFixed(2) + ' เท่า');
/** เวลาที่บันทึก (ISO จากเซิร์ฟเวอร์) เป็นวันที่และเวลาไทย เช่น 28/11/2569 14:05 */
function ownerStamp(iso) {
  const t = new Date(iso);
  if (isNaN(t)) return '';
  const th = new Date(t.getTime() + 7 * 3600 * 1000).toISOString();
  return thDateNum(th.slice(0, 10)) + ' ' + th.slice(11, 16);
}
const shareText = (x) => (x === null ? '—' : (x * 100).toFixed(1) + '%');
const weekdayTh = (iso) => ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'][new Date(iso + 'T00:00:00Z').getUTCDay()];

/* ---------- กราฟรายวัน: ยอดขายกับค่าแอด (หน่วยบาทเดียวกัน แกนเดียว) ---------- */
function chartDaily(rows, series) {
  series = series || [{ key: 'sales', name: 'ยอดขาย', color: '--s1' }, { key: 'ad', name: 'ค่าแอด', color: '--s2' }];
  const peak = Math.max(1, ...rows.map((r) => Math.max(...series.map((s) => r[s.key] || 0))));
  const { max } = niceMax(peak, 4);
  const k = (v) => v / S / 1000;
  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const y = CH.top + plotH() - (plotH() * i) / 4;
    const v = k((max * i) / 4);
    grid += '<line class="grid' + (i === 0 ? ' base' : '') + '" x1="' + CH.left + '" y1="' + y + '" x2="' + (CH.w - CH.right) + '" y2="' + y + '"/>'
      + '<text class="ax" x="' + (CH.left - 9) + '" y="' + (y + 4) + '" text-anchor="end">' + (v >= 10 || v === 0 ? v.toFixed(0) : v.toFixed(1)) + '</text>';
  }
  const band = plotW() / rows.length;
  const gap = 2;
  const bw = Math.max(2, Math.min(12, (band * 0.72 - gap) / 2));
  let bars = '';
  rows.forEach(function (r, i) {
    const cx = CH.left + band * i + band / 2;
    series.forEach(function (s, j) {
      const h = Math.max(0, (r[s.key] / max) * plotH());
      if (!h) return;
      const x = cx - (bw * 2 + gap) / 2 + j * (bw + gap);
      bars += '<path class="mk" fill="var(' + s.color + ')" d="' + barTop(x, CH.top + plotH() - h, bw, h, 4) + '"'
        + tip((r.date.length === 7 ? thPeriod(r.date) : thDate(r.date)) + ' — ' + s.name, r[s.key]) + '></path>';
    });
    const mon = r.date.length === 7;
    const d = mon ? TH_M[Number(r.date.slice(5)) - 1] : Number(r.date.slice(8));
    if (mon || rows.length <= 10 || d === 1 || d % 5 === 0) {
      bars += '<text class="ax" x="' + cx + '" y="' + (CH.h - 10) + '" text-anchor="middle">' + d + '</text>';
    }
  });
  return '<div class="chart-wrap"><div class="legend">' + series.map((s) =>
      '<span><i style="background:var(' + s.color + ')"></i>' + esc(s.name) + '</span>').join('')
    + '<span class="grow"></span><span class="unit">พันบาท · ' + (rows.length && rows[0].date.length === 7 ? 'เดือน' : 'วันที่') + '</span></div>'
    + '<svg class="chart" viewBox="0 0 ' + CH.w + ' ' + CH.h + '" role="img" aria-label="' + esc(series.map((s) => s.name).join('และ')) + 'รายวัน">' + grid + bars + '</svg></div>';
}

function scOwnerDaily() {
  if (!ownerVisible()) {
    return card({ title: 'ยอดขาย กำไร ค่าแอด', body: '<div class="empty">หน้านี้สำหรับเจ้าของ — เข้าด้วยรหัสเจ้าของเพื่อดู'
      + (SYNC.ownerLogin ? '<div style="margin-top:12px">' + btn('owner:login', 'เข้าสู่ระบบเจ้าของ', 'primary') + '</div>' : '') + '</div>' });
  }
  const R = ownerRange();
  const from = R.from, to = R.to;
  const key = SYNC.mode + '|' + SYNC.book + '|' + from + '|' + to;
  if (OWNER.key !== key && !OWNER.loading) ownerAdsLoad(key, from, to);
  /* สองฝั่งแยกกัน: ร้านค้า (SellerHub + ค่าแอดที่กรอกเอง) · นายหน้า (AffiliateHub) — เว็บบัญชีเป็นศูนย์กลาง */
  const sd = ownerSides(OWNER.ads, OWNER.sales, SYNC.affiliateLabel);
  const inP = (x) => x.date >= from && x.date <= to;
  const hasShop = sd.shopSales.some(inP);
  const hasAff = sd.affSales.some(inP) || sd.affAds.some(inP);
  /* เปิดแบบเก็บในเบราว์เซอร์ไม่มีระบบอื่นส่งข้อมูลมา — มีแต่ฝั่งตามบัญชี ไม่ต้องมีแท็บและสรุปสองฝั่ง */
  const server = SYNC.mode === 'server';
  const tab = !server ? 'books' : OWNER.tab || (hasShop ? 'shop' : hasAff ? 'aff' : 'books');
  const actions = btn('owner:ad', '+ กรอกค่าแอด', 'primary') + btn('owner:reload', 'ดึงข้อมูลล่าสุด')
    + (SYNC.mode === 'server' && SYNC.passcode ? btn('owner:logout', 'ออกจากระบบ') : '');

  let body = '';
  if (tab === 'shop') {
    const shops = ownerShops(sd.shopAds, sd.shopSales);
    const pick = OWNER.pick.filter((x) => shops.indexOf(x) >= 0);
    const chips = shops.length > 1 ? '<div class="chips">' + chip('ownshop:', 'ทุกร้าน', !pick.length)
      + shops.map((x) => chip('ownshop:' + encodeURIComponent(x), x, pick.indexOf(x) >= 0)).join('') + '</div>' : '';
    body = (hasShop ? ownerSellerHubCard(from, to, pick, chips, actions, sd.shopSales, sd.shopAds)
      + ownerFeeCard(from, to, pick, sd.shopSales) + ownerProductCard(from, to, pick)
      : card({ title: 'ร้านค้า (SellerHub)', sub: R.label, actions,
        body: ownerLoadNote() + '<div class="empty">ยังไม่มียอดขายจาก SellerHub ใน' + esc(R.label) + ' — เลือกช่วงอื่นที่ปุ่ม "ดูข้อมูล" มุมขวาบน (SellerHub ส่งย้อนหลังได้ราว 3 เดือน)</div>' }))
      + ownerAdList(sd.shopAds, pick, 'ค่าแอดร้านค้า');
  } else if (tab === 'aff') {
    body = ownerAffiliateCard(from, to, sd.affSales, sd.affAds, actions) + ownerChannelsCard(from, to, sd.affAds)
      + ownerAhCheckCard() + ownerAdList(sd.affAds, [], 'ค่าแอดนายหน้า');
  } else {
    const shops = ownerShops(OWNER.ads, []);
    const pick = OWNER.pick.filter((x) => shops.indexOf(x) >= 0);
    const chips = shops.length > 1 ? '<div class="chips">' + chip('ownshop:', 'ทุกร้าน', !pick.length)
      + shops.map((x) => chip('ownshop:' + encodeURIComponent(x), x, pick.indexOf(x) >= 0)).join('') + '</div>' : '';
    body = ownerBooksCard(from, to, pick, chips, actions) + ownerAdList(OWNER.ads, pick, 'รายการค่าแอด');
  }
  const links = tab === 'aff' ? ownerAffiliateHubCard() + ownerIngestCard() : ownerIngestCard() + ownerAffiliateHubCard();
  return ownerPeriodBar() + ownerFeedNotice() + ownerMonthsNotice() + (server ? ownerSummaryCard(from, to, sd, tab) : '') + body + links;
}

/** สรุปบนสุด: กำไรของร้านค้า ของนายหน้า และรวมสองฝั่ง — กดเพื่อดูรายละเอียดแต่ละฝั่ง */
function ownerSummaryCard(from, to, sd, tab) {
  const sh = shopSalesCompare(from, to, sd.shopSales, sd.shopAds).totals;
  const af = affiliateCompare(from, to, sd.affSales, sd.affAds).totals;
  const tone = (x) => (x < 0 ? 'bad' : x > 0 ? 'good' : '');
  const tabs = '<div class="chips">' + chip('owntab:shop', 'ร้านค้า (SellerHub)', tab === 'shop') + chip('owntab:aff', 'นายหน้า (AffiliateHub)', tab === 'aff')
    + chip('owntab:books', 'ตามบัญชี', tab === 'books') + '</div>';
  return card({
    title: 'ภาพรวม ' + ownerRange().label, sub: 'กำไรหลังค่าแอดของแต่ละฝั่ง · กดที่ช่องเพื่อดูรายละเอียด',
    filters: tabs, noExport: true,
    body: kpi([
      { label: 'ร้านค้า · กำไรหลังค่าแอด', value: fmt(sh.net), tone: tone(sh.net), act: 'owntab:shop',
        sub: 'ยอดขาย ' + fmt(sh.gmv) + ' · ค่าแอดร้าน ' + fmt(sh.ad) },
      { label: 'นายหน้า · กำไรหลังค่าแอด', value: fmt(af.net), tone: tone(af.net), act: 'owntab:aff',
        sub: 'ค่าคอม ' + fmt(af.commission) + ' · ค่าแอดนายหน้า ' + fmt(af.ad) },
      { label: 'รวมสองฝั่ง', value: fmt(sh.net + af.net), tone: tone(sh.net + af.net),
        sub: 'ค่าแอดรวม ' + fmt(sh.ad + af.ad) },
    ]),
  });
}

/** ฝั่งนายหน้า (AffiliateHub): ค่าคอมเทียบค่าแอดของช่องนายหน้า รายวัน */
function ownerAffiliateCard(from, to, sales, ads, actions) {
  const r = affiliateCompare(from, to, sales, ads);
  const daily = r.rows.filter((x) => x.date <= ownerToday() || x.commission || x.ad);
  const rows = ownerRange().year ? ownerByMonth(daily, ['gmv', 'commission', 'ad', 'net'], { roas: ['gmv', 'ad'], adShare: ['ad', 'commission'] }) : daily;
  const t = r.totals;
  const has = rows.some((x) => x.commission || x.ad || x.gmv);
  const st = OWNER.ah;
  return card({
    title: 'นายหน้า (AffiliateHub)', sub: ownerRange().label + ' · ค่าคอมเทียบค่าแอดของช่องนายหน้า'
      + (st && st.at ? ' · ดึงล่าสุด ' + ownerStamp(st.at) : ''),
    actions: actions + (SYNC.affiliatehub ? btn('ah:run', 'ดึงจาก AffiliateHub ตอนนี้') : ''),
    body: ownerLoadNote() + (has ? kpi([
      { label: 'ค่าคอม', value: fmt(t.commission), sub: 'เฉลี่ย ' + shareText(t.rate) + ' ของยอดขาย' },
      { label: 'ค่าแอดนายหน้า', value: fmt(t.ad), sub: shareText(t.adShare) + ' ของค่าคอม' },
      { label: 'กำไรหลังค่าแอด', value: fmt(t.net), tone: t.net < 0 ? 'bad' : t.net > 0 ? 'good' : '',
        sub: t.lossDays ? 'ขาดทุนหลังค่าแอด ' + t.lossDays + ' วัน' : 'ค่าคอม − ค่าแอด' },
      { label: 'ยอดขายของช่อง', value: fmt(t.gmv), sub: 'สินค้าของร้านอื่นที่ช่องขายได้' },
      { label: 'ROAS', value: roasText(t.roas), sub: 'ยอดขาย ÷ ค่าแอด' },
    ]) + chartDaily(rows, [{ key: 'commission', name: 'ค่าคอม', color: '--s1' }, { key: 'ad', name: 'ค่าแอด', color: '--s2' }]) + tbl({
      cols: [{t: ownerRange().year ? 'เดือน' : 'วันที่'}, {t:'ยอดขายของช่อง',a:'r'}, {t:'ค่าคอม',a:'r'}, {t:'ค่าแอด',a:'r'}, {t:'กำไรหลังค่าแอด',a:'r'},
        {t:'ROAS',a:'r'}, {t:'ค่าแอด/ค่าคอม',a:'r'}],
      rows: rows.slice().reverse().map((x) => [ownerDayCell(x.date), {n:x.gmv}, {n:x.commission}, {n:x.ad}, {n:x.net},
        {c: roasText(x.roas)}, {c: shareText(x.adShare)}]),
      foot: ['รวม', {n:t.gmv}, {n:t.commission}, {n:t.ad}, {n:t.net}, {c: roasText(t.roas)}, {c: shareText(t.adShare)}],
      empty: 'ยังไม่มีวันในช่วงนี้',
    }) : '<div class="empty">ยังไม่มีข้อมูลจาก AffiliateHub ในช่วงนี้'
      + (SYNC.affiliatehub ? ' — AffiliateHub เก็บค่าแอดย้อนหลังได้ราว 45 วัน' : ' — ยังไม่ได้ตั้งกุญแจ AffiliateHub (ดูการ์ดด้านล่าง)') + '</div>'),
    foot: 'มาจาก AffiliateHub: ช่องที่ตั้งเป็นนายหน้าเท่านั้น (ช่องของร้านอยู่ฝั่งร้านค้า · ช่องของลูกค้าไม่นับ) · '
      + 'กำไรหลังค่าแอด = ค่าคอม − ค่าแอด · ค่าคอมเป็นยอดประมาณของ TikTok จนกว่าจะปิดยอด · ' + ownerLatestNote(),
  });
}

/** ค่าแอดแต่ละช่องของช่วงที่ดู (จาก AffiliateHub) — นายหน้าก่อน แล้วของร้าน และของลูกค้า
    ช่องที่ AffiliateHub ไม่รู้ (แคมเปญที่ลบไปแล้ว) บอกไว้ เพราะนับเป็นนายหน้าไว้ก่อน */
function ownerChannelsCard(from, to, affAds) {
  if (SYNC.mode !== 'server' || SYNC.role !== 'owner' || !SYNC.affiliatehub) return '';
  const R = ownerRange();
  const list = (OWNER.channels || []).filter((x) => Number(x.amount) > 0);
  const SIDE = { affiliate: 'นายหน้า', brand: 'ของร้าน', client: 'ของลูกค้า (ไม่นับ)' };
  const sum = {};
  list.forEach((x) => { sum[x.side] = (sum[x.side] || 0) + M(String(x.amount)); });
  const share = (x) => (sum[x.side] ? shareText(M(String(x.amount)) / sum[x.side]) : '—');
  const unknown = list.filter((x) => x.side === 'affiliate' && !x.known);
  const unknownSum = unknown.reduce((s, x) => s + M(String(x.amount)), 0);
  const adTotal = affAds.filter((a) => a.date >= from && a.date <= to).reduce((s, a) => s + M(String(a.amount)), 0);
  const gap = Math.abs(adTotal - (sum.affiliate || 0)) > M('1');
  return card({
    title: 'ค่าแอดแต่ละช่อง', sub: R.label + ' · จาก AffiliateHub · ช่องนายหน้า ' + list.filter((x) => x.side === 'affiliate').length + ' ช่อง',
    body: (unknownSum ? '<div class="note warn">มี ' + fmt(unknownSum) + ' จากแคมเปญที่ AffiliateHub ไม่รู้ว่าเป็นช่องไหน (แคมเปญที่ลบไปแล้ว) '
        + 'ตอนนี้นับเป็นนายหน้าไว้ก่อน — ถ้าเป็นของร้านหรือของลูกค้า ค่าแอดนายหน้าจะลดลงตามนั้น</div>' : '')
      + (gap ? '<div class="note">ค่าแอดนายหน้ารวมของช่วงนี้ ' + fmt(adTotal) + ' · แยกรายช่องได้ ' + fmt(sum.affiliate || 0)
        + ' — รายช่องมีเฉพาะวันที่ AffiliateHub ยังเก็บไว้ (45 วัน) ตอนที่เว็บบัญชีเริ่มเก็บรายช่อง วันที่เก่ากว่านั้นมีแต่ยอดรวม</div>' : '')
      + kpi([
        { label: 'นายหน้า', value: fmt(sum.affiliate || 0), sub: list.filter((x) => x.side === 'affiliate').length + ' ช่อง · เข้าเว็บบัญชี' },
        { label: 'ของร้าน', value: fmt(sum.brand || 0), sub: 'ไปฝั่งร้านค้าทาง SellerHub' },
        { label: 'ของลูกค้า', value: fmt(sum.client || 0), sub: 'ไม่นับ' },
      ]) + tbl({
        cols: [{t:'ช่อง'}, {t:'ฝั่ง'}, {t:'วันที่มีค่าแอด',a:'r'}, {t:'ค่าแอด',a:'r'}, {t:'% ของฝั่ง',a:'r'}],
        rows: list.map((x) => [x.known ? x.name : {html: esc(x.name) + ' <span class="dim">· ไม่รู้ช่อง (แคมเปญที่ลบแล้ว)</span>'},
          SIDE[x.side] || x.side, {c: String(x.days)}, {n: M(String(x.amount))}, {c: share(x)}]),
        empty: OWNER.loading ? 'กำลังโหลด…' : 'ยังไม่มีค่าแอดรายช่องในช่วงนี้',
      }),
    foot: 'ฝั่งของแต่ละช่องตั้งที่ AffiliateHub → API ค่าแอด → ช่องไลฟ์ · Product GMV Max เป็นของร้านเสมอ · '
      + 'ช่องที่ไม่ได้ตั้งนับเป็นนายหน้า · เรียงจากค่าแอดมากไปน้อย',
  });
}

/** ตรวจค่าแอดกับ AffiliateHub (รอบ 45 วันล่าสุด): ค่าแอดทั้งหมดที่ AffiliateHub อ่านได้ แยกเป็นของใคร พร้อมชื่อช่อง
    และเทียบยอดนายหน้ารายวันกับที่เก็บไว้ในเว็บบัญชี — ดูได้ว่ามาครบและแยกถูกช่อง */
function ownerAhCheckCard() {
  if (SYNC.mode !== 'server' || SYNC.role !== 'owner' || !SYNC.affiliatehub) return '';
  ownerAhLoad();
  const st = OWNER.ah;
  const w = st && st.wide;
  const title = 'ตรวจค่าแอดกับ AffiliateHub';
  if (!w || !w.breakdown) {
    return card({ title, actions: btn('ah:run', 'ดึงและตรวจตอนนี้'),
      body: '<div class="empty">' + (st === null ? 'กำลังโหลด…' : st && st.ok === false ? 'ดึงไม่สำเร็จ: ' + esc(st.error)
        : 'ยังไม่มีผลตรวจ — ตรวจเองทุกชั่วโมง หรือกด "ดึงและตรวจตอนนี้"') + '</div>' });
  }
  const b = w.breakdown, c = w.check || { ok: true, days: 0, diff: [] };
  const baht = (x) => M(String(x || 0));
  const names = function (k) {
    const ch = b[k].channels;
    if (!ch.length) return 'ไม่มี';
    return ch.slice(0, 3).map((x) => x.name).join(', ') + (ch.length > 3 ? ' และอีก ' + (ch.length - 3) + ' ช่อง' : '');
  };
  const SIDE = { affiliate: 'นายหน้า → เข้าเว็บบัญชี', brand: 'ของร้าน → ฝั่งร้านค้า (ทาง SellerHub)', client: 'ของลูกค้า → ไม่นับ' };
  const rows = [];
  ['affiliate', 'brand', 'client'].forEach(function (k) {
    b[k].channels.forEach((x) => rows.push([SIDE[k], x.name, {n: baht(x.spend)}]));
  });
  const status = c.ok
    ? '<div class="note">✓ ค่าแอดนายหน้าที่เก็บในเว็บบัญชีตรงกับ AffiliateHub ทุกวัน (' + c.days + ' วัน รวม ' + fmt(baht(c.ah)) + ')</div>'
    : '<div class="note warn">ค่าแอดนายหน้าในเว็บบัญชีไม่ตรงกับ AffiliateHub ' + c.diff.length + ' วัน: '
      + c.diff.slice(0, 6).map((x) => esc(thDateNum(x.date)) + ' AffiliateHub ' + fmt(baht(x.ah)) + ' · เว็บบัญชี ' + fmt(baht(x.stored))).join(' · ')
      + ' — กด "ดึงและตรวจตอนนี้"</div>';
  return card({
    title, sub: thDateNum(w.from) + ' – ' + thDateNum(w.to) + ' (45 วันที่ AffiliateHub มี) · ตรวจล่าสุด ' + ownerStamp(w.at),
    actions: btn('ah:run', 'ดึงและตรวจตอนนี้'),
    body: status + kpi([
      { label: 'นายหน้า', value: fmt(baht(b.affiliate.spend)), sub: 'เข้าเว็บบัญชี · ' + names('affiliate') },
      { label: 'ของร้าน', value: fmt(baht(b.brand.spend)), sub: 'ไปฝั่งร้านค้าทาง SellerHub · ' + names('brand') },
      { label: 'ของลูกค้า', value: fmt(baht(b.client.spend)), sub: 'ไม่นับ · ' + names('client') },
    ]) + tbl({ cols: [{t:'ฝั่ง'}, {t:'ช่อง'}, {t:'ค่าแอด 45 วัน',a:'r'}], rows, empty: 'AffiliateHub ยังไม่มีค่าแอดในช่วงนี้' }),
    foot: 'AffiliateHub เก็บค่าแอดรายชั่วโมงไว้ 45 วัน' + (w.oldest ? ' (มีถึง ' + thDateNum(w.oldest) + ')' : '')
      + ' — เว็บบัญชีดึงทุก 5 นาทีและเก็บสะสมไว้เอง วันที่เลย 45 วันแล้วยังอยู่ในเว็บบัญชี · '
      + 'ช่องไหนอยู่ผิดฝั่ง แก้ที่ AffiliateHub → API ค่าแอด → ช่องไลฟ์ แล้วกด "ดึงและตรวจตอนนี้" · Product GMV Max เป็นของร้านเสมอ',
  });
}

/** รายการค่าแอดของฝั่งที่ดูอยู่ — แก้/ลบได้ ที่มาบอกว่ากรอกเองหรือระบบไหนส่งมา
    ดูทั้งปี: รวมเป็นรายเดือนต่อร้าน (แก้หรือลบได้ตอนเลือกรายเดือน) */
function ownerAdList(ads, pick, title) {
  const R = ownerRange();
  const mine = ads.filter((a) => a.date >= R.from && a.date <= R.to && (!pick.length || pick.indexOf(a.shop) >= 0))
    .slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.shop < b.shop ? -1 : 1));
  if (R.year) {
    const by = {};
    mine.forEach(function (a) {
      const k = a.date.slice(0, 7) + '|' + a.shop;
      const o = by[k] || (by[k] = { month: a.date.slice(0, 7), shop: a.shop, amount: 0, days: 0, src: new Set() });
      o.amount += M(String(a.amount)); o.days++; o.src.add(AD_SOURCE[a.source] || a.source || '—');
    });
    const rows = Object.keys(by).map((k) => by[k]).sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : a.shop < b.shop ? -1 : 1));
    return card({
      title, sub: R.label + ' · รวมรายเดือน · เลือกรายเดือนที่ปุ่ม "ดูข้อมูล" เพื่อแก้หรือลบ',
      body: tbl({
        cols: [{t:'เดือน'}, {t:'ร้าน / บัญชีโฆษณา'}, {t:'วัน',a:'r'}, {t:'ค่าแอด',a:'r'}, {t:'ที่มา'}],
        rows: rows.map((o) => [thPeriod(o.month), o.shop, {c: String(o.days)}, {n: o.amount}, {dim: Array.from(o.src).join(', ')}]),
        empty: OWNER.loading ? 'กำลังโหลด…' : 'ยังไม่มีค่าแอดในช่วงนี้',
      }),
    });
  }
  return card({
    title, sub: R.label + ' · ' + mine.length + ' รายการ',
    body: tbl({
      cols: [{t:'วันที่'}, {t:'ร้าน / บัญชีโฆษณา'}, {t:'ค่าแอด',a:'r'}, {t:'ที่มา'}, {t:''}],
      rows: mine.map((a) => [thDateNum(a.date), a.shop, {n: M(String(a.amount))}, {dim: AD_SOURCE[a.source] || a.source || '—'},
        {html: btn('owner:edit:' + encodeURIComponent(a.date + '|' + a.shop), 'แก้') + ' '
          + btn('owner:del:' + encodeURIComponent(a.date + '|' + a.shop), 'ลบ', 'danger')}]),
      empty: OWNER.loading ? 'กำลังโหลด…' : 'ยังไม่มีค่าแอดในช่วงนี้',
    }),
  });
}

/** ข้อมูลจาก SellerHub และ AffiliateHub ส่งเข้าบริษัทอื่นอยู่ — ให้บริษัทที่เปิดอยู่รับแทนได้ในปุ่มเดียว */
function ownerFeedNotice() {
  if (SYNC.mode !== 'server' || SYNC.role !== 'owner') return '';
  if (OWNER.feed === undefined) {
    OWNER.feed = null;
    ahApi('GET', '/api/feed-book').then(function (b) { OWNER.feed = b; render(); }).catch(function () { OWNER.feed = false; });
  }
  const f = OWNER.feed;
  if (!f || f.book === SYNC.book) return '';
  return card({
    title: 'ข้อมูลจาก SellerHub และ AffiliateHub ส่งเข้าบริษัทอื่นอยู่',
    sub: 'ตอนนี้ส่งเข้า "' + f.name + '" — ไม่ใช่บริษัทที่เปิดอยู่',
    actions: btn('feed:here', 'ให้บริษัทนี้รับข้อมูลแทน', 'primary'), noExport: true,
    body: '<div class="note">กดแล้ว ยอดขาย ค่าแอด และค่าคอมที่รับมาแล้วจะย้ายมาบริษัทนี้ และที่ส่งมาหลังจากนี้จะเข้าบริษัทนี้ (ค่าแอดที่กรอกเองไม่ย้าย)</div>',
  });
}

/** ช่วงที่ดูอยู่ไม่มีข้อมูลของเจ้าของ — บอกว่ามีข้อมูลเดือนไหนบ้าง กดไปดูได้ทันที */
function ownerMonthsNotice() {
  const ms = OWNER.months;
  if (SYNC.mode !== 'server' || OWNER.loading || !ms || !ms.length) return '';
  const R = ownerRange();
  if (ms.some((m) => m.month >= R.from.slice(0, 7) && m.month <= R.to.slice(0, 7))) return '';
  const last = ms[ms.length - 1];
  const baht = (v) => ({ n: v ? M(String(v)) : 0 });
  const list = tbl({
    cols: [{t:'เดือน'}, {t:'ยอดขายร้าน',a:'r'}, {t:'ค่าคอมนายหน้า',a:'r'}, {t:'ค่าแอด',a:'r'}, {t:''}],
    rows: ms.slice().reverse().map((m) => [thPeriod(m.month), baht(m.gmv), baht(m.commission), baht(m.ads),
      {html: btn('ownview:m:' + m.month, 'ดู')}]),
  });
  return card({
    title: R.label + ' ยังไม่มีข้อมูลจาก SellerHub / AffiliateHub',
    sub: 'ข้อมูลล่าสุดถึง ' + thDateNum(last.last) + ' — เลือกช่วงที่มีข้อมูล',
    actions: btn('ownview:m:' + last.month, 'ไปดู ' + thPeriod(last.month), 'primary'), noExport: true,
    body: list,
  });
}

/* ---------- ฝั่งนายหน้าจาก AffiliateHub (เว็บบัญชีดึงเอง ไม่ผ่าน SellerHub) ---------- */
const ahApi = (method, path) => fetch(path, { method, headers: syncHeaders() })
  .then(function (r) { return r.json().catch(() => null).then(function (b) {
    if (!r.ok) throw new Error((b && b.error && b.error.message) || ('HTTP ' + r.status));
    return b;
  }); });
/** สถานะการดึงจาก AffiliateHub — โหลดครั้งเดียว ดึงตอนนี้แล้วได้ค่าใหม่ */
function ownerAhLoad() {
  if (OWNER.ah !== undefined) return;
  OWNER.ah = null;
  ahApi('GET', '/api/affiliatehub').then(function (b) { OWNER.ah = b; render(); })
    .catch(function (e) { OWNER.ah = { ok: false, error: e.message }; render(); });
}
function ownerAffiliateHubCard() {
  if (SYNC.mode !== 'server' || SYNC.role !== 'owner') return '';
  if (!SYNC.affiliatehub) {
    return card({ title: 'เชื่อมกับ AffiliateHub (ฝั่งนายหน้า)', sub: 'ยังไม่ได้ตั้งกุญแจ',
      body: '<div class="kv">' + [['ตั้งที่ Railway → Variables', 'AFFILIATEHUB_API_BASE · AFFILIATEHUB_API_KEY']]
        .map((x) => '<div><span>' + esc(x[0]) + '</span><b class="mono">' + esc(x[1]) + '</b></div>').join('') + '</div>',
      foot: 'ค่าแอดและค่าคอมของช่องนายหน้าเป็นของ AffiliateHub — เว็บบัญชีดึงเองด้วยกุญแจจาก AffiliateHub → จัดการ → API ค่าแอด · '
        + 'ช่องของร้านมาทาง SellerHub · ช่องของลูกค้าไม่เข้า' });
  }
  ownerAhLoad();
  const st = OWNER.ah;
  const state = st === null ? 'กำลังตรวจ…' : !st.at ? 'รอรอบแรก' : st.ok === false ? 'ดึงไม่สำเร็จ: ' + st.error
    : 'ดึงล่าสุด ' + ownerStamp(st.at) + (st.commissionError ? ' · ค่าคอม: ' + st.commissionError : '');
  return card({
    title: 'เชื่อมกับ AffiliateHub (ฝั่งนายหน้า)', sub: st && st.ok === false ? 'มีปัญหา' : 'ดึงเองทุก ' + ((st && st.everyMinutes) || 5) + ' นาที',
    actions: btn('ah:run', 'ดึงตอนนี้'),
    body: '<div class="kv">'
      + [['สถานะ', state], ['รายการ', (st && st.label) || 'TikTok นายหน้า'],
        ['ช่วงล่าสุด', st && st.from ? thDateNum(st.from) + ' – ' + thDateNum(st.to) : '—'],
        ['ค่าแอดนายหน้า (ช่วงล่าสุด)', st && st.at ? fmt(M(String(st.spend || 0))) : '—'],
        ['ค่าคอมนายหน้า (ช่วงล่าสุด)', st && st.at ? fmt(M(String(st.commission || 0))) : '—']]
        .map((x) => '<div><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b></div>').join('') + '</div>',
    foot: 'ค่าแอดและค่าคอมของช่องที่ AffiliateHub ตั้งเป็นนายหน้า · ช่องของร้านมาทาง SellerHub · ช่องของลูกค้าไม่เข้า · '
      + 'ทุก 5 นาทีอ่าน 7 วันล่าสุด ทุกชั่วโมงอ่านค่าแอดย้อนหลัง 45 วัน (เท่าที่ AffiliateHub เก็บ) · ค่าคอมย้อนหลัง 400 วัน วันละครั้ง',
  });
}

/** ค่าธรรมเนียม TikTok แยกหมวด ส่วนลดผู้ขาย ยกเลิก และคืนเงิน ของงวด (ร้านที่เลือก) */
function ownerFeeCard(from, to, pick, sales) {
  const f = shopFeeSummary(from, to, sales, pick);
  const share = (x) => (f.gmv ? shareText(x / f.gmv) : '—');
  return card({
    title: 'ค่าธรรมเนียม ยกเลิก และคืนเงิน', sub: ownerRange().label + ' · ' + (pick.length ? 'เฉพาะ ' + pick.join(', ') : 'ทุกร้าน'),
    body: kpi([
      { label: 'ค่าธรรมเนียม TikTok', value: fmt(f.feeTotal), sub: share(f.feeTotal) + ' ของยอดขาย' },
      { label: 'ส่วนลดผู้ขาย', value: fmt(f.sellerDiscount), sub: share(f.sellerDiscount) + ' ของยอดขาย' },
      { label: 'ยกเลิกหลังจ่ายเงิน', value: fmt(f.cancelledGmv), sub: f.cancelledOrders.toLocaleString('th-TH') + ' ออร์เดอร์ · อยู่ในยอดขาย ไม่ได้เงิน' },
      { label: 'คืนสินค้า / คืนเงิน', value: fmt(f.refund), sub: f.returns.toLocaleString('th-TH') + ' รายการ (ตามวันที่เปิดเรื่องคืน)' },
    ]) + tbl({
      cols: [{t:'ค่าธรรมเนียม'}, {t:'ยอด',a:'r'}, {t:'% ของยอดขาย',a:'r'}],
      rows: f.fees.map((x) => [x.name, {n: x.amount}, {c: share(x.amount)}]),
      foot: f.fees.length ? ['รวมค่าธรรมเนียม', {n: f.feeTotal}, {c: share(f.feeTotal)}] : null,
      empty: 'ยังไม่มีค่าธรรมเนียมในช่วงนี้ — ออร์เดอร์ที่ TikTok ยังไม่ส่งค่าธรรมเนียมจะยังไม่ขึ้น',
    }),
    foot: 'ตัวเลขชุดเดียวกับภาพรวมของ SellerHub ตามวันที่สั่งซื้อ · ยกเลิกหลังจ่ายเงิน TikTok นับในยอดขาย แต่ร้านไม่ได้เงิน · '
      + 'คืนสินค้า/คืนเงิน นับตามวันที่เปิดเรื่องคืน จาก Return & Refund ของ TikTok',
  });
}

/** ยอดขายรายสินค้าของงวด (ร้านที่เลือก) — กำไร = เงินที่ได้รับ − ต้นทุน */
function ownerProductCard(from, to, pick) {
  const p = shopProductSummary(from, to, OWNER.products, pick);
  const t = p.totals;
  const many = t.shops > 1;
  const pct = (x) => (x === null ? '—' : (x * 100).toFixed(1) + '%');
  return card({
    title: 'ยอดขายรายสินค้า', sub: ownerRange().label + ' · ' + p.rows.length + ' สินค้า' + (t.noCost ? ' · ยังไม่มีต้นทุน ' + t.noCost + ' สินค้า' : ''),
    body: tbl({
      cols: [{t:'สินค้า'}, {t:'ชิ้น',a:'r'}, {t:'ยอดขาย',a:'r'}, {t:'ค่าธรรมเนียม',a:'r'}, {t:'เงินที่ได้รับ',a:'r'},
        {t:'ต้นทุน',a:'r'}, {t:'กำไร',a:'r'}, {t:'กำไร/ยอดขาย',a:'r'}],
      rows: p.rows.map((r) => [(many ? r.shop + ' · ' : '') + r.name, {c: r.qty.toLocaleString('th-TH')}, {n: r.sales}, {n: r.fee},
        {n: r.received}, r.cogs === null ? {c: 'ยังไม่ใส่ต้นทุน'} : {n: r.cogs}, r.profit === null ? {c: '—'} : {n: r.profit}, {c: pct(r.margin)}]),
      foot: p.rows.length ? ['รวม', {c: t.qty.toLocaleString('th-TH')}, {n: t.sales}, {n: t.fee}, {n: t.received}, {n: t.cogs}, {n: t.profit},
        {c: pct(t.sales ? t.profit / t.sales : null)}] : null,
      empty: 'ยังไม่มียอดขายรายสินค้าในช่วงนี้',
    }),
    foot: 'ตัวเลขชุดเดียวกับหน้าสินค้าของ SellerHub · ยอดขายรายสินค้าไม่รวมออร์เดอร์ที่ยกเลิกและที่ TikTok ยังไม่ส่งค่าธรรมเนียม จึงต่ำกว่ายอดขายด้านบน · '
      + 'ต้นทุนและกำไรรวมเฉพาะสินค้าที่ใส่ต้นทุนแล้ว',
  });
}

/** ข้อความสถานะการโหลด (ค่าแอด / ยอดขายจาก SellerHub) */
function ownerLoadNote() {
  if (OWNER.loading) return '<div class="note">กำลังโหลดข้อมูล…</div>';
  return (OWNER.error ? '<div class="note warn">' + esc(OWNER.error) + ' ' + btn('owner:reload', 'ลองใหม่') + '</div>' : '')
    + (OWNER.salesError ? '<div class="note warn">' + esc(OWNER.salesError) + ' ' + btn('owner:reload', 'ลองใหม่') + '</div>' : '');
}

/** ยอดขายจาก SellerHub เทียบค่าแอด รายวัน — ร้านที่เลือกใช้กับทั้งยอดขายและค่าแอด */
function ownerSellerHubCard(from, to, pick, filters, actions, sales, ads) {
  const r = shopSalesCompare(from, to, sales, ads, pick);
  const daily = r.rows.filter((x) => x.date <= ownerToday() || x.gmv || x.ad);
  const year = ownerRange().year;
  const rows = year ? ownerByMonth(daily, ['gmv', 'orders', 'received', 'cogs', 'pending', 'ad', 'gross', 'net'],
    { roas: ['gmv', 'ad'], adShare: ['ad', 'gmv'] }) : daily;
  const t = r.totals;
  const sold = daily.filter((x) => x.gmv).length;
  const fresh = sales.filter((x) => !pick.length || pick.indexOf(x.shop) >= 0).map((x) => String(x.updatedAt || '')).sort().pop();
  const pending = t.pending ? '<div class="note">มี ' + t.pending.toLocaleString('th-TH') + ' ออร์เดอร์ที่ TikTok ยังไม่ส่งค่าธรรมเนียมมา'
    + ' — อยู่ในยอดขายแล้ว แต่ยังไม่อยู่ในเงินที่ได้รับและต้นทุนสินค้า</div>' : '';
  /* ทุกร้าน: ค่าแอดของรายการที่ไม่มียอดขายในหน้านี้ (เช่น TikTok นายหน้า — รายได้เป็นค่าคอม ไม่ได้มาจาก SellerHub)
     รวมอยู่ในค่าแอดและกำไร แต่ไม่มียอดขายคู่กัน บอกไว้ให้รู้ว่า ROAS ทุกร้านต่ำลงเพราะอะไร */
  const sellers = new Set(sales.filter((x) => x.date >= from && x.date <= to).map((x) => x.shop));
  const other = {};
  if (!pick.length) {
    ads.forEach(function (a) {
      if (a.date < from || a.date > to || sellers.has(a.shop)) return;
      other[a.shop] = (other[a.shop] || 0) + M(String(a.amount));
    });
  }
  const otherShops = Object.keys(other).filter((k) => other[k]).sort();
  const otherNote = otherShops.length ? '<div class="note">ค่าแอดรวม ' + otherShops.map((k) => esc(k) + ' ' + fmt(other[k])).join(' · ')
    + ' ซึ่งไม่มียอดขายในหน้านี้ — เลือกร้านด้านบนเพื่อดูเฉพาะร้าน</div>' : '';
  return card({
    title: 'ร้านค้า (SellerHub)',
    sub: ownerRange().label + ' · ยอดขายจาก SellerHub · ' + (pick.length ? 'เฉพาะ ' + pick.join(', ') : 'ทุกร้าน')
      + (fresh ? ' · อัปเดต ' + ownerStamp(fresh) : ''),
    actions, filters,
    body: ownerLoadNote() + pending + otherNote + kpi([
      { label: 'ยอดขาย (TikTok)', value: fmt(t.gmv), sub: t.orders.toLocaleString('th-TH') + ' ออร์เดอร์ · ' + sold + ' วันที่มียอดขาย' },
      { label: 'เงินที่ได้รับ', value: fmt(t.received), sub: 'หลังค่าธรรมเนียม · ' + shareText(t.take) + ' ของยอดขาย' },
      { label: 'ต้นทุนสินค้า', value: fmt(t.cogs), sub: 'ตามที่ตั้งไว้ใน SellerHub' },
      { label: 'ค่าแอดร้าน', value: fmt(t.ad), sub: shareText(t.adShare) + ' ของยอดขาย' },
      { label: 'กำไรหลังค่าแอด', value: fmt(t.net), tone: t.net < 0 ? 'bad' : t.net > 0 ? 'good' : '',
        sub: t.lossDays ? 'ขาดทุนหลังค่าแอด ' + t.lossDays + ' วัน' : 'ไม่มีวันที่ขาดทุนหลังค่าแอด' },
      { label: 'ROAS', value: roasText(t.roas), sub: 'ยอดขาย ÷ ค่าแอด' },
    ]) + chartDaily(rows.map((x) => ({ date: x.date, sales: x.gmv, ad: x.ad }))) + tbl({
      cols: [{t: year ? 'เดือน' : 'วันที่'}, {t:'ยอดขาย',a:'r'}, {t:'ออร์เดอร์',a:'r'}, {t:'เงินที่ได้รับ',a:'r'}, {t:'ต้นทุนสินค้า',a:'r'}, {t:'ค่าแอด',a:'r'},
        {t:'กำไรหลังค่าแอด',a:'r'}, {t:'ROAS',a:'r'}, {t:'ค่าแอด/ยอดขาย',a:'r'}],
      rows: rows.slice().reverse().map((x) => [ownerDayCell(x.date), {n:x.gmv}, {c: x.orders.toLocaleString('th-TH')},
        {n:x.received}, {n:x.cogs}, {n:x.ad}, {n:x.net}, {c: roasText(x.roas)}, {c: shareText(x.adShare)}]),
      foot: ['รวม', {n:t.gmv}, {c: t.orders.toLocaleString('th-TH')}, {n:t.received}, {n:t.cogs}, {n:t.ad}, {n:t.net},
        {c: roasText(t.roas)}, {c: shareText(t.adShare)}],
      empty: 'ยังไม่มีวันในช่วงนี้',
    }),
    foot: 'มาจาก SellerHub (ตัวเลขของ TikTok ไม่ได้มาจากบัญชี และไม่ส่งให้ทีมบัญชี) · ค่าแอดร้าน = Product GMV Max และไลฟ์ช่องของร้าน (ผ่าน SellerHub) รวมที่กรอกเอง · '
      + 'ยอดขาย = ยอดตาม TikTok รวมออร์เดอร์ที่ยกเลิกหลังจ่ายเงิน · เงินที่ได้รับ = หลังหักค่าธรรมเนียมแพลตฟอร์ม ออร์เดอร์ที่ยังไม่ปิดยอดเป็นยอดประมาณ · '
      + 'กำไรหลังค่าแอด = เงินที่ได้รับ − ต้นทุนสินค้า − ค่าแอดร้าน · ' + ownerLatestNote(),
  });
}

/** ยอดขายตามบัญชี (รายได้ในสมุด) เทียบค่าแอด รายวัน — ร้านที่เลือกใช้กับค่าแอดอย่างเดียว */
function ownerBooksCard(from, to, pick, filters, actions) {
  const r = adsCompare(from, to, OWNER.ads, pick);
  /* วันในอนาคตของเดือนปัจจุบันไม่แสดง (ยังไม่มีอะไรให้เทียบ) */
  const daily = r.rows.filter((x) => x.date <= ownerToday() || x.sales || x.ad);
  const year = ownerRange().year;
  const rows = year ? ownerByMonth(daily, ['sales', 'cost', 'gross', 'ad', 'net'], { roas: ['sales', 'ad'], adShare: ['ad', 'sales'] }) : daily;
  const t = r.totals;
  const sold = daily.filter((x) => x.sales).length;
  return card({
    title: 'ตามบัญชี', sub: ownerRange().label + ' · ยอดขายตามบัญชี' + (pick.length ? ' · ค่าแอดเฉพาะ ' + pick.join(', ') : ' · ค่าแอดทุกร้าน'),
    actions, filters,
    body: ownerLoadNote() + kpi([
      { label: 'ยอดขาย (ก่อนภาษี)', value: fmt(t.sales), sub: sold + ' วันที่มียอดขาย' },
      { label: 'กำไรขั้นต้น', value: fmt(t.gross), sub: 'ขาย − ต้นทุนสินค้า · ' + shareText(t.margin) },
      { label: 'ค่าแอด', value: fmt(t.ad), sub: shareText(t.adShare) + ' ของยอดขาย' },
      { label: 'กำไรหลังค่าแอด', value: fmt(t.net), tone: t.net < 0 ? 'bad' : t.net > 0 ? 'good' : '',
        sub: t.lossDays ? 'ขาดทุนหลังค่าแอด ' + t.lossDays + ' วัน' : 'ไม่มีวันที่ขาดทุนหลังค่าแอด' },
      { label: 'ROAS', value: roasText(t.roas), sub: 'ยอดขาย ÷ ค่าแอด' },
    ]) + chartDaily(rows) + tbl({
      cols: [{t: year ? 'เดือน' : 'วันที่'}, {t:'ยอดขาย',a:'r'}, {t:'ต้นทุนสินค้า',a:'r'}, {t:'กำไรขั้นต้น',a:'r'}, {t:'ค่าแอด',a:'r'},
        {t:'กำไรหลังค่าแอด',a:'r'}, {t:'ROAS',a:'r'}, {t:'ค่าแอด/ยอดขาย',a:'r'}],
      rows: rows.slice().reverse().map((x) => [ownerDayCell(x.date), {n:x.sales}, {n:x.cost}, {n:x.gross},
        {n:x.ad}, {n:x.net}, {c: roasText(x.roas)}, {c: shareText(x.adShare)}]),
      foot: ['รวม', {n:t.sales}, {n:t.cost}, {n:t.gross}, {n:t.ad}, {n:t.net}, {c: roasText(t.roas)}, {c: shareText(t.adShare)}],
      empty: 'ยังไม่มีวันในช่วงนี้',
    }),
    foot: 'ยอดขาย = รายได้จากการขายและบริการในบัญชี ก่อนภาษีมูลค่าเพิ่ม หักรับคืนและส่วนลด (ตรงกับงบกำไรขาดทุน) · '
      + 'ต้นทุนสินค้า = ต้นทุนเฉลี่ยของของที่ขายตามทะเบียนสินค้า (ใช้ได้ทั้งวิธีบันทึกสินค้าแบบต่อเนื่องและแบบสิ้นงวด) · '
      + 'ค่าแอดไม่ได้มาจากบัญชี — กรอกเองหรือ SellerHub ส่งมา · ' + ownerLatestNote(),
  });
}

/** วิธีให้ SellerHub (หรือระบบอื่น) ส่งค่าแอดเข้ามา */
function ownerIngestCard() {
  if (SYNC.mode !== 'server') {
    return card({ title: 'เชื่อมกับ SellerHub', body: '<div class="note">ตอนนี้เปิดแบบเก็บข้อมูลในเบราว์เซอร์ — ระบบอื่นส่งค่าแอดเข้ามาได้เมื่อเปิดผ่านเซิร์ฟเวอร์ที่ต่อฐานข้อมูล</div>' });
  }
  const url = location.origin + '/api/ingest/ad-spend';
  const salesUrl = location.origin + '/api/ingest/sales';
  const productsUrl = location.origin + '/api/ingest/products';
  const sample = JSON.stringify({ book: SYNC.book, source: 'sellerhub',
    items: [{ date: TODAY, shop: 'TikTok ร้าน A', amount: 1500.5 }] }, null, 2);
  const salesSample = JSON.stringify({ book: SYNC.book, source: 'sellerhub',
    items: [{ date: TODAY, shop: 'TikTok ร้าน A', gmv: 12500, orders: 42, received: 10120.75, cogs: 4300, pending: 3,
      fees: [{ key: 'commission', name: 'ค่าคอมมิชชั่น', amount: 1250 }], fee_total: 1250, seller_discount: 300,
      cancelled_orders: 1, cancelled_gmv: 290, returns: 1, refund: 290 }] }, null, 2);
  return card({
    title: 'เชื่อมกับ SellerHub', sub: SYNC.ingest ? 'เปิดรับข้อมูลแล้ว' : 'ยังไม่ได้ตั้งกุญแจ APP_INGEST_KEY ที่เซิร์ฟเวอร์',
    body: '<div class="kv">'
      + [['ค่าแอด ส่งไปที่ (POST)', url], ['ยอดขาย ส่งไปที่ (POST)', salesUrl], ['ยอดขายรายสินค้า (POST)', productsUrl],
        ['สมุดบัญชี (book)', SYNC.book],
        ['กุญแจ', 'ส่วนหัว Authorization: Bearer <APP_INGEST_KEY>']]
        .map((x) => '<div><span>' + esc(x[0]) + '</span><b class="mono">' + esc(x[1]) + '</b></div>').join('') + '</div>'
      + '<div class="sub-h">ตัวอย่างค่าแอดที่ส่ง</div><pre class="code-sample">' + esc(sample) + '</pre>'
      + '<div class="sub-h">ตัวอย่างยอดขายที่ส่ง</div><pre class="code-sample">' + esc(salesSample) + '</pre>',
    foot: 'วันที่ตามเวลาไทย (YYYY-MM-DD) · ส่งวันเดิมของร้านเดิมซ้ำ = แทนยอดเดิม · แถวผิดแถวเดียวไม่รับทั้งชุด · ครั้งละไม่เกิน 2,000 แถว · '
      + 'ยอดขาย: gmv ยอดขายตาม TikTok · orders จำนวนออร์เดอร์ · received เงินที่ได้รับหลังค่าธรรมเนียม · cogs ต้นทุนสินค้า · pending ออร์เดอร์ที่รอค่าธรรมเนียม · '
      + 'fees ค่าธรรมเนียมแยกหมวด · cancelled_* ยกเลิกหลังจ่ายเงิน · returns/refund คืนสินค้าและเงินคืน · '
      + 'รายสินค้า: { shop, from, to, items: [{ date, sku, name, qty, sales, received, fee, cogs }] } แทนที่ทั้งช่วงของร้านนั้น · '
      + 'ทั้งหมดเห็นเฉพาะเจ้าของ ไม่อยู่ในสมุดบัญชี'
      + (SYNC.ingest ? '' : ' · ตั้งกุญแจที่ Railway → Variables → APP_INGEST_KEY แล้วเอากุญแจเดียวกันไปใส่ใน SellerHub'),
  });
}

/** การ์ดการเข้าใช้งานในหน้าตั้งค่า — สิทธิ์ที่ใช้อยู่ · รหัสทีมบัญชี · เข้าสู่ระบบเจ้าของ · ออกจากระบบ */
function accessCard() {
  if (SYNC.mode !== 'server') return '';
  const owner = SYNC.role === 'owner';
  const team = SYNC.teamPassFrom === 'env' ? 'ตั้งไว้ที่ Railway (APP_PASSCODE)' : SYNC.teamPassFrom === 'app' ? 'ตั้งแล้ว (เจ้าของเปลี่ยนได้ที่นี่)'
    : SYNC.ownerLogin ? 'ยังไม่ได้ตั้ง — ตอนนี้เข้าได้เฉพาะเจ้าของ' : 'ยังไม่ได้ตั้ง — ใครรู้ลิงก์ก็เข้าได้';
  return card({
    title: 'การเข้าใช้งาน', sub: owner ? 'เข้าด้วยรหัสเจ้าของ' : 'เข้าด้วยรหัสทีมบัญชี',
    actions: (owner && SYNC.teamPassFrom !== 'env' ? btn('owner:teampass', SYNC.teamPassFrom ? 'เปลี่ยนรหัสทีมบัญชี' : 'ตั้งรหัสทีมบัญชี', SYNC.teamPassFrom ? '' : 'primary') : '')
      + (!owner && SYNC.ownerLogin ? btn('owner:login', 'เข้าสู่ระบบเจ้าของ') : '')
      + (SYNC.passcode ? btn('owner:logout', 'ออกจากระบบ') : ''),
    body: '<div class="kv"><div><span>สิทธิ์ของคุณ</span><b>' + (owner ? 'เจ้าของ — ทุกหน้า และหน้ายอดขาย กำไร ค่าแอด' : 'ทีมบัญชี — ทำบัญชีได้ทุกหน้า (ไม่เห็นค่าแอด)') + '</b></div>'
      + '<div><span>รหัสทีมบัญชี</span><b>' + esc(team) + '</b></div></div>',
    foot: 'เปิดเว็บต้องใส่รหัสทุกครั้งที่เปิดเบราว์เซอร์ใหม่ (เว้นแต่ติ๊ก "จำไว้ในเครื่องนี้") · เปลี่ยนรหัสทีมแล้ว ทุกเครื่องที่ใช้รหัสเดิมต้องเข้าใหม่',
  });
}
function modalTeamPass() {
  modal({
    title: SYNC.teamPassFrom ? 'เปลี่ยนรหัสทีมบัญชี' : 'ตั้งรหัสทีมบัญชี',
    sub: 'รหัสที่น้องบัญชีใช้เข้าเว็บ — เห็นทุกหน้ายกเว้นหน้ายอดขาย กำไร ค่าแอด · อย่างน้อย 6 ตัวอักษร ไม่ซ้ำกับรหัสเจ้าของ',
    body: '<div class="flds">' + field({ name: 'teamPass', label: 'รหัสทีมบัญชีใหม่', type: 'password' })
      + field({ name: 'teamPass2', label: 'พิมพ์ซ้ำอีกครั้ง', type: 'password' }) + '</div>',
    submitLabel: 'บันทึกรหัส',
    onSubmit: function () {
      const a = val('teamPass'), b = val('teamPass2');
      if (a.length < 6) return toast('รหัสทีมบัญชีต้องยาวอย่างน้อย 6 ตัวอักษร', 'err');
      if (a !== b) return toast('พิมพ์รหัสสองช่องไม่ตรงกัน', 'err');
      fetch('/api/team-pass', { method: 'POST', headers: syncHeaders(), body: JSON.stringify({ passcode: a }) })
        .then(function (r) { return r.json().catch(() => null).then((b2) => ({ r, b: b2 })); })
        .then(function (x) {
          if (!x.r.ok) return toast((x.b && x.b.error && x.b.error.message) || 'ตั้งรหัสไม่สำเร็จ', 'err');
          return syncMe().then(function () {
            closeModal();
            toast('ตั้งรหัสทีมบัญชีแล้ว', 'ok', 'บอกรหัสนี้ให้น้องบัญชี — เครื่องที่ใช้รหัสเดิมต้องเข้าใหม่');
            render();
          });
        })
        .catch(function (e) { toast(e.message, 'err'); });
    },
  });
}
/* ---------- วิดเจ็ต iPhone (แอป Scriptable) ----------
   เจ้าของสร้างกุญแจอ่านอย่างเดียวของบริษัทที่เปิดอยู่ เว็บประกอบสคริปต์ (ต้นแบบ /widget/financii-widget.js)
   ใส่ที่อยู่เว็บ รหัสสมุด และกุญแจ ให้คัดลอกไปวางในแอป Scriptable — กุญแจเห็นครั้งเดียว สร้างใหม่/ปิด = สคริปต์เดิมใช้ไม่ได้ทันที */
const widgetApi = (method) => fetch('/api/widget-key?book=' + encodeURIComponent(SYNC.book), { method, headers: syncHeaders() })
  .then(function (r) { return r.json().catch(() => null).then(function (b) {
    if (!r.ok) throw new Error((b && b.error && b.error.message) || ('HTTP ' + r.status));
    return b;
  }); });
function widgetCard() {
  if (SYNC.mode !== 'server' || SYNC.role !== 'owner') return '';
  if (OWNER.widget === undefined) {
    OWNER.widget = null;
    widgetApi('GET').then(function (b) { OWNER.widget = b; render(); }).catch(function () { OWNER.widget = { set: false, error: true }; render(); });
  }
  const st = OWNER.widget;
  const on = Boolean(st && st.set);
  return card({
    title: 'วิดเจ็ต iPhone', sub: 'ดูยอดขาย กำไรหลังค่าแอด เงินสด ลูกหนี้ บนหน้าจอโฮม ไม่ต้องเปิดเว็บ',
    actions: on ? btn('widget:new', 'สร้างสคริปต์ใหม่') + btn('widget:off', 'ปิดวิดเจ็ต', 'danger') : btn('widget:new', 'สร้างวิดเจ็ต', 'primary'),
    body: '<div class="kv"><div><span>สถานะ</span><b>' + (st === null ? 'กำลังตรวจ…' : on ? 'เปิดใช้อยู่ · สร้างเมื่อ ' + esc(thDate(String(st.updatedAt).slice(0, 10)))
        : 'ยังไม่ได้สร้าง') + '</b></div>'
      + '<div><span>บริษัท</span><b>' + esc(DB.company.name) + '</b></div></div>',
    foot: 'ใช้แอป Scriptable (ฟรีใน App Store) · ตัวเลขอ่านอย่างเดียว แก้ข้อมูลไม่ได้ · แตะวิดเจ็ตแล้วเปิดเว็บนี้ · '
      + 'สร้างใหม่หรือปิดแล้ว สคริปต์เดิมหยุดทำงานทันที',
  });
}
async function widgetCreate() {
  const [tpl, k] = await Promise.all([
    fetch('/widget/financii-widget.js', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('โหลดต้นแบบสคริปต์ไม่ได้'); return r.text(); }),
    widgetApi('POST'),
  ]);
  const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const script = tpl.replace('__SITE__', q(location.origin)).replace('__BOOK__', q(k.book)).replace('__KEY__', q(k.key));
  OWNER.widget = { set: true, updatedAt: new Date().toISOString() };
  render();
  modal({
    title: 'ตั้งวิดเจ็ตบน iPhone', sub: 'สคริปต์นี้มีกุญแจของ ' + DB.company.name + ' — เห็นครั้งเดียว ปิดหน้าต่างแล้วต้องสร้างใหม่',
    body: '<ol class="steps">'
      + '<li>ติดตั้งแอป <b>Scriptable</b> จาก App Store (ฟรี)</li>'
      + '<li>กด <b>คัดลอกสคริปต์</b> ด้านล่าง</li>'
      + '<li>เปิด Scriptable กด <b>+</b> มุมขวาบน วางสคริปต์ แตะชื่อด้านบนตั้งว่า <b>Financii</b> แล้วกด Done</li>'
      + '<li>กด ▶ ลองรันหนึ่งครั้ง (ครั้งแรกแอปขออนุญาตต่อเน็ต กดอนุญาต)</li>'
      + '<li>หน้าจอโฮม กดค้างที่ว่าง → <b>แก้ไข</b> → <b>เพิ่มวิดเจ็ต</b> → ค้นหา <b>Scriptable</b> → เลือกขนาด (เล็ก กลาง ใหญ่) → เพิ่ม</li>'
      + '<li>กดค้างที่วิดเจ็ต → <b>แก้ไขวิดเจ็ต</b> → Script เลือก <b>Financii</b></li>'
      + '</ol>'
      + '<div class="flds"><div class="fld-w wide"><label for="f_widgetScript">สคริปต์ (กดค้างเพื่อเลือกทั้งหมดได้)</label>'
      + '<textarea id="f_widgetScript" name="widgetScript" rows="6" readonly class="mono">' + esc(script) + '</textarea></div></div>',
    submitLabel: 'คัดลอกสคริปต์',
    onSubmit: function () {
      const el = document.getElementById('f_widgetScript');
      const done = function () { toast('คัดลอกสคริปต์แล้ว', 'ok', 'เปิด Scriptable กด + แล้ววาง'); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(script).then(done).catch(function () { el.select(); document.execCommand('copy'); done(); });
      } else { el.select(); document.execCommand('copy'); done(); }
    },
  });
}

/** กดปุ่มผู้ใช้บนแถบบน */
function modalUserAccount() {
  const owner = SYNC.role === 'owner';
  modal({
    title: 'บัญชีผู้ใช้', sub: 'เข้าใช้งานด้วยสิทธิ์' + (owner ? 'เจ้าของ' : 'ทีมบัญชี'),
    body: '<div class="note">' + (owner ? 'เห็นทุกหน้า รวมหน้ายอดขาย กำไร ค่าแอด และตั้งรหัสทีมบัญชีได้ที่หน้าข้อมูลกิจการ'
      : 'ทำบัญชีได้ทุกหน้า — หน้ายอดขาย กำไร ค่าแอด สำหรับเจ้าของเท่านั้น') + '</div>'
      + '<div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px">'
      + (!owner && SYNC.ownerLogin ? btn('owner:login', 'เข้าสู่ระบบเจ้าของ') : '')
      + btn('owner:logout', 'ออกจากระบบ', 'danger') + '</div>',
    submitLabel: 'ปิด',
    onSubmit: closeModal,
  });
}

function modalOwnerAd(cur) {
  const shops = adShops(OWNER.ads);
  const last = cur ? cur.shop : (OWNER.lastShop || shops[0] || '');
  modal({
    title: cur ? 'แก้ค่าแอด' : 'กรอกค่าแอด', sub: 'ยอดใช้จ่ายโฆษณาของวันนั้น (ดูจาก Ads Manager) — กรอกวันเดิมของร้านเดิมซ้ำ = แทนยอดเดิม',
    body: '<div class="flds">'
      + field({ name: 'adDate', label: 'วันที่', type: 'date', value: cur ? cur.date : (function () { const R = ownerRange(), t = ownerToday(); return t >= R.from && t <= R.to ? t : R.to < t ? R.to : R.from; })() })
      + '<div class="fld-w"><label for="f_adShop">ร้าน / บัญชีโฆษณา</label><input id="f_adShop" name="adShop" list="adShops" value="' + esc(last)
      + '" placeholder="เช่น TikTok ร้าน A"' + (cur ? ' readonly' : '') + '><datalist id="adShops">'
      + shops.map((s) => '<option value="' + esc(s) + '">').join('') + '</datalist></div>'
      + field({ name: 'adAmount', label: 'ค่าแอด (บาท)', value: cur ? String(cur.amount) : '', placeholder: '0.00' })
      + '</div>',
    submitLabel: 'บันทึกค่าแอด',
    onSubmit: function () {
      const date = val('adDate'), shop = val('adShop').trim().slice(0, 80) || 'ไม่ระบุร้าน';
      const raw = val('adAmount').replace(/,/g, '').trim();
      const n = Number(raw);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return toast('ต้องระบุวันที่', 'err');
      if (raw === '' || !isFinite(n) || n < 0) return toast('ค่าแอดต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป', 'err');
      const amount = (Math.round(n * 100) / 100).toFixed(2);
      ownerAdsSave([{ date, shop, amount }]).then(function () {
        OWNER.lastShop = shop;
        OWNER.key = '';
        closeModal();
        toast('บันทึกค่าแอด ' + thDate(date) + ' แล้ว', 'ok', shop + ' · ' + fmt(M(amount)) + ' บาท');
        render();
      }).catch(function (e) { toast(e.message, 'err'); });
    },
  });
}
function modalOwnerLogin() {
  modal({
    title: 'เข้าสู่ระบบเจ้าของ', sub: 'ใส่รหัสเจ้าของ (ตั้งไว้ที่ Railway → Variables → APP_OWNER_PASSCODE)',
    body: '<div class="flds">' + field({ name: 'ownerPass', label: 'รหัสเจ้าของ', type: 'password', wide: true }) + '</div>',
    submitLabel: 'เข้าสู่ระบบ',
    onSubmit: function () {
      const code = val('ownerPass');
      if (!code) return toast('ใส่รหัสเจ้าของก่อน', 'err');
      const before = SYNC.passcode;
      SYNC.passcode = code;
      syncMe().then(function (role) {
        if (role !== 'owner') {
          SYNC.passcode = before;
          return syncMe().then(function () { toast('รหัสเจ้าของไม่ถูกต้อง', 'err'); });
        }
        passSave(code, false);
        closeModal();
        STATE.screen = 'ownerdaily'; STATE.sel = null; OWNER.key = '';
        toast('เข้าสู่ระบบเจ้าของแล้ว', 'ok');
        render();
      });
    },
  });
}

EXTRA_DISPATCH.push(function (head, rest, arg) {
  if (head === 'ah') {
    if (SYNC.role !== 'owner') return true;
    OWNER.ah = null; render();
    ahApi('POST', '/api/affiliatehub/run')
      .then(function (b) { OWNER.ah = b; OWNER.key = ''; render();
        toast(b.ok === false ? 'ดึงจาก AffiliateHub ไม่สำเร็จ' : 'ดึงจาก AffiliateHub แล้ว', b.ok === false ? 'err' : 'ok', b.error || ''); })
      .catch(function (e) { OWNER.ah = { ok: false, error: e.message, at: new Date().toISOString() }; render(); toast(e.message, 'err'); });
    return true;
  }
  if (head === 'ownview') return ownerSetView(arg) || true;
  if (head === 'owntab') {
    OWNER.tab = arg === 'aff' || arg === 'books' ? arg : 'shop';
    OWNER.pick = [];
    render();
    return true;
  }
  if (head === 'feed') {
    if (SYNC.role !== 'owner') return true;
    const name = (OWNER.feed && OWNER.feed.name) || '';
    if (!confirm('ให้ "' + DB.company.name + '" รับข้อมูลจาก SellerHub และ AffiliateHub แทน "' + name + '"?\n\n'
      + 'ยอดขาย ค่าแอด และค่าคอมที่รับมาแล้วจะย้ายมาบริษัทนี้ (ค่าแอดที่กรอกเองไม่ย้าย)')) return true;
    fetch('/api/feed-book', { method: 'PUT', headers: syncHeaders(), body: JSON.stringify({ book: SYNC.book, move: true }) })
      .then(function (r) { return r.json().catch(() => null).then(function (b) {
        if (!r.ok) throw new Error((b && b.error && b.error.message) || ('HTTP ' + r.status));
        return b;
      }); })
      .then(function (b) {
        OWNER.feed = { book: b.book, name: b.name }; OWNER.key = ''; OWNER.ah = undefined;
        toast('บริษัทนี้รับข้อมูลแล้ว', 'ok', 'ย้ายมาแล้ว ยอดขาย ' + b.moved.sales + ' วัน · ค่าแอด ' + b.moved.ads + ' รายการ · รายสินค้า ' + b.moved.products + ' แถว');
        render();
      })
      .catch(function (e) { toast('ตั้งบริษัทที่รับข้อมูลไม่สำเร็จ', 'err', e.message); });
    return true;
  }
  if (head === 'ownshop') {
    const s = decodeURIComponent(arg || '');
    if (!s) OWNER.pick = [];
    else OWNER.pick = OWNER.pick.indexOf(s) >= 0 ? OWNER.pick.filter((x) => x !== s) : OWNER.pick.concat([s]);
    render();
    return true;
  }
  if (head === 'widget') {
    if (SYNC.role !== 'owner') return true;
    if (rest[0] === 'new') {
      if (OWNER.widget && OWNER.widget.set && !confirm('สร้างสคริปต์ใหม่แล้ว วิดเจ็ตที่ตั้งไว้เดิมจะหยุดทำงาน ต้องวางสคริปต์ใหม่แทน — ทำต่อไหม?')) return true;
      widgetCreate().catch(function (e) { toast('สร้างวิดเจ็ตไม่สำเร็จ', 'err', e.message); });
    }
    if (rest[0] === 'off') {
      if (!confirm('ปิดวิดเจ็ต? วิดเจ็ตบน iPhone ที่ตั้งไว้จะขึ้นว่ากุญแจใช้ไม่ได้')) return true;
      widgetApi('DELETE').then(function () { OWNER.widget = { set: false }; render(); toast('ปิดวิดเจ็ตแล้ว', 'ok'); })
        .catch(function (e) { toast('ปิดวิดเจ็ตไม่สำเร็จ', 'err', e.message); });
    }
    return true;
  }
  if (head !== 'owner') return false;
  const what = rest[0];
  if (what === 'login') { modalOwnerLogin(); return true; }
  if (what === 'logout') { syncLogout(); return true; }
  if (what === 'account') { modalUserAccount(); return true; }
  if (what === 'teampass') { if (SYNC.role === 'owner') modalTeamPass(); return true; }
  if (!ownerVisible()) return true;
  if (what === 'ad') { modalOwnerAd(null); return true; }
  if (what === 'reload') { OWNER.key = ''; OWNER.ah = undefined; render(); return true; }
  const k = decodeURIComponent(rest.slice(1).join(':'));
  const cur = OWNER.ads.find((a) => a.date + '|' + a.shop === k);
  if (!cur) return true;
  if (what === 'edit') { modalOwnerAd(cur); return true; }
  if (what === 'del') {
    if (!confirm('ลบค่าแอด ' + cur.shop + ' วันที่ ' + thDate(cur.date) + ' (' + fmt(M(String(cur.amount))) + ' บาท)?')) return true;
    ownerAdsSave([{ date: cur.date, shop: cur.shop, amount: null }])
      .then(function () { OWNER.key = ''; toast('ลบค่าแอดแล้ว', 'ok'); render(); })
      .catch(function (e) { toast(e.message, 'err'); });
    return true;
  }
  return true;
});

SCREENS.ownerdaily = scOwnerDaily;
PAGE_INFO.ownerdaily = { d: 'ยอดขาย ต้นทุนสินค้า กำไร เทียบค่าแอดรายวัน รายร้าน (ยอดจาก SellerHub หรือตามบัญชี) — เฉพาะเจ้าของ',
  je: NOJE('ไม่ลงบัญชี — ค่าแอดในหน้านี้ใช้เทียบอย่างเดียว ค่าโฆษณาที่จ่ายจริงยังบันทึกเป็นค่าใช้จ่ายตามใบเสร็จ') };
SCREEN_WORDS.ownerdaily = 'ค่าแอด ค่าโฆษณา ยอดขาย กำไร ROAS รายวัน tiktok facebook shopee sellerhub affiliatehub ads gmv ออร์เดอร์ เงินที่ได้รับ';
