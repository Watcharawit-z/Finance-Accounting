/* ทดสอบยอดขาย กำไร เทียบค่าแอด รายวัน (owner.js) — รันด้วย node webapp/test-owner.js
   ตัวเลขที่คาดไว้คิดด้วยมือตามคอมเมนต์ของแต่ละข้อ */
const T = require('./testlib');
const { ok, done } = T;
function freshCtx() {
  delete require.cache[require.resolve('./testlib')];
  return require('./testlib').ctx;
}

function scenario(C, periodic) {
  C.buildBlank({ name: 'บริษัท ขายออนไลน์ จำกัด', year: 2026 });
  if (periodic) C.setInventoryMethod('periodic');
  const cust = C.savePartner({ kind:'customer', name:'บริษัท ลูกค้าดี จำกัด', taxId:'0105540022881', branch:'00000',
    address:'1 ถนนสุขุมวิท กรุงเทพมหานคร', termDays: 30 }).partner.code;
  const it = C.saveItem({ name:'ครีม ก', type:'stock', uom:'ชิ้น', price:'300' }).item.code;
  const svc = C.saveItem({ name:'ค่าจัดส่ง', type:'service', uom:'ครั้ง', price:'50' }).item.code;
  /* ยอดยกมา 20 ชิ้น × 100 — วันที่ 1 ไม่ใช่ยอดขาย */
  C.saveStockAdj({ kind:'opening', date:'2026-11-01', lines:[{ itemCode: it, qty: 20, value: '2000' }] });
  /* 2 พ.ย. ขาย 3 ชิ้น × 300 + ค่าจัดส่ง 50 = 950 · ต้นทุน 300 */
  C.issueInvoice({ partnerCode: cust, date:'2026-11-02', lines:[{ itemCode: it, desc:'ครีม ก', qty: 3, price:'300', taxCode:'VAT7' },
    { itemCode: svc, desc:'ค่าจัดส่ง', qty: 1, price:'50', taxCode:'VAT7' }] });
  /* 3 พ.ย. ขายเงินสด 2 ชิ้น ราคารวมภาษี 321 = ก่อนภาษี 300 ต่อชิ้น → 600 · ต้นทุน 200 */
  C.issueCashSale({ date:'2026-11-03', vatInclusive: true, lines:[{ itemCode: it, desc:'ครีม ก', qty: 2, price:'321' }] });
  /* 4 พ.ย. ขาย 5 ชิ้นแล้วยกเลิก — วันนั้นยอดขายและต้นทุนเป็นศูนย์ */
  const v = C.issueInvoice({ partnerCode: cust, date:'2026-11-04', lines:[{ itemCode: it, desc:'ครีม ก', qty: 5, price:'300', taxCode:'VAT7' }] });
  C.voidDocument('invoice', v.no, 'ลูกค้ายกเลิกคำสั่งซื้อ');
  /* 5 พ.ย. ขาย 4 ชิ้น × 300 = 1,200 ต้นทุน 400 · 6 พ.ย. ลูกค้าคืน 1 ชิ้น ลดหนี้ 300 ต้นทุนคืน 100 */
  const inv = C.issueInvoice({ partnerCode: cust, date:'2026-11-05', lines:[{ itemCode: it, desc:'ครีม ก', qty: 4, price:'300', taxCode:'VAT7' }] });
  C.issueCreditNote({ invoiceNo: inv.no, base:'300', date:'2026-11-06', reason:'RETURN_DEFECT', returnLines:[{ itemCode: it, qty: 1 }] });
}
const ADS = [
  { date:'2026-11-02', shop:'TikTok ร้าน A', amount:'200.00' }, { date:'2026-11-02', shop:'TikTok ร้าน B', amount:'150.50' },
  { date:'2026-11-03', shop:'TikTok ร้าน A', amount:'500' }, { date:'2026-11-05', shop:'TikTok ร้าน B', amount:'1000' },
  { date:'2026-11-07', shop:'TikTok ร้าน A', amount:'300' }, { date:'2026-10-31', shop:'TikTok ร้าน A', amount:'999' },
];

const C = freshCtx();
scenario(C, false);
const M = C.M, fmt = C.fmt;
const r = C.adsCompare('2026-11-01', '2026-11-30', ADS);
const day = (d) => r.rows.find((x) => x.date === d);

console.log('\n=== 1. ยอดขายและต้นทุนรายวัน ===');
ok('ทุกวันในเดือนมีแถว (30 วัน) วันที่ไม่มีรายการเป็นศูนย์', r.rows.length === 30 && day('2026-11-20').sales === 0 && day('2026-11-20').ad === 0);
ok('ยอดยกมาวันที่ 1 ไม่นับเป็นยอดขายหรือต้นทุน', day('2026-11-01').sales === 0 && day('2026-11-01').cost === 0);
ok('★ 2 พ.ย. ยอดขาย 950 (สินค้า + ค่าบริการ ก่อนภาษี) ต้นทุน 300 กำไรขั้นต้น 650',
  day('2026-11-02').sales === M('950') && day('2026-11-02').cost === M('300') && day('2026-11-02').gross === M('650'),
  fmt(day('2026-11-02').sales) + ' / ' + fmt(day('2026-11-02').cost));
ok('★ 3 พ.ย. ขายเงินสดราคารวมภาษี นับยอดก่อนภาษี 600 ต้นทุน 200', day('2026-11-03').sales === M('600') && day('2026-11-03').cost === M('200'),
  fmt(day('2026-11-03').sales));
ok('★ 4 พ.ย. ใบที่ยกเลิก ยอดขายและต้นทุนเป็นศูนย์', day('2026-11-04').sales === 0 && day('2026-11-04').cost === 0);
ok('★ 6 พ.ย. ลูกค้าคืนของ ยอดขาย −300 ต้นทุน −100', day('2026-11-06').sales === -M('300') && day('2026-11-06').cost === -M('100'),
  fmt(day('2026-11-06').sales) + ' / ' + fmt(day('2026-11-06').cost));
ok('★ ยอดขายทั้งเดือนเท่ากับรายได้จากการขายในงบกำไรขาดทุน', r.totals.sales === C.balBySub(C.SALES_SUBS, '2026-11-30', '2026-11-01') * -1,
  fmt(r.totals.sales));

console.log('\n=== 2. ค่าแอด ===');
ok('★ 2 พ.ย. ค่าแอดสองร้านรวม 350.50 กำไรหลังค่าแอด 299.50 ROAS 2.71 เท่า', day('2026-11-02').ad === M('350.50')
  && day('2026-11-02').net === M('299.50') && Math.abs(day('2026-11-02').roas - 950 / 350.5) < 1e-9, day('2026-11-02').roas.toFixed(2));
ok('ค่าแอดนอกช่วง (31 ต.ค.) ไม่นับ', r.totals.ad === M('2150.50'), fmt(r.totals.ad));
ok('★ 7 พ.ย. มีค่าแอดแต่ไม่มียอดขาย = ขาดทุนวันนั้น 300 ROAS 0', day('2026-11-07').net === -M('300') && day('2026-11-07').roas === 0);
ok('วันที่ไม่มีค่าแอด ROAS ว่าง (ไม่หารศูนย์)', day('2026-11-06').roas === null && day('2026-11-20').adShare === null);
const shopB = C.adsCompare('2026-11-01', '2026-11-30', ADS, ['TikTok ร้าน B']);
ok('★ เลือกเฉพาะร้าน B: ค่าแอด 1,150.50 ยอดขายไม่เปลี่ยน', shopB.totals.ad === M('1150.50') && shopB.totals.sales === r.totals.sales, fmt(shopB.totals.ad));
ok('รายชื่อร้านจากค่าแอด', JSON.stringify(C.adShops(ADS)) === JSON.stringify(['TikTok ร้าน A', 'TikTok ร้าน B']));
/* ทั้งเดือน: ขาย 950+600+1200−300 = 2,450 · ต้นทุน 300+200+400−100 = 800 · กำไรขั้นต้น 1,650 · ค่าแอด 2,150.50 · สุทธิ −500.50 */
ok('★ รวมทั้งเดือน: ขาย 2,450 ต้นทุน 800 กำไรขั้นต้น 1,650 ค่าแอด 2,150.50 กำไรหลังค่าแอด −500.50',
  r.totals.sales === M('2450') && r.totals.cost === M('800') && r.totals.gross === M('1650') && r.totals.net === -M('500.50'),
  [r.totals.sales, r.totals.cost, r.totals.gross, r.totals.ad, r.totals.net].map((x) => fmt(x)).join(' · '));
/* 3 พ.ย. กำไรขั้นต้น 400 ค่าแอด 500 · 5 พ.ย. 800 กับ 1,000 · 7 พ.ย. ไม่มียอดขาย ค่าแอด 300 */
ok('วันที่ขาดทุนหลังค่าแอด นับได้ 3 วัน (3 5 และ 7 พ.ย.)', r.totals.lossDays === 3, String(r.totals.lossDays));

console.log('\n=== 3. วิธีบันทึกสินค้าแบบสิ้นงวด ได้ตัวเลขเดียวกัน ===');
const P = freshCtx();
scenario(P, true);
const rp = P.adsCompare('2026-11-01', '2026-11-30', ADS);
ok('★ แบบสิ้นงวด (ไม่มีต้นทุนขายรายวันในบัญชี) ยอดขาย ต้นทุน กำไร รายวันเท่าแบบต่อเนื่องทุกวัน',
  JSON.stringify(rp.rows) === JSON.stringify(r.rows), [rp.totals.sales, rp.totals.cost, rp.totals.net].map((x) => fmt(x)).join(' · '));

console.log('\n=== 4. ยอดขายรายร้านจาก SellerHub ===');
/* ร้าน A: 2 พ.ย. ยอดขาย 10,000 (40 ออร์เดอร์) ได้รับ 8,000 ต้นทุน 3,000 · 3 พ.ย. ยอดขาย 2,000 ได้รับ 1,500.50 ต้นทุน 600 รอค่าธรรมเนียม 2
   ร้าน B: 2 พ.ย. ยอดขาย 5,000 ได้รับ 4,100 ต้นทุน 1,000 · วันที่ 31 ต.ค. อยู่นอกช่วง
   ค่าแอด (ADS ด้านบน): 2 พ.ย. A 200 + B 150.50 · 3 พ.ย. A 500 · 5 พ.ย. B 1,000 · 7 พ.ย. A 300 */
const SALES = [
  { date:'2026-11-02', shop:'TikTok ร้าน A', gmv:'10000.00', orders:40, received:'8000.00', cogs:'3000.00', pending:0 },
  { date:'2026-11-03', shop:'TikTok ร้าน A', gmv:'2000.00', orders:9, received:'1500.50', cogs:'600.00', pending:2 },
  { date:'2026-11-02', shop:'TikTok ร้าน B', gmv:'5000.00', orders:20, received:'4100.00', cogs:'1000.00', pending:0 },
  { date:'2026-10-31', shop:'TikTok ร้าน A', gmv:'99999', orders:1, received:'1', cogs:'1', pending:0 },
];
const sh = C.shopSalesCompare('2026-11-01', '2026-11-30', SALES, ADS);
const sday = (d) => sh.rows.find((x) => x.date === d);
ok('ทุกวันในเดือนมีแถว (30 วัน)', sh.rows.length === 30 && sday('2026-11-20').gmv === 0);
/* 2 พ.ย. ทุกร้าน: ยอดขาย 15,000 ได้รับ 12,100 ต้นทุน 4,000 กำไรก่อนแอด 8,100 ค่าแอด 350.50 สุทธิ 7,749.50 ROAS 15000/350.5 */
ok('★ 2 พ.ย. ทุกร้าน: ยอดขาย 15,000 ได้รับ 12,100 ต้นทุน 4,000 ค่าแอด 350.50 กำไรหลังค่าแอด 7,749.50',
  sday('2026-11-02').gmv === M('15000') && sday('2026-11-02').received === M('12100') && sday('2026-11-02').cogs === M('4000')
  && sday('2026-11-02').ad === M('350.50') && sday('2026-11-02').net === M('7749.50') && Math.abs(sday('2026-11-02').roas - 15000 / 350.5) < 1e-9,
  fmt(sday('2026-11-02').net));
ok('★ ออร์เดอร์และออร์เดอร์ที่รอค่าธรรมเนียมรวมกันตามวัน', sday('2026-11-02').orders === 60 && sday('2026-11-03').pending === 2 && sh.totals.orders === 69 && sh.totals.pending === 2);
ok('ยอดขายนอกช่วง (31 ต.ค.) ไม่นับ', sh.totals.gmv === M('17000'), fmt(sh.totals.gmv));
/* ทั้งเดือน: ได้รับ 13,600.50 ต้นทุน 4,600 ค่าแอด 2,150.50 → สุทธิ 6,850 · 5 และ 7 พ.ย. มีแอดไม่มียอดขาย = ขาดทุน 2 วัน */
ok('★ รวมทั้งเดือน: ได้รับ 13,600.50 ต้นทุน 4,600 ค่าแอด 2,150.50 กำไรหลังค่าแอด 6,850 ขาดทุน 2 วัน',
  sh.totals.received === M('13600.50') && sh.totals.cogs === M('4600') && sh.totals.ad === M('2150.50') && sh.totals.net === M('6850')
  && sh.totals.lossDays === 2, [sh.totals.received, sh.totals.net].map((x) => fmt(x)).join(' · ') + ' · ' + sh.totals.lossDays);
ok('ส่วนที่ได้รับต่อยอดขาย 13,600.50 ÷ 17,000', Math.abs(sh.totals.take - 13600.5 / 17000) < 1e-9);
const shA = C.shopSalesCompare('2026-11-01', '2026-11-30', SALES, ADS, ['TikTok ร้าน A']);
/* ร้าน A: ยอดขาย 12,000 ได้รับ 9,500.50 ต้นทุน 3,600 ค่าแอด 200+500+300 = 1,000 → 4,900.50 */
ok('★ เลือกร้าน A: ทั้งยอดขายและค่าแอดเป็นของร้าน A เท่านั้น (ต่างจากโหมดบัญชีที่กรองแค่ค่าแอด)',
  shA.totals.gmv === M('12000') && shA.totals.ad === M('1000') && shA.totals.net === M('4900.50'), fmt(shA.totals.net));
ok('ได้รับติดลบได้ (วันที่คืนเงินมากกว่ายอดที่ได้รับ)',
  C.shopSalesCompare('2026-11-01', '2026-11-01', [{ date:'2026-11-01', shop:'X', gmv:'0', received:'-150.25' }], []).totals.received === -M('150.25'));
ok('รายชื่อร้านรวมทั้งจากค่าแอดและยอดขาย ไม่ซ้ำ', JSON.stringify(C.ownerShops([{ shop:'Facebook' }, { shop:'TikTok ร้าน A' }], SALES))
  === JSON.stringify(['Facebook', 'TikTok ร้าน A', 'TikTok ร้าน B']));

console.log('\n=== 5. ค่าธรรมเนียม ยกเลิก คืนเงิน และยอดขายรายสินค้า ===');
/* 2 พ.ย. ร้าน A ค่าคอม 800 ธุรกรรม 200 · 3 พ.ย. ร้าน A ค่าคอม 150 · ร้าน B ค่าคอม 400 ค่าจัดส่ง 100 */
const DET = [
  { date:'2026-11-02', shop:'A', gmv:'10000', fee_total:'1000', seller_discount:'300', cancelled_orders:2, cancelled_gmv:'500', returns:1, refund:'250',
    fees:[{ key:'commission', name:'ค่าคอมมิชชั่น', amount:800 }, { key:'transaction', name:'ค่าธรรมเนียมธุรกรรม', amount:200 }] },
  { date:'2026-11-03', shop:'A', gmv:'2000', fee_total:'150', seller_discount:'0', cancelled_orders:0, cancelled_gmv:'0', returns:0, refund:'0',
    fees:[{ key:'commission', name:'ค่าคอมมิชชั่น', amount:150 }] },
  { date:'2026-11-02', shop:'B', gmv:'5000', fee_total:'500', seller_discount:'100', cancelled_orders:1, cancelled_gmv:'90', returns:2, refund:'90',
    fees:[{ key:'commission', name:'ค่าคอมมิชชั่น', amount:400 }, { key:'shipping', name:'ค่าจัดส่ง', amount:100 }] },
  { date:'2026-10-30', shop:'A', gmv:'999', fee_total:'99', fees:[{ key:'commission', name:'ค่าคอมมิชชั่น', amount:99 }] },
];
const fs = C.shopFeeSummary('2026-11-01', '2026-11-30', DET);
ok('★ ค่าธรรมเนียมแยกหมวดรวมทุกร้าน เรียงจากมาก: ค่าคอม 1,350 · ธุรกรรม 200 · ค่าจัดส่ง 100 (นอกช่วงไม่นับ)',
  JSON.stringify(fs.fees.map((f) => [f.key, f.amount])) === JSON.stringify([['commission', M('1350')], ['transaction', M('200')], ['shipping', M('100')]]),
  fs.fees.map((f) => f.name + ' ' + fmt(f.amount)).join(' · '));
ok('★ ค่าธรรมเนียมรวม 1,650 = 9.7% ของยอดขาย 17,000 · ส่วนลดผู้ขาย 400', fs.feeTotal === M('1650') && fs.sellerDiscount === M('400')
  && Math.abs(fs.feeShare - 1650 / 17000) < 1e-9);
ok('★ ยกเลิก 3 ออร์เดอร์ ยอด 590 · คืน 3 รายการ ยอด 340', fs.cancelledOrders === 3 && fs.cancelledGmv === M('590') && fs.returns === 3 && fs.refund === M('340'));
const fsB = C.shopFeeSummary('2026-11-01', '2026-11-30', DET, ['B']);
ok('เลือกร้าน B: ค่าธรรมเนียม 500 ค่าคอม 400', fsB.feeTotal === M('500') && fsB.fees[0].amount === M('400'));
ok('ยอดขายรุ่นเก่าที่ไม่มีรายละเอียด นับเป็นศูนย์ ไม่พัง', C.shopFeeSummary('2026-11-01', '2026-11-30', [{ date:'2026-11-05', shop:'A', gmv:'100' }]).feeTotal === 0);

/* ครีม: 2 วัน 3+2 ชิ้น ยอด 900+600 ได้รับ 800+520 ต้นทุน 300+200 · เซรั่ม: วันหนึ่งไม่มีต้นทุน */
const PROD = [
  { date:'2026-11-02', shop:'A', sku:'S1', name:'ครีม', qty:3, sales:'900', received:'800', fee:'100', cogs:'300' },
  { date:'2026-11-03', shop:'A', sku:'S1', name:'ครีม', qty:2, sales:'600', received:'520', fee:'80', cogs:'200' },
  { date:'2026-11-02', shop:'A', sku:'S2', name:'เซรั่ม', qty:1, sales:'2000', received:'1700', fee:'300', cogs:'700' },
  { date:'2026-11-03', shop:'A', sku:'S2', name:'เซรั่ม', qty:1, sales:'2000', received:'1700', fee:'300', cogs:null },
  { date:'2026-11-02', shop:'B', sku:'S1', name:'ครีม', qty:1, sales:'300', received:'250', fee:'50', cogs:'100' },
];
const ps = C.shopProductSummary('2026-11-01', '2026-11-30', PROD);
const s1 = ps.rows.find((r) => r.shop === 'A' && r.sku === 'S1');
ok('★ รวมรายสินค้าทุกวัน: ครีม ร้าน A 5 ชิ้น ยอด 1,500 ได้รับ 1,320 ต้นทุน 500 กำไร 820', s1.qty === 5 && s1.sales === M('1500')
  && s1.received === M('1320') && s1.cogs === M('500') && s1.profit === M('820'), fmt(s1.profit));
const s2 = ps.rows.find((r) => r.sku === 'S2');
ok('★ สินค้าที่บางวันไม่มีต้นทุน: ต้นทุนและกำไรว่าง (ไม่เดาเป็นศูนย์) และนับในจำนวนที่ยังไม่มีต้นทุน', s2.cogs === null && s2.profit === null
  && ps.totals.noCost === 1);
ok('เรียงตามยอดขายมากไปน้อย · ร้านต่างกันแยกแถว', ps.rows[0].sku === 'S2' && ps.rows.length === 3 && ps.totals.shops === 2);
ok('★ รวม: ยอดขาย 5,800 · กำไรเฉพาะสินค้าที่มีต้นทุน 820 + 150 = 970', ps.totals.sales === M('5800') && ps.totals.profit === M('970'),
  fmt(ps.totals.profit));
ok('เลือกร้าน B ได้ครีม 1 แถว', C.shopProductSummary('2026-11-01', '2026-11-30', PROD, ['B']).rows.length === 1);

console.log('\n=== 6. ช่องนายหน้า: ค่าคอมเป็นเงินที่ได้รับ ค่าแอดนายหน้าหักจากค่าคอม ===');
/* ร้าน A ขาย 10,000 ได้รับ 8,000 ต้นทุน 3,000 ค่าแอด 1,000 · นายหน้า ขายได้ 50,000 ค่าคอม 6,000 ค่าแอด 2,500 */
const MIX = [
  { date:'2026-11-02', shop:'TikTok ร้าน A', kind:'shop', gmv:'10000', orders:30, received:'8000', cogs:'3000', fee_total:'1500' },
  { date:'2026-11-02', shop:'TikTok นายหน้า', kind:'affiliate', gmv:'50000', orders:0, received:'6000', cogs:'0' },
];
const MIXADS = [{ date:'2026-11-02', shop:'TikTok ร้าน A', amount:'1000' }, { date:'2026-11-02', shop:'TikTok นายหน้า', amount:'2500' }];
const all = C.shopSalesCompare('2026-11-01', '2026-11-30', MIX, MIXADS);
ok('★ ทุกร้าน: เงินที่ได้รับรวมค่าคอม 14,000 กำไรหลังค่าแอด = 14,000 − 3,000 − 3,500 = 7,500 · บอกส่วนของนายหน้าแยก',
  all.totals.received === M('14000') && all.totals.net === M('7500') && all.totals.affReceived === M('6000') && all.totals.affGmv === M('50000'),
  fmt(all.totals.net));
const aff = C.shopSalesCompare('2026-11-01', '2026-11-30', MIX, MIXADS, ['TikTok นายหน้า']);
ok('★ เลือกนายหน้า: ค่าคอม 6,000 − ค่าแอดนายหน้า 2,500 = กำไร 3,500 · ROAS 50,000 ÷ 2,500 = 20 เท่า',
  aff.totals.net === M('3500') && Math.abs(aff.totals.roas - 20) < 1e-9, fmt(aff.totals.net));
const shopOnly = C.shopSalesCompare('2026-11-01', '2026-11-30', MIX, MIXADS, ['TikTok ร้าน A']);
ok('เลือกร้าน A: ไม่มีส่วนของนายหน้า', shopOnly.totals.affReceived === 0 && shopOnly.totals.net === M('4000'));
ok('★ ค่าธรรมเนียมคิด % จากยอดขายของร้านเท่านั้น ไม่เอายอดขายของช่องนายหน้ามาเป็นฐาน',
  C.shopFeeSummary('2026-11-01', '2026-11-30', MIX).gmv === M('10000'));

console.log('\n=== 7. แดชบอร์ดแยกร้านค้ากับนายหน้า ===');
const sides = C.ownerSides(MIXADS.concat([{ date:'2026-11-02', shop:'Facebook', amount:'100' }]), MIX, 'TikTok นายหน้า');
ok('★ แยกสองฝั่ง: ร้านค้า = ยอดขายร้าน + ค่าแอดร้านทุกช่องทาง · นายหน้า = ค่าคอม + ค่าแอดนายหน้า',
  sides.shopSales.length === 1 && sides.affSales.length === 1 && sides.shopAds.map((a) => a.shop).join() === 'TikTok ร้าน A,Facebook'
  && sides.affAds.map((a) => a.shop).join() === 'TikTok นายหน้า');
ok('รายการนายหน้ารู้จากชื่อของ AffiliateHub แม้ยังไม่มีค่าคอมเข้ามา',
  C.ownerSides([{ date:'2026-11-02', shop:'TikTok นายหน้า', amount:'9' }], [], 'TikTok นายหน้า').affAds.length === 1);
/* นายหน้า 2 พ.ย.: ขายได้ 50,000 ค่าคอม 6,000 ค่าแอด 2,500 → กำไร 3,500 · ROAS 20 · ค่าแอดกินค่าคอม 41.7% · ค่าคอมเฉลี่ย 12% */
const af = C.affiliateCompare('2026-11-01', '2026-11-30', sides.affSales, sides.affAds);
ok('★ นายหน้า: ค่าคอม 6,000 − ค่าแอด 2,500 = กำไร 3,500 · ROAS 20 · ค่าแอด 41.7% ของค่าคอม · ค่าคอม 12% ของยอดขาย',
  af.totals.commission === M('6000') && af.totals.ad === M('2500') && af.totals.net === M('3500') && Math.abs(af.totals.roas - 20) < 1e-9
  && Math.abs(af.totals.adShare - 2500 / 6000) < 1e-9 && Math.abs(af.totals.rate - 0.12) < 1e-9, fmt(af.totals.net));
ok('วันที่มีแต่ค่าแอดนายหน้า = ขาดทุนวันนั้น', C.affiliateCompare('2026-11-01', '2026-11-30', [],
  [{ date:'2026-11-03', shop:'TikTok นายหน้า', amount:'50' }]).totals.lossDays === 1);
const shopSide = C.shopSalesCompare('2026-11-01', '2026-11-30', sides.shopSales, sides.shopAds);
ok('★ ร้านค้า: ได้รับ 8,000 − ต้นทุน 3,000 − ค่าแอดร้าน (1,000 + Facebook 100) = 3,900 ไม่มีค่าแอดนายหน้าปน',
  shopSide.totals.net === M('3900') && shopSide.totals.ad === M('1100'), fmt(shopSide.totals.net));

done();
