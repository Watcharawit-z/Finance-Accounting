/* ===================================================================
   ยอดขาย กำไร เทียบค่าแอด รายวัน — หน้าของเจ้าของ
   ยอดขาย       รายได้จากการขายและบริการในบัญชี (หมวดเดียวกับงบกำไรขาดทุน) ตามวันที่ลงบัญชี
                ใบกำกับ ขายเงินสด ใบเพิ่มหนี้ ใบลดหนี้ ส่วนลด รวมครบ · ใบที่ยกเลิกหักกลับในวันเดียวกัน
                ไม่นับยอดยกมา ยอดนำเข้าจากระบบเดิม และใบปิดบัญชีสิ้นปี
   ต้นทุนสินค้า  ต้นทุนของที่ขายตามทะเบียนสินค้า (ต้นทุนเฉลี่ย ณ วันขาย) หักของที่ลูกค้าคืน
                ได้ค่าเดียวกันทั้งวิธีบันทึกสินค้าแบบต่อเนื่องและแบบสิ้นงวด (แบบสิ้นงวดไม่มีต้นทุนขายรายวันในบัญชี)
   ค่าแอด       ยอดที่เจ้าของกรอก หรือระบบอื่นส่งเข้ามา (SellerHub) แยกตามร้าน — ไม่ได้มาจากบัญชี
   =================================================================== */
const SALES_SUBS = PL_LINES[0].sub;

/** ยอดขายและต้นทุนสินค้ารายวัน ทุกวันในช่วง (วันที่ไม่มีรายการเป็นศูนย์) */
function dailySalesProfit(from, to) {
  const out = {};
  const day = (d) => out[d] || (out[d] = { date: d, sales: 0, cost: 0 });
  for (let d = from; d <= to; d = addDays(d, 1)) day(d);
  const salesAcc = new Set(DB.accounts.filter((a) => SALES_SUBS.indexOf(a.subType) >= 0).map((a) => a.code));
  DB.entries.forEach(function (e) {
    if (!LIVE(e) || e.date < from || e.date > to || e.type === 'closing' || isOpeningEntry(e) || isImportEntry(e)) return;
    e.lines.forEach(function (l) { if (salesAcc.has(l.acc)) day(e.date).sales += (l.cr || 0) - (l.dr || 0); });
  });
  /* ต้นทุนจากทะเบียนสินค้า — นับเฉพาะเอกสารขายที่ยังไม่ยกเลิก (ใบที่ยกเลิก ของคืนเข้าคลังแล้ว) */
  const live = (d) => d.status !== 'void' && d.status !== 'draft';
  const sign = {};
  DB.docs.invoice.forEach((d) => { if (live(d)) sign[d.no] = 1; });
  (DB.docs.cashSale || []).forEach((d) => { if (live(d)) sign[d.no] = 1; });
  (DB.docs.creditNote || []).forEach((d) => { if (live(d)) sign[d.no] = -1; });
  DB.docs.stockMove.forEach(function (m) {
    if (m.date < from || m.date > to) return;
    const k = sign[m.src];
    if (k === 1 && m.dir === 'out') day(m.date).cost += m.cost;
    if (k === -1 && m.dir === 'in') day(m.date).cost -= m.cost;
  });
  return Object.keys(out).sort().map((d) => out[d]);
}

/** ร้านทั้งหมดที่มีค่าแอด เรียงตามชื่อ */
const adShops = (ads) => Array.from(new Set((ads || []).map((a) => a.shop))).sort();

/** รวมยอดขาย กำไร ค่าแอด รายวัน
    ads = [{ date, shop, amount }] (amount เป็นบาทแบบข้อความหรือตัวเลข) · shops = ร้านที่เลือก ว่าง = ทุกร้าน
    roas = ยอดขาย ÷ ค่าแอด (เท่า) · adShare = ค่าแอด ÷ ยอดขาย · ไม่มีตัวหาร = null */
function adsCompare(from, to, ads, shops) {
  const pick = shops && shops.length ? new Set(shops) : null;
  const adOf = {};
  (ads || []).forEach(function (a) {
    if (a.date < from || a.date > to || (pick && !pick.has(a.shop))) return;
    adOf[a.date] = (adOf[a.date] || 0) + M(String(a.amount));
  });
  const ratio = (a, b) => (b ? a / b : null);
  const rows = dailySalesProfit(from, to).map(function (r) {
    const ad = adOf[r.date] || 0;
    const gross = r.sales - r.cost;
    return { date: r.date, sales: r.sales, cost: r.cost, gross, ad, net: gross - ad,
      roas: ratio(r.sales, ad), adShare: ratio(ad, r.sales) };
  });
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const t = { sales: sum('sales'), cost: sum('cost'), gross: sum('gross'), ad: sum('ad'), net: sum('net') };
  t.roas = ratio(t.sales, t.ad);
  t.adShare = ratio(t.ad, t.sales);
  t.margin = ratio(t.gross, t.sales);
  /* วันที่ขาดทุนหลังหักค่าแอด — มีค่าแอดแต่กำไรขั้นต้นไม่พอจ่าย */
  t.lossDays = rows.filter((r) => r.ad > 0 && r.net < 0).length;
  return { from, to, rows, totals: t };
}

/* ===================================================================
   ยอดขายจาก SellerHub เทียบค่าแอด รายวัน แยกร้าน — ตัวเลขของร้านตามที่ TikTok รายงาน ไม่ได้มาจากบัญชี
   ยอดขาย       gmv ตาม TikTok (รวมออร์เดอร์ที่ยกเลิกหลังจ่ายเงิน)
   เงินที่ได้รับ  หลังหักค่าธรรมเนียมแพลตฟอร์ม (ออร์เดอร์ที่ยังไม่ปิดยอดเป็นยอดประมาณ)
   กำไรหลังค่าแอด = เงินที่ได้รับ − ต้นทุนสินค้า − ค่าแอด (สูตรเดียวกับกำไรสุทธิของ SellerHub)
   =================================================================== */

/** ร้านทั้งหมดที่มีค่าแอดหรือยอดขาย เรียงตามชื่อ */
const ownerShops = (ads, sales) => Array.from(new Set((ads || []).map((a) => a.shop).concat((sales || []).map((x) => x.shop)))).sort();

/** sales = [{ date, shop, gmv, orders, received, cogs, pending }] · ads = [{ date, shop, amount }] · shops ว่าง = ทุกร้าน */
function shopSalesCompare(from, to, sales, ads, shops) {
  const pick = shops && shops.length ? new Set(shops) : null;
  const inRange = (x) => x.date >= from && x.date <= to && (!pick || pick.has(x.shop));
  const out = {};
  for (let d = from; d <= to; d = addDays(d, 1)) {
    out[d] = { date: d, gmv: 0, orders: 0, received: 0, cogs: 0, pending: 0, ad: 0 };
  }
  (sales || []).forEach(function (x) {
    if (!inRange(x) || !out[x.date]) return;
    const r = out[x.date];
    r.gmv += M(String(x.gmv));
    r.received += M(String(x.received || 0));
    r.cogs += M(String(x.cogs || 0));
    r.orders += Number(x.orders) || 0;
    r.pending += Number(x.pending) || 0;
  });
  (ads || []).forEach(function (a) {
    if (!inRange(a) || !out[a.date]) return;
    out[a.date].ad += M(String(a.amount));
  });
  const ratio = (a, b) => (b ? a / b : null);
  const rows = Object.keys(out).sort().map(function (d) {
    const r = out[d];
    r.gross = r.received - r.cogs;
    r.net = r.gross - r.ad;
    r.roas = ratio(r.gmv, r.ad);
    r.adShare = ratio(r.ad, r.gmv);
    return r;
  });
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const t = { gmv: sum('gmv'), orders: sum('orders'), received: sum('received'), cogs: sum('cogs'), pending: sum('pending'),
    gross: sum('gross'), ad: sum('ad'), net: sum('net') };
  t.roas = ratio(t.gmv, t.ad);
  t.adShare = ratio(t.ad, t.gmv);
  t.take = ratio(t.received, t.gmv);
  t.lossDays = rows.filter((r) => r.ad > 0 && r.net < 0).length;
  return { from, to, rows, totals: t };
}
