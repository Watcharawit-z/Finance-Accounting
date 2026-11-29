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
  /* ส่วนของช่องนายหน้า (kind affiliate): ยอดขาย = ที่ช่องขายได้ · เงินที่ได้รับ = ค่าคอม — แยกไว้บอกบนหน้า */
  let affGmv = 0, affReceived = 0;
  (sales || []).forEach(function (x) {
    if (!inRange(x) || !out[x.date]) return;
    if (x.kind === 'affiliate') { affGmv += M(String(x.gmv)); affReceived += M(String(x.received || 0)); }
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
  t.affGmv = affGmv;
  t.affReceived = affReceived;
  return { from, to, rows, totals: t };
}

/** ค่าธรรมเนียมแยกหมวด ส่วนลดผู้ขาย ยกเลิก และคืนเงิน ของงวด จากยอดขาย SellerHub (shops ว่าง = ทุกร้าน)
    fees = [{ key, name, amount }] เรียงจากมากไปน้อย · ยอดเป็นจำนวนที่ถูกหัก (บวก) */
function shopFeeSummary(from, to, sales, shops) {
  const pick = shops && shops.length ? new Set(shops) : null;
  const byKey = {};
  const t = { gmv: 0, feeTotal: 0, sellerDiscount: 0, cancelledOrders: 0, cancelledGmv: 0, returns: 0, refund: 0, fees: [] };
  (sales || []).forEach(function (x) {
    /* ค่าคอมนายหน้าไม่มีค่าธรรมเนียมร้าน — ไม่นับยอดขายของช่องนายหน้าเป็นฐาน % */
    if (x.date < from || x.date > to || (pick && !pick.has(x.shop)) || x.kind === 'affiliate') return;
    t.gmv += M(String(x.gmv || 0));
    t.feeTotal += M(String(x.fee_total || 0));
    t.sellerDiscount += M(String(x.seller_discount || 0));
    t.cancelledOrders += Number(x.cancelled_orders) || 0;
    t.cancelledGmv += M(String(x.cancelled_gmv || 0));
    t.returns += Number(x.returns) || 0;
    t.refund += M(String(x.refund || 0));
    (x.fees || []).forEach(function (f) {
      const k = byKey[f.key] || (byKey[f.key] = { key: f.key, name: f.name || f.key, amount: 0 });
      k.amount += M(String(f.amount || 0));
    });
  });
  t.fees = Object.keys(byKey).map((k) => byKey[k]).filter((f) => f.amount).sort((a, b) => b.amount - a.amount);
  t.feeShare = t.gmv ? t.feeTotal / t.gmv : null;
  return t;
}

/** ยอดขายรายสินค้าของงวด รวมทุกวัน แยกตามร้านและ SKU — กำไร = เงินที่ได้รับ − ต้นทุน
    ต้นทุน null = มีบางวันที่ยังไม่ได้ใส่ต้นทุนใน SellerHub จึงไม่คิดกำไรของสินค้านั้น (ไม่เดาเป็นศูนย์) */
function shopProductSummary(from, to, products, shops) {
  const pick = shops && shops.length ? new Set(shops) : null;
  const by = {};
  (products || []).forEach(function (x) {
    if (x.date < from || x.date > to || (pick && !pick.has(x.shop))) return;
    const k = x.shop + '|' + x.sku;
    const r = by[k] || (by[k] = { shop: x.shop, sku: x.sku, name: x.name, qty: 0, sales: 0, received: 0, fee: 0, cogs: 0, noCost: false });
    if (x.name) r.name = x.name;
    r.qty += Number(x.qty) || 0;
    r.sales += M(String(x.sales || 0));
    r.received += M(String(x.received || 0));
    r.fee += M(String(x.fee || 0));
    if (x.cogs === null || x.cogs === undefined) r.noCost = true; else r.cogs += M(String(x.cogs));
  });
  const rows = Object.keys(by).map(function (k) {
    const r = by[k];
    if (r.noCost) { r.cogs = null; r.profit = null; } else r.profit = r.received - r.cogs;
    r.margin = r.profit !== null && r.sales ? r.profit / r.sales : null;
    return r;
  }).sort((a, b) => b.sales - a.sales || (a.name < b.name ? -1 : 1));
  const sum = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const priced = rows.filter((r) => r.profit !== null);
  const t = { qty: sum('qty'), sales: sum('sales'), received: sum('received'), fee: sum('fee'),
    cogs: priced.reduce((s, r) => s + r.cogs, 0), profit: priced.reduce((s, r) => s + r.profit, 0),
    noCost: rows.length - priced.length, shops: new Set(rows.map((r) => r.shop)).size };
  return { rows, totals: t };
}

/* ===================================================================
   ฝั่งนายหน้า (AffiliateHub) — ค่าคอมเทียบค่าแอดของช่องนายหน้า รายวัน
   sales = แถว kind affiliate { date, gmv (ยอดที่ช่องขายได้), received (ค่าคอม) } · ads = ค่าแอดของรายการนายหน้า
   กำไรหลังค่าแอด = ค่าคอม − ค่าแอด (สูตรเดียวกับ "กำไรรายช่อง" ของ AffiliateHub) · ROAS = ยอดขาย ÷ ค่าแอด
   =================================================================== */
function affiliateCompare(from, to, sales, ads) {
  const out = {};
  for (let d = from; d <= to; d = addDays(d, 1)) out[d] = { date: d, gmv: 0, commission: 0, ad: 0 };
  (sales || []).forEach(function (x) {
    if (!out[x.date]) return;
    out[x.date].gmv += M(String(x.gmv || 0));
    out[x.date].commission += M(String(x.received || 0));
  });
  (ads || []).forEach(function (a) {
    if (!out[a.date]) return;
    out[a.date].ad += M(String(a.amount || 0));
  });
  const ratio = (a, b) => (b ? a / b : null);
  const rows = Object.keys(out).sort().map(function (d) {
    const r = out[d];
    r.net = r.commission - r.ad;
    r.roas = ratio(r.gmv, r.ad);
    r.adShare = ratio(r.ad, r.commission);       // ค่าแอดกินค่าคอมไปกี่ %
    return r;
  });
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const t = { gmv: sum('gmv'), commission: sum('commission'), ad: sum('ad'), net: sum('net') };
  t.roas = ratio(t.gmv, t.ad);
  t.adShare = ratio(t.ad, t.commission);
  t.rate = ratio(t.commission, t.gmv);           // ค่าคอมเฉลี่ยกี่ % ของยอดขาย
  t.lossDays = rows.filter((r) => r.ad > 0 && r.net < 0).length;
  return { from, to, rows, totals: t };
}

/** แยกข้อมูลจากระบบเป็นสองฝั่ง: ร้านค้า (SellerHub · กรอกเอง) กับ นายหน้า (AffiliateHub)
    รายการนายหน้า = ชื่อที่ AffiliateHub ใช้ (affLabel) และร้านใดที่มียอดขายแบบ kind affiliate */
function ownerSides(ads, sales, affLabel) {
  const aff = new Set([affLabel || 'TikTok นายหน้า']);
  (sales || []).forEach((x) => { if (x.kind === 'affiliate') aff.add(x.shop); });
  return {
    affLabels: aff,
    shopSales: (sales || []).filter((x) => x.kind !== 'affiliate' && !aff.has(x.shop)),
    affSales: (sales || []).filter((x) => x.kind === 'affiliate' || aff.has(x.shop)),
    shopAds: (ads || []).filter((a) => !aff.has(a.shop)),
    affAds: (ads || []).filter((a) => aff.has(a.shop)),
  };
}
