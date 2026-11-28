/* ===================================================================
   หน้าจอทั้งหมด — หนึ่งฟังก์ชันต่อหนึ่งหน้า คืนค่าเป็น HTML
   =================================================================== */

const pStart = () => STATE.period + '-01';
const pEnd   = () => endOfMonth(STATE.period + '-01');
const yStart = () => STATE.period.slice(0, 4) + '-01-01';
const periodIsOpen = () => {
  const p = DB.periods.find((x) => x.code === STATE.period);
  return p && p.status === 'open';
};
const lockNote = () => (periodIsOpen() ? '' : ' — งวดนี้ปิดแล้ว สร้างเอกสารใหม่ไม่ได้');

function kpi(list) {
  return '<div class="kpis">' + list.map(function (k) {
    return '<div class="kpi' + (k.tone ? ' ' + k.tone : '') + (k.act ? ' clickable" data-act="' + k.act : '') + '">'
      + '<div class="kpi-l">' + esc(k.label) + '</div>'
      + '<div class="kpi-v">' + esc(k.value) + '</div>'
      + (k.sub ? '<div class="kpi-s">' + esc(k.sub) + '</div>' : '') + '</div>';
  }).join('') + '</div>';
}
const searchBox = (ph) =>
  '<label class="search-w">' + icon('search') + '<input class="search" id="q" placeholder="' + esc(ph || 'ค้นหา…')
  + '" value="' + esc(STATE.filter) + '" aria-label="' + esc(ph || 'ค้นหา') + '"></label>';
const hit = (s) => !STATE.filter || String(s).toLowerCase().indexOf(STATE.filter.toLowerCase()) >= 0;

/* บรรทัดของงบการเงิน (ใช้ทั้งงบดุลและงบกำไรขาดทุน) */
function fsRows(lines, ctx) {
  let h = '<div class="scroll"><table class="fs"><tbody>';
  lines.forEach(function (L) {
    if (L.k === 'd' && L.value === 0) return;   // งบการเงินไม่แสดงบรรทัดที่ไม่มียอด
    if (L.k === 'sp') { h += '<tr class="sp"><td colspan="3"></td></tr>'; return; }
    if (L.k === 'h')  { h += '<tr class="fs-h"><td colspan="3">' + esc(L.label) + '</td></tr>'; return; }
    if (L.k === 'h2') { h += '<tr class="fs-h2"><td colspan="3">' + esc(L.label) + '</td></tr>'; return; }
    const cls = L.k === 't' ? 'fs-t' : L.k === 's' ? 'fs-s' : '';
    /* บรรทัดที่มาจากบัญชีโดยตรง คลิกแล้วเห็นว่ามาจากบัญชีอะไรบ้าง */
    const peek = ctx && L.k === 'd' && L.sub ? ' peekable" data-act="' + peekAct({ kind:'subs', subs: L.sub, sign: L.sign,
      plNet: L.plNet, from: ctx.from, to: ctx.to, expect: L.value, label: L.label }) : '';
    h += '<tr class="' + cls + peek + '"><td>' + esc(L.label) + '</td>'
      + '<td class="ctr dim">' + (L.note ? String(L.note) : '') + '</td>'
      + '<td class="num' + (L.value < 0 ? ' neg' : '') + '">' + fmt(L.value) + '</td></tr>';
  });
  return h + '</tbody></table></div>';
}

/* ===================================================================
   บริบทของหน้า — หน้านี้ใช้ทำอะไร ลงบัญชีอย่างไร และอยู่ตรงไหนของวงจรเอกสาร
   ให้คนที่ไม่ได้จบบัญชีก็เข้าใจว่ากดแล้วตัวเลขไปลงที่ไหน
   =================================================================== */
const NOJE = (why) => [['none', why]];
const PAGE_INFO = {
  close:        { d:'ตรวจรายการก่อนปิดให้ผ่านครบแล้วจึงปิดงวด — งวดที่ปิดแล้วลงรายการย้อนหลังไม่ได้ (พ.ร.บ.การบัญชี ม.20)' },
  quotations:   { d:'เสนอราคาให้ลูกค้า ยืนราคา 30 วัน อนุมัติแล้วกดป้ายสถานะเพื่อสร้างใบสั่งขาย ใบวางบิล/ใบแจ้งหนี้ ใบกำกับภาษี หรือขายเงินสด — ข้อมูลตามไปครบ', je: NOJE('ยังไม่ลงบัญชี') },
  salesorders:  { d:'ยืนยันคำสั่งซื้อของลูกค้า แปลงเป็นใบกำกับภาษีเมื่อส่งมอบสินค้าหรือบริการ', je: NOJE('ยังไม่ลงบัญชี') },
  invoices:     { d:'ขายเชื่อ ออกครบตามมาตรา 86/4 ระบบตัดสต๊อกและต้นทุนขายให้เอง · ใบใหม่รอดำเนินการ (แก้ไขได้) จนกดส่งให้ลูกค้า · ออกพร้อมรับเงินได้',
                  je: [['dr','ลูกหนี้การค้า'], ['cr','รายได้จากการขาย · ภาษีขาย']], book:'สมุดรายวันขาย' },
  cashsales:    { d:'ขายปลีกหน้าร้าน รับเงินทันที ออกใบกำกับภาษีอย่างย่อ (ม.86/6) ไม่ต้องมีข้อมูลผู้ซื้อ — ตัดสต๊อกและเข้ารายงานภาษีขายให้เอง',
                  je: [['dr','เงินสด / เงินฝากธนาคาร'], ['cr','รายได้ · ภาษีขาย']], book:'สมุดรายวันรับ' },
  billingnotes: { d:'ใบวางบิล/ใบแจ้งหนี้ก่อนออกใบกำกับภาษี (เปิดบิลเป็นใบกำกับเมื่อพร้อม) หรือรวบใบกำกับที่ค้างของลูกค้ารายเดียวไปวางเก็บเงินครั้งเดียว', je: NOJE('ไม่ลงบัญชี — ตัวเลขเข้าบัญชีตอนออกใบกำกับหรือรับชำระ') },
  receipts:     { d:'รับชำระหนี้จากลูกค้า ต้องอ้างใบกำกับเสมอ ภาษีที่ลูกค้าหักไว้เก็บเป็นเครดิตภาษีปลายปี',
                  je: [['dr','เงินฝากธนาคาร · ภาษีถูกหัก ณ ที่จ่าย'], ['cr','ลูกหนี้การค้า']], book:'สมุดรายวันรับ' },
  creditnotes:  { d:'ลดหนี้ตามมาตรา 86/10 — รับคืนสินค้า ลดราคา หรือคิดเงินเกิน ต้องอ้างใบกำกับเดิม',
                  je: [['dr','รับคืนสินค้าและส่วนลด · ภาษีขาย'], ['cr','ลูกหนี้การค้า']], book:'สมุดรายวันขาย' },
  debitnotes:   { d:'เพิ่มหนี้ตามมาตรา 86/9 — เก็บเงินต่ำกว่าที่ควร ห้ามออกใบกำกับใหม่ทับ',
                  je: [['dr','ลูกหนี้การค้า'], ['cr','รายได้จากการขาย · ภาษีขาย']], book:'สมุดรายวันขาย' },
  purchaseorders:{ d:'สั่งซื้อจากผู้ขาย ยังไม่ก่อหนี้ — ของมาแล้วออกใบรับสินค้า ใบกำกับมาแล้วตั้งหนี้', je: NOJE('ยังไม่ลงบัญชี') },
  goodsreceipts:{ d:'รับของเข้าคลังก่อนใบกำกับจากผู้ขายมาถึง ยอดพักไว้จนกว่าจะตั้งหนี้',
                  je: [['dr','สินค้าคงเหลือ'], ['cr','พักรับสินค้า']], book:'สมุดรายวันซื้อ' },
  bills:        { d:'ตั้งหนี้เมื่อได้รับใบกำกับภาษีซื้อ ระบบกันเลขใบกำกับซ้ำและแยกภาษีซื้อต้องห้ามให้',
                  je: [['dr','ค่าใช้จ่าย/สินค้า · ภาษีซื้อ'], ['cr','เจ้าหนี้การค้า']], book:'สมุดรายวันซื้อ' },
  payments:     { d:'จ่ายชำระเจ้าหนี้ หักภาษี ณ ที่จ่ายและออก 50 ทวิ ให้อัตโนมัติ',
                  je: [['dr','เจ้าหนี้การค้า'], ['cr','เงินฝากธนาคาร · ภาษีหัก ณ ที่จ่ายค้างนำส่ง']], book:'สมุดรายวันจ่าย' },
  expenses:     { d:'ค่าใช้จ่ายที่จ่ายทันที ถ้ามีหัก ณ ที่จ่าย ระบบออก 50 ทวิ ให้ในแถบหัก ณ ที่จ่ายเอง',
                  je: [['dr','ค่าใช้จ่าย · ภาษีซื้อ'], ['cr','เงินฝากธนาคาร · ภาษีหัก ณ ที่จ่ายค้างนำส่ง']], book:'สมุดรายวันจ่าย' },
  whtcert:      { d:'หนังสือรับรอง 50 ทวิ ทุกฉบับผูกกับการจ่ายเงินจริง ยื่นรวมในแบบ ภ.ง.ด.3/53 ภายในวันที่ 7 ของเดือนถัดไป',
                  je: NOJE('ลงบัญชีพร้อมรายการจ่ายเงิน') },
  paymentprep:  { d:'รวบเจ้าหนี้ที่ถึงกำหนดเป็นรอบจ่าย จัดทำ → อนุมัติ → จ่าย', je: NOJE('ลงบัญชีตอนกดจ่าย') },
  cashflow:     { d:'เงินสดเข้าออกของงวด แยกกิจกรรมดำเนินงาน ลงทุน และจัดหาเงิน (วิธีทางตรง)' },
  jgeneral:     { d:'รายการที่ไม่มีเงินเข้าออก — ปรับปรุง ตั้งค้างจ่าย ค่าเสื่อม เงินเดือน กลับรายการ', book:'JV' },
  jpurchase:    { d:'ซื้อเงินเชื่อ — ใบรับสินค้าและตั้งหนี้ผู้ขายลงเล่มนี้ให้เอง', book:'PU' },
  jsales:       { d:'ขายเงินเชื่อ — ใบกำกับภาษี ใบลดหนี้ ใบเพิ่มหนี้ลงเล่มนี้ให้เอง', book:'SA' },
  jpayment:     { d:'ทุกรายการที่มีเงินออก — ใบสำคัญจ่าย ค่าใช้จ่าย ใบเตรียมจ่าย นำส่งภาษี', book:'PY' },
  jreceipt:     { d:'ทุกรายการที่มีเงินเข้า — ใบเสร็จรับเงินลงเล่มนี้ให้เอง', book:'RV' },
  coa:          { d:'ผังบัญชี 5 หมวด: สินทรัพย์ หนี้สิน ส่วนของผู้ถือหุ้น รายได้ ค่าใช้จ่าย — คลิกบัญชีเพื่อดูบัญชีแยกประเภท' },
  pp30:         { d:'ภาษีขายหักภาษีซื้อของเดือน ยื่นภายในวันที่ 15 ของเดือนถัดไป (ยื่นออนไลน์ขยายถึงวันที่ 23)',
                  je: [['dr','ภาษีขาย'], ['cr','ภาษีซื้อ · ภาษีมูลค่าเพิ่มค้างชำระ']], book:'สมุดรายวันทั่วไป' },
  pnd:          { d:'นำส่งภาษีที่หักไว้ ภายในวันที่ 7 ของเดือนถัดไป (ยื่นออนไลน์ถึงวันที่ 15) — รายการ e-Withholding กันออกให้แล้ว',
                  je: [['dr','ภาษีหัก ณ ที่จ่ายค้างนำส่ง'], ['cr','เงินฝากธนาคาร']], book:'สมุดรายวันจ่าย' },
  taxcal:       { d:'กำหนดยื่นแบบภาษีทุกฉบับของงวดนี้ ทั้งแบบกระดาษและยื่นผ่านอินเทอร์เน็ต' },
  customers:    { d:'ทะเบียนลูกหนี้ — ชื่อ ที่อยู่ เลขผู้เสียภาษี และสาขา ถูกคัดลอกลงใบกำกับทุกใบ ณ วันที่ออก' },
  vendors:      { d:'ทะเบียนเจ้าหนี้ — ประเภทผู้รับเงินกำหนดว่ายื่น ภ.ง.ด.3 หรือ 53 และประเภทเงินได้ที่ต้องหัก' },
  items:        { d:'ทะเบียนสินค้า ราคาทุนถัวเฉลี่ยถ่วงน้ำหนัก — สต๊อกเปลี่ยนจากเอกสารซื้อขายและใบปรับปรุงสินค้าเท่านั้น' },
  stockadj:     { d:'งานสต๊อกที่ไม่มีเอกสารซื้อขาย: ตั้งยอดยกมา ตรวจนับปรับยอด ตัดจำหน่ายของเสีย เบิกไปใช้เอง',
                  je: [['dr','ผลขาดทุนจากสินค้า / ค่าใช้จ่าย'], ['cr','สินค้าคงเหลือ']], book:'สมุดรายวันทั่วไป' },
  stockcard:    { d:'บัญชีคุมสินค้ารายตัว ยกมา รับ จ่าย คงเหลือ ทั้งจำนวนและมูลค่า (รายงานสินค้าและวัตถุดิบ ม.87(3)) — มูลค่ารวมต้องเท่าบัญชีสินค้าคงเหลือ' },
  stockmoves:   { d:'รับเข้าและจ่ายออกของสินค้าทุกรายการ พร้อมต้นทุนและยอดคงเหลือ' },
  assets:       { d:'ทะเบียนทรัพย์สินถาวร ราคาทุน ค่าเสื่อมสะสมทางบัญชีและทางภาษี' },
  deprec:       { d:'ค่าเสื่อมราคาประจำงวด คิดทางบัญชีตามอายุใช้งาน และทางภาษีตาม พ.ร.ฎ.145',
                  je: [['dr','ค่าเสื่อมราคา'], ['cr','ค่าเสื่อมราคาสะสม']], book:'สมุดรายวันทั่วไป' },
  payroll:      { d:'เงินเดือน ภาษี ภ.ง.ด.1 ประกันสังคม และกองทุนสำรองเลี้ยงชีพ ของงวด',
                  je: [['dr','เงินเดือน · ประกันสังคมส่วนนายจ้าง'], ['cr','เงินฝากธนาคาร · ภาษีและเงินสมทบค้างนำส่ง']], book:'สมุดรายวันทั่วไป' },
  employees:    { d:'ทะเบียนพนักงาน ใช้คำนวณภาษีเงินได้ ประกันสังคม และกองทุนสำรองเลี้ยงชีพ' },
  bs:           { d:'สินทรัพย์ = หนี้สิน + ส่วนของผู้ถือหุ้น ณ วันสิ้นงวด จัดรูปแบบตาม TFRS for NPAEs' },
  pl:           { d:'รายได้หักค่าใช้จ่ายของงวด พร้อมคอลัมน์สะสมตั้งแต่ต้นรอบบัญชี' },
  equity:       { d:'ทุน สำรองตามกฎหมาย และกำไรสะสม ตั้งแต่ต้นรอบบัญชีถึงสิ้นงวด — ยอดปลายงวดต้องตรงกับงบแสดงฐานะการเงิน' },
  journals:     { d:'ใบสำคัญทุกเล่มเรียงรวมกัน — บันทึกเองได้ที่เมนูบัญชี → สมุดรายวันแต่ละเล่ม' },
  ledger:       { d:'ความเคลื่อนไหวรายบัญชีพร้อมยอดยกมาและยอดคงเหลือสะสม' },
  tb:           { d:'ยอดทุกบัญชีของงวด เดบิตรวมต้องเท่ากับเครดิตรวม — คลิกบรรทัดเพื่อเจาะดูบัญชีแยกประเภท' },
  ar:           { d:'ลูกหนี้คงค้างแยกตามอายุหนี้ ยอดรวมต้องเท่ากับบัญชีคุมลูกหนี้' },
  ap:           { d:'เจ้าหนี้คงค้างแยกตามอายุหนี้ ยอดรวมต้องเท่ากับบัญชีคุมเจ้าหนี้' },
  vatout:       { d:'รายงานภาษีขายตามประกาศอธิบดีฯ ใบลดหนี้แสดงเป็นยอดติดลบในเดือนที่ออก' },
  vatin:        { d:'รายงานภาษีซื้อ ภาษีซื้อต้องห้ามแยกออกไม่นำไปหักในแบบ ภ.พ.30' },
  settings:     { d:'ข้อมูลผู้ประกอบการที่พิมพ์ลงเอกสารทุกใบ — ต้องครบตามมาตรา 86/4 ก่อนออกใบกำกับภาษี' },
};

/* วงจรเอกสาร — ลำดับที่เอกสารเกิดจริง คลิกไปหน้านั้นได้ */
const FLOWS = {
  sale:  { l:'วงจรขาย', steps:['quotations', 'salesorders', 'invoices', 'billingnotes', 'receipts'], alt:['creditnotes', 'debitnotes'] },
  buy:   { l:'วงจรซื้อ', steps:['purchaseorders', 'goodsreceipts', 'bills', 'paymentprep', 'payments'] },
  exp:   { l:'ค่าใช้จ่าย', steps:['expenses', 'whtcert', 'pnd'] },
  book:  { l:'สมุดรายวัน', steps:['jgeneral', 'jpurchase', 'jsales', 'jpayment', 'jreceipt'] },
  close: { l:'งานปิดงวด', steps:['bank', 'deprec', 'payroll', 'pp30', 'pnd', 'close'] },
  fs:    { l:'งบการเงิน', steps:['tb', 'bs', 'pl', 'equity', 'cashflow'] },
  stock: { l:'สต๊อก', steps:['items', 'stockadj', 'stockcard', 'stockmoves'] },
};
const FLOW_OF = {
  quotations:'sale', salesorders:'sale', invoices:'sale', billingnotes:'sale', receipts:'sale', creditnotes:'sale', debitnotes:'sale',
  purchaseorders:'buy', goodsreceipts:'buy', bills:'buy', paymentprep:'buy', payments:'buy',
  expenses:'exp', whtcert:'exp',
  jgeneral:'book', jpurchase:'book', jsales:'book', jpayment:'book', jreceipt:'book',
  bank:'close', deprec:'close', payroll:'close', pp30:'close', pnd:'close', close:'close',
  tb:'fs', bs:'fs', pl:'fs', equity:'fs', cashflow:'fs',
  items:'stock', stockadj:'stock', stockcard:'stock', stockmoves:'stock',
};

/** ตัวเลขเล็ก ๆ บนแต่ละขั้น — งานที่ยังค้าง หรือเครื่องหมายว่าทำแล้ว */
function flowCount(sc) {
  const per = (k) => (DB.docs[k] || []).filter((d) => periodOf(d.date) === STATE.period).length;
  const live = (k) => (DB.docs[k] || []).filter((d) => tradeDocStatus(k, d) === 'issued').length;
  const done = (ok) => (ok ? '✓' : '!');
  switch (sc) {
    case 'quotations': return live('quotation');
    case 'salesorders': return live('salesOrder');
    case 'purchaseorders': return live('purchaseOrder');
    case 'invoices': return DB.docs.invoice.filter((d) => d.status !== 'void' && invOutstanding(d) > 0).length;
    case 'billingnotes': return DB.docs.billingNote.filter((b) => ['issued', 'partially_paid'].indexOf(billingNoteStatus(b)) >= 0).length;
    case 'receipts': return per('receipt');
    case 'creditnotes': return per('creditNote');
    case 'debitnotes': return per('debitNote');
    case 'goodsreceipts': return DB.docs.goodsReceipt.filter((g) => g.status === 'received').length;
    case 'bills': return DB.docs.bill.filter((b) => billOutstanding(b) > 0).length;
    case 'paymentprep': return DB.docs.paymentBatch.filter(paymentBatchActive).length;
    case 'payments': return per('payment');
    case 'expenses': return per('expense');
    case 'whtcert': return per('whtCert');
    case 'bank': return done(bankCloseItem(STATE.period).ok);
    case 'deprec': return done(DB.docs.depreciation.some((d) => d.period === STATE.period && d.status !== 'void'));
    case 'payroll': return done(DB.docs.payRun.some((r) => r.period === STATE.period && r.status !== 'void'));
    case 'pp30': return done(DB.docs.filing.some((f) => f.form === 'PP30' && f.period === STATE.period));
    case 'pnd': {
      const need = ['PND1', 'PND3', 'PND53'].filter((f) => DB.taxTx.some((t) => t.kind === 'wht'
        && t.period === STATE.period && t.form === f && t.channel === 'manual' && !t.void));
      return done(need.every((f) => DB.docs.filing.some((x) => x.form === f && x.period === STATE.period)));
    }
    case 'close': { const p = DB.periods.find((x) => x.code === STATE.period); return done(p && p.status === 'closed'); }
    default: return '';
  }
}

function pageContext(screen) {
  const info = PAGE_INFO[screen];
  const flow = FLOWS[FLOW_OF[screen]];
  if (!info && !flow) return '';
  const label = (sc) => { const w = navWhere(sc); return w ? w.item[1] : sc; };
  const step = (sc) => {
    let n = '';
    try { n = flowCount(sc); } catch (e) { n = ''; }
    return '<li><a href="#" data-act="go:' + sc + '"' + (sc === screen ? ' class="on" aria-current="step"' : '') + '>'
      + esc(label(sc)) + (n !== '' && n !== 0 ? '<span class="n">' + esc(String(n)) + '</span>' : '') + '</a></li>';
  };
  let h = '<div class="ctx">';
  if (flow) {
    h += '<ol class="flow" aria-label="' + esc(flow.l) + '"><li class="flow-l">' + esc(flow.l) + '</li>'
      + flow.steps.map(step).join('')
      + (flow.alt ? flow.alt.map((sc) => step(sc).replace('<li>', '<li class="alt">')).join('') : '')
      + '</ol>';
  }
  if (info) {
    const book = info.book && info.book.length > 3 ? '<span class="je-book">' + esc(info.book) + '</span>' : '';
    h += '<div class="ctx-row"><div class="ctx-d">' + esc(info.d) + '</div>'
      + (info.je ? '<div class="je-chips" aria-label="ผลทางบัญชี">' + info.je.map((j) =>
          '<span class="je-chip ' + j[0] + '"><b>' + (j[0] === 'dr' ? 'Dr' : j[0] === 'cr' ? 'Cr' : '—') + '</b>'
          + esc(j[1]) + '</span>').join('') + book + '</div>' : '')
      + '</div>';
  }
  return h + '</div>';
}

/* ===================================================================
   ภาพรวม
   =================================================================== */
function scDashboard() {
  const to = pEnd(), from = pStart();
  const mo  = incomeStatement(from, to);
  const ytd = incomeStatement(yStart(), to);
  const bs  = balanceSheet(to);
  const cash = balBySub(CASH_SUB, to);
  const ar = aging('ar', to), ap = aging('ap', to);
  const overdue = ar.totals.b30 + ar.totals.b60 + ar.totals.b90 + ar.totals.over;
  const chk = closeChecklist(STATE.period);
  const todo = chk.items.filter((i) => !i.ok);
  const rec = reconciliationChecks(to);
  const S12 = monthlySeries();
  const prev = S12.length > 1 ? S12[S12.length - 2] : null;
  const cur = S12[S12.length - 1] || { revenue:0, expense:0, net:0, cash:0, ar:0 };

  const delta = (now, was, invert) => {
    if (was === null || was === undefined) return '';
    const d = now - was;
    if (d === 0) return 'เท่ากับเดือนก่อน';
    const up = d > 0;
    const good = invert ? !up : up;
    return '<span class="' + (good ? 'up' : 'down') + '">' + (up ? '▲' : '▼') + ' ' + fmt(Math.abs(d), 0)
      + '</span> จากเดือนก่อน';
  };

  const tiles = [
    { label:'รายได้เดือนนี้', icon:'trend', act:'go:pl', value: fmt(cur.revenue), spark: S12.map((r) => r.revenue),
      sub: prev ? delta(cur.revenue, prev.revenue) : 'เดือนแรกของรอบบัญชี' },
    { label:'กำไรสุทธิเดือนนี้', icon:'chart', act:'go:pl', value: fmt(cur.net), tone: cur.net < 0 ? 'bad' : 'good',
      spark: S12.map((r) => r.net),
      sub:'อัตรากำไร ' + (cur.revenue ? (cur.net / cur.revenue * 100).toFixed(1) : '0.0') + '% · สะสม ' + fmt(ytd.net, 0) + ' บาท' },
    { label:'เงินสดและเงินฝาก', icon:'cash', value: fmt(cash), act:'go:cashflow', spark: S12.map((r) => r.cash),
      sub: prev ? delta(cash, prev.cash) : 'ณ ' + thDate(to) },
    { label:'ลูกหนี้คงค้าง', icon:'sale', value: fmt(ar.totals.total), act:'go:ar', tone: overdue > 0 ? 'warn' : '',
      spark: S12.map((r) => r.ar),
      sub: overdue > 0 ? 'เกินกำหนดชำระ ' + fmt(overdue, 0) : 'ไม่มีรายการเกินกำหนด' },
    { label:'เจ้าหนี้คงค้าง', icon:'buy', value: fmt(ap.totals.total), act:'go:ap', spark: S12.map((r) => r.ap),
      sub: prev ? delta(ap.totals.total, prev.ap, true) : 'ตามเทอมที่ตกลงกับผู้ขาย' },
    { label:'สินทรัพย์รวม', icon:'asset', value: fmt(bs.assets), act:'go:bs', spark: S12.map((r) => r.assets),
      sub: bs.diff === 0 ? 'งบสมดุล · หนี้สิน ' + fmt(bs.liabilities, 0) + ' บาท' : 'ผลต่าง ' + fmt(bs.diff) },
  ];

  const actMap = {
    depreciation: ['run:deprec', 'ตั้งค่าเสื่อมราคา'],
    payroll: ['run:payroll', 'ทำเงินเดือน'],
    vat: ['go:pp30', 'ไปหน้า ภ.พ.30'],
    bank: ['go:bank', 'ไปกระทบยอด'],
    openitems: ['go:openitems', 'ตั้งยอดยกมารายใบ'],
    stockadj: ['go:stockadj', 'ตั้งยอดสินค้ายกมา'],
    invadjust: ['run:invadjust', 'ปรับปรุงสินค้าปลายงวด'],
  };

  const AGE = [
    { label:'ยังไม่ครบกำหนด', value: ar.totals.notDue, color:'--s1' },
    { label:'เกินกำหนด 1–30 วัน', value: ar.totals.b30, color:'--c-warn' },
    { label:'เกินกำหนด 31–60 วัน', value: ar.totals.b60, color:'--c-warn' },
    { label:'เกินกำหนด 61–90 วัน', value: ar.totals.b90, color:'--c-neg' },
    { label:'เกินกำหนดเกิน 90 วัน', value: ar.totals.over, color:'--c-neg' },
  ].filter((r) => r.value > 0);

  const revTable = tbl({
    cols:[{t:'เดือน'},{t:'รายได้รวม',a:'r'},{t:'ค่าใช้จ่ายรวม',a:'r'},{t:'กำไรสุทธิ',a:'r'},{t:'อัตรากำไร',a:'r'}],
    rows: S12.map((r) => [thPeriod(r.code), {n:r.revenue}, {n:r.expense}, {n:r.net},
      {c: r.revenue ? (r.net / r.revenue * 100).toFixed(1) + '%' : '—'}]),
    foot: ['รวม', {n:S12.reduce((s,r)=>s+r.revenue,0)}, {n:S12.reduce((s,r)=>s+r.expense,0)},
      {n:S12.reduce((s,r)=>s+r.net,0)}, ''],
  });

  const demoBanner = DB.isDemo
    ? '<section class="demo-note"><div><b>ตัวเลขทั้งหมดในหน้านี้เป็นข้อมูลตัวอย่าง</b>'
      + '<div>ระบบสร้างบริษัทสมมุติ ' + esc(DB.company.name) + ' ที่เดินมา 7 เดือนไว้ให้ลองกดใช้ทุกปุ่ม '
      + 'ไม่ใช่ข้อมูลจริงของคุณ พร้อมใช้งานจริงเมื่อไหร่ให้ล้างทิ้งแล้วเริ่มจากบริษัทเปล่า</div></div>'
      + '<span class="grow"></span>'
      + btn('blank:new', 'เริ่มจากบริษัทเปล่า', 'primary')
      + btn('go:import', 'นำเข้าข้อมูลเดิม')
      + '</section>'
    : '';

  /* สิ่งที่ต้องตามวันนี้ — เงินที่ต้องเก็บ เงินที่ต้องจ่าย และเอกสารที่ค้างกลางทาง */
  const in7 = addDays(TODAY, 7);
  const overdueInv = DB.docs.invoice.filter((d) => d.status !== 'void' && invOutstanding(d) > 0 && d.due < TODAY);
  const dueBills = DB.docs.bill.filter((b) => billOutstanding(b) > 0 && b.due <= in7);
  const pbPending = DB.docs.paymentBatch.filter((b) => b.status === 'pending_approval');
  const pbApproved = DB.docs.paymentBatch.filter((b) => b.status === 'approved');
  const grnWait = DB.docs.goodsReceipt.filter((g) => g.status === 'received');
  const bnLate = DB.docs.billingNote.filter((b) => ['issued', 'partially_paid'].indexOf(billingNoteStatus(b)) >= 0 && b.dueDate < TODAY);
  const sumOf = (list, f) => list.reduce((x, d) => x + f(d), 0);
  const follow = [
    overdueInv.length && { tone:'bad', t:'ลูกหนี้เกินกำหนดชำระ ' + overdueInv.length + ' ใบ',
      d:'รวม ' + fmt(sumOf(overdueInv, invOutstanding)) + ' บาท', act:['go:ar', 'ดูอายุลูกหนี้'] },
    bnLate.length && { tone:'bad', t:'ใบวางบิลเลยวันนัดชำระ ' + bnLate.length + ' ใบ',
      d:'ตามเก็บเงินกับลูกค้า', act:['go:billingnotes', 'ดูใบวางบิล'] },
    pbPending.length && { tone:'warn', t:'ใบเตรียมจ่ายรออนุมัติ ' + pbPending.length + ' ใบ',
      d:'เงินที่ต้องเตรียม ' + fmt(sumOf(pbPending, (b) => b.net)) + ' บาท', act:['go:paymentprep', 'ไปอนุมัติ'] },
    pbApproved.length && { tone:'warn', t:'อนุมัติแล้วรอจ่าย ' + pbApproved.length + ' ใบ',
      d:'เงินที่ต้องเตรียม ' + fmt(sumOf(pbApproved, (b) => b.net)) + ' บาท', act:['go:paymentprep', 'ไปจ่าย'] },
    dueBills.length && { tone:'warn', t:'เจ้าหนี้ครบกำหนดภายใน 7 วัน ' + dueBills.length + ' ราย',
      d:'รวม ' + fmt(sumOf(dueBills, billOutstanding)) + ' บาท', act:['go:paymentprep', 'จัดทำใบเตรียมจ่าย'] },
    grnWait.length && { tone:'warn', t:'รับสินค้าแล้วรอใบกำกับจากผู้ขาย ' + grnWait.length + ' ใบ',
      d:'ยอดพักรับสินค้า ' + fmt(sumOf(grnWait, (g) => g.total)) + ' บาท', act:['go:goodsreceipts', 'ดูใบรับสินค้า'] },
  ].filter(Boolean);

  const li = (tone, t, d, a) => '<li><span class="dot ' + tone + '"></span><div><b>' + esc(t) + '</b>'
    + '<div class="dim">' + esc(d) + '</div></div><span class="grow"></span>' + (a ? btn(a[0], a[1]) : '') + '</li>';
  const todoCard = '<section class="card"><div class="card-h"><div><h2>สิ่งที่ต้องทำ</h2>'
    + '<div class="card-sub">' + thPeriod(STATE.period) + ' — ติดตามเงิน ' + follow.length + ' เรื่อง · งานปิดงวด '
    + (todo.length ? todo.length + ' รายการ' : 'เคลียร์ครบแล้ว') + '</div></div></div>'
    + (follow.length ? '<div class="sub-h">ติดตามเงินเข้าออก</div><ul class="todo">'
        + follow.map((f) => li(f.tone, f.t, f.d, f.act)).join('') + '</ul>' : '')
    + '<div class="sub-h">งานปิดงวด</div>'
    + (todo.length
        ? '<ul class="todo">' + todo.map(function (i) {
            const a = i.action && actMap[i.action];
            return li(i.blocking ? 'bad' : 'warn', i.label,
              i.detail + (i.blocking ? ' · ปิดงวดไม่ได้จนกว่าจะเคลียร์' : ' · ไม่บล็อกการปิดงวด'), a);
          }).join('') + '</ul>'
        : '<div class="empty">ทุกอย่างเรียบร้อย พร้อมปิดงวด<div style="margin-top:12px">' + btn('go:close', 'ไปหน้าปิดงวด') + '</div></div>')
    + '</section>';

  const hello = '<div class="hello"><div><h1>ภาพรวม ' + esc(thPeriod(STATE.period)) + '</h1>'
    + '<div class="dim">ข้อมูล ณ ' + thDate(to) + ' · '
    + (todo.length ? 'เหลืองานก่อนปิดงวด ' + todo.length + ' รายการ' : 'พร้อมปิดงวด') + '</div></div>'
    + '<span class="grow"></span><div class="quick">'
    + btn('new:invoice', '+ ออกใบกำกับภาษี') + btn('new:receipt', '+ รับชำระ')
    + btn('new:expense', '+ บันทึกค่าใช้จ่าย') + btn('cmdk', 'ค้นหา…')
    + '</div></div>';

  /* ภาพรวมงวด — การ์ดตัวเลขแยกใบ กดแล้วไปรายงานนั้น (design.md) ตัวเลขเป็นพระเอก ไม่มีไอคอนประดับ */
  return demoBanner + hello + '<div class="kpis dash">' + tiles.map(function (k) {
      return '<div class="kpi' + (k.tone ? ' ' + k.tone : '') + (k.act ? ' clickable" data-act="' + k.act : '') + '">'
        + '<div class="kpi-l">' + esc(k.label) + '</div>'
        + '<div class="kpi-v">' + esc(k.value) + '</div>'
        + '<div class="kpi-s">' + (k.sub || '') + '</div>'
        + (k.spark ? sparkline(k.spark) : '') + '</div>';
    }).join('') + '</div>'
  + '<div class="dash-2">' + todoCard
  + card({ title:'ตรวจยอดคุมอัตโนมัติ', sub:'ระบบตรวจให้ทุกครั้งที่มีรายการเปลี่ยน · ' + (rec.allPassed ? 'ตรงกันทุกข้อ' : 'มีข้อที่ไม่ตรง'),
      body:'<ul class="checks">' + rec.checks.map((c) =>
        '<li><span class="dot ' + (c.ok ? 'good' : 'bad') + '"></span>' + esc(c.label)
        + '<span class="grow"></span><span class="' + (c.ok ? 'st paid' : 'st late') + '">'
        + (c.ok ? 'ตรงกัน' : 'ต่าง ' + fmt(c.control - c.sub)) + '</span></li>').join('') + '</ul>' })
  + '</div>'
  + '<div class="dash-2">'
  + card({ title:'รายได้และค่าใช้จ่ายรายเดือน',
      sub:'รอบบัญชี ' + DB.company.fiscalYear + ' ถึง ' + thPeriod(STATE.period),
      actions: chip('view:chart', 'กราฟ', STATE.dashView !== 'table')
             + chip('view:table', 'ตาราง', STATE.dashView === 'table'),
      body: STATE.dashView === 'table' ? revTable
        : chartGrouped(S12, [
            { key:'revenue', name:'รายได้รวม', color:'--s1' },
            { key:'expense', name:'ค่าใช้จ่ายรวม', color:'--s2' },
          ], 'หน่วย: ล้านบาท'),
      foot:'ระยะห่างระหว่างสองแท่งในแต่ละเดือนคือกำไรสุทธิของเดือนนั้น' })
  + card({ title:'เงินสดและเงินฝากปลายเดือน', sub:'รวมเงินสดย่อย บัญชีกระแสรายวัน และบัญชีออมทรัพย์',
      body: chartLine(S12, 'cash', 'เงินสดคงเหลือ', 'หน่วย: ล้านบาท'),
      foot:'ตัวเลขดึงจากบัญชีแยกประเภทโดยตรง ไม่ได้กรอกซ้ำ' })
  + '</div>'
  + '<div class="dash-2">'
  + card({ title:'ค่าใช้จ่ายสูงสุดของงวด', sub: thPeriod(STATE.period),
      body: chartBarsH(topExpenses(from, to, 6), 'หน่วย: บาท'),
      foot:'คลิกหัวข้อในผังบัญชีเพื่อเจาะดูรายการที่ประกอบเป็นยอดนี้' })
  + card({ title:'ลูกหนี้แยกตามอายุหนี้', sub:'ณ ' + thDate(to) + ' · รวม ' + fmt(ar.totals.total) + ' บาท',
      actions: btn('go:ar', 'ดูรายลูกค้า'),
      body: AGE.length ? chartBarsH(AGE, 'หน่วย: บาท') : '<div class="empty">ไม่มียอดลูกหนี้คงค้าง</div>',
      foot: overdue > 0
        ? 'เกินกำหนดชำระรวม ' + fmt(overdue) + ' บาท คิดเป็น '
          + (ar.totals.total ? (overdue / ar.totals.total * 100).toFixed(1) : '0') + '% ของลูกหนี้ทั้งหมด'
        : 'ลูกหนี้ทั้งหมดยังอยู่ในกำหนดชำระ' })
  + '</div>'
  + card({ title:'รายการบัญชีล่าสุด', sub:'ทุกใบสำคัญที่ระบบสร้างจากเอกสาร',
      actions: btn('go:journals', 'ดูสมุดรายวันทั้งหมด'),
      body: tbl({
        cols:[{t:'เลขที่'},{t:'วันที่'},{t:'สมุด'},{t:'คำอธิบาย'},{t:'ยอด',a:'r'},{t:'สถานะ'}],
        rows: DB.entries.slice().reverse().slice(0, 10).map((e) =>
          [{mono:e.no}, thDateNum(e.date), JOURNAL_BOOKS[journalOf(e)].label.replace('สมุดรายวัน', ''),
           e.desc, {n:e.total}, statusPill(e.status)]),
        rowAttr: (r) => 'class="row-link" data-act="entry:' + r[0].mono + '"',
      }) });
}

/* ===================================================================
   ปิดงวดบัญชี
   =================================================================== */
function scClose() {
  const chk = closeChecklist(STATE.period);
  const p = DB.periods.find((x) => x.code === STATE.period);
  const actMap = {
    depreciation: ['run:deprec', 'ตั้งค่าเสื่อมราคาเดี๋ยวนี้'],
    payroll: ['run:payroll', 'ทำเงินเดือนเดี๋ยวนี้'],
    vat: ['run:pp30', 'ยื่น ภ.พ.30 เดี๋ยวนี้'],
    bank: ['go:bank', 'ไปหน้ากระทบยอด'],
    yearend: ['yearend:close', 'ปิดบัญชีสิ้นปีเดี๋ยวนี้'],
    openitems: ['go:openitems', 'ตั้งลูกหนี้/เจ้าหนี้ยกมารายใบ'],
    stockadj: ['go:stockadj', 'ตั้งยอดสินค้ายกมา'],
    invadjust: ['run:invadjust', 'ปรับปรุงสินค้าปลายงวดเดี๋ยวนี้'],
  };
  const rows = chk.items.map(function (i) {
    const a = i.action && actMap[i.action];
    return '<li><span class="dot ' + (i.ok ? 'good' : i.blocking ? 'bad' : 'warn') + '"></span>'
      + '<div><b>' + esc(i.label) + '</b><div class="dim">' + esc(i.detail) + '</div></div>'
      + '<span class="grow"></span>'
      + (i.ok ? '<span class="st paid">ผ่าน</span>' : (a ? btn(a[0], a[1], i.blocking ? 'primary' : '') : '<span class="st late">ยังไม่ผ่าน</span>'))
      + '</li>';
  }).join('');

  const closedList = DB.periods.filter((x) => x.status === 'closed');
  return card({
    title: 'ปิดงวดบัญชี ' + thPeriod(STATE.period),
    sub: p && p.status === 'closed' ? 'งวดนี้ปิดแล้ว — ลงรายการใหม่ไม่ได้' : 'ปิดงวดได้เมื่อรายการที่บล็อกผ่านครบ',
    actions: p && p.status === 'closed'
      ? btn('reopen:period', 'ขอเปิดงวดใหม่')
      : btn('close:period', 'ปิดงวดนี้', chk.canClose ? 'primary' : 'disabled'),
    body: '<ul class="todo big">' + rows + '</ul>',
    foot: p && p.status === 'closed'
      ? 'การเปิดงวดที่ปิดแล้วต้องระบุเหตุผล และระบบจะบันทึกไว้ในร่องรอยการตรวจสอบ'
      : (chk.canClose ? 'พร้อมปิดงวด — ตรวจครบทุกข้อแล้ว'
                      : 'ยังปิดไม่ได้: ' + chk.items.filter((i) => i.blocking && !i.ok).map((i) => i.label).join(' · ')),
  })
  + yearEndCard()
  + card({ title:'สถานะงวดทั้งปี', sub:'รอบบัญชี ' + DB.company.fiscalYear + ' · ' + DB.periods.length + ' งวด',
      /* เปิดปีถัดไปได้เมื่อเหลือไม่ถึงสามเดือนก่อนถึงงวดสุดท้าย หรืองวดสุดท้ายปิดไปแล้ว กันกดเปิดปีล่วงหน้าไปไกลโดยไม่ตั้งใจ */
      actions: btn('newyear', '+ เปิดงวดปีบัญชีถัดไป', (function () {
        const last = DB.periods.slice().sort((a, b) => a.start < b.start ? -1 : 1).pop();
        return last.start <= addDays(TODAY, 92) || last.status === 'closed' ? '' : 'disabled';
      })()),
      body: '<div class="periods">' + DB.periods.map((x) =>
        '<button class="pchip ' + x.status + (x.code === STATE.period ? ' on' : '') + '" data-act="period:' + x.code + '">'
        + esc(thPeriod(x.code)) + '<span>' + (x.status === 'closed' ? 'ปิดแล้ว' : 'เปิดอยู่') + '</span></button>').join('')
        + '</div>',
      foot: 'ปิดแล้ว ' + closedList.length + ' งวด จาก ' + DB.periods.length + ' งวด · ปิดงวดเรียงตามลำดับเดือน · '
        + 'เดือนสุดท้ายของปีต้องปิดบัญชีสิ้นปีก่อน (โอนกำไรขาดทุนเข้ากำไรสะสม) ปีถัดไปรายได้และค่าใช้จ่ายจะเริ่มที่ศูนย์' });
}

/** การ์ดปิดบัญชีสิ้นปี — ขึ้นเฉพาะเดือนสุดท้ายของปีบัญชี */
function yearEndCard() {
  const fy = fiscalYearOf(pEnd());
  if (!fy || !fy.complete || fy.periods[11].code !== STATE.period) return '';
  const ye = yearEndOf(fy);
  const left = yearEndOpen(fy);
  const is = incomeStatement(fy.start, fy.end);
  const open = periodIsOpen();
  return card({
    title:'ปิดบัญชีสิ้นปี ' + fy.label,
    sub: ye ? 'ปิดแล้วด้วยใบสำคัญ ' + ye.no + (left.length ? ' · มีรายการลงเพิ่มหลังปิด ' + left.length + ' บัญชี ต้องปิดใหม่' : '')
      : 'โอนรายได้และค่าใช้จ่ายทั้งปีเข้ากำไรสะสม ณ ' + thDate(fy.end),
    actions: (ye ? btn('entry:' + ye.no, 'ดูใบปิดบัญชี') + btn('yearend:reopen', 'ยกเลิกการปิดบัญชี', open ? '' : 'disabled') : '')
      + btn('yearend:close', ye ? 'ปิดบัญชีสิ้นปีอีกครั้ง' : 'ปิดบัญชีสิ้นปี', open && left.length ? 'primary' : 'disabled'),
    body:'<div class="reco"><div><span>รายได้ทั้งปี</span><b>' + fmt(is.revenue) + '</b></div>'
      + '<div><span>กำไร (ขาดทุน) สุทธิทั้งปี</span><b>' + fmt(is.net) + '</b></div>'
      + '<div class="gt"><span>' + (ye && !left.length ? 'โอนเข้ากำไรสะสมแล้ว' : 'จะโอนเข้ากำไรสะสม') + '</span><b>' + fmt(is.net) + '</b></div></div>',
    foot:'ใบปิดบัญชีไม่นับในงบกำไรขาดทุน (กำไรทั้งปียังแสดงครบ) · งบทดลองของเดือนนี้แสดงก่อนปิดบัญชี · ปิดแล้วค่อยปิดงวดเดือนนี้และเปิดปีถัดไป',
  });
}

/* ===================================================================
   ขายและลูกหนี้
   =================================================================== */
function invoiceDetail(no) {
  const d = DB.docs.invoice.find((x) => x.no === no);
  if (!d) return '';
  const out = invOutstanding(d);
  const rcs = DB.docs.receipt.filter((r) => r.invoiceNo === no);
  const cns = DB.docs.creditNote.filter((c) => c.invoiceNo === no);
  const dns = DB.docs.debitNote.filter((c) => c.invoiceNo === no);
  const rfs = (DB.docs.customerRefund || []).filter((c) => c.invoiceNo === no);
  const src = docSourceOf(d);
  /* รอดำเนินการ = ยังไม่ส่งให้ลูกค้า แก้ไขได้ · ส่งแล้วรีเซ็ตกลับได้ถ้ายังไม่มีเอกสารอ้างถึง */
  const pending = !isVoid(d) && d.delivered === false;
  const bns = DB.docs.billingNote.filter((b) => !isItemBilling(b) && b.invoices.some((i) => i.no === no));
  return card({
    title: 'ใบกำกับภาษี/ใบส่งของ เลขที่ ' + d.no,
    sub: 'ออกวันที่ ' + thDate(d.date) + ' · ' + (showDue(d) ? 'ครบกำหนด ' + thDate(d.due) : creditTermText(d))
      + ' · ' + docStatusLabel('invoice', d)
      + (src ? ' · จาก' + src.label + ' ' + src.no : '') + (d.revision ? ' · แก้ไขแล้ว ' + d.revision + ' ครั้ง' : ''),
    actions: (pending ? btn('inv:edit:' + d.no, 'แก้ไข') + btn('inv:deliver:' + d.no, 'ส่งให้ลูกค้าแล้ว') : '')
      + (out > 0 ? btn('pay:' + d.no, 'รับชำระเงิน', 'primary') : '')
      + (out < 0 ? btn('refund:' + d.no, 'คืนเงินลูกค้า ' + fmt(-out), 'primary') : '')
      + (!isVoid(d) && creditableBase(d) > 0 ? btn('cn:' + d.no, 'ออกใบลดหนี้') : '')
      + (d.status !== 'void' ? btn('dn:' + d.no, 'ออกใบเพิ่มหนี้') : '')
      + settleInvoiceActions(d)
      + (!pending && invoiceResettable(d) ? btn('inv:reset:' + d.no, 'รีเซ็ตเป็นรอดำเนินการ') : '')
      + (src ? btn('open:' + src.screen + ':' + src.no, 'ดู' + src.label + ' ' + src.no) : '')
      + printBtn('invoice', d.no) + btn('entry:' + d.entryNo, 'ดูใบสำคัญ') + voidBtn('invoice', d) + btn('sel:', 'ปิด'),
    body: voidBanner(d)
      + (pending ? '<div class="note">รอดำเนินการ — ยังไม่ได้ส่งให้ลูกค้า แก้ไขได้ด้วยเลขที่เดิม (ระบบกลับรายการใบสำคัญเดิมและลงใหม่ให้)'
        + ' · กด "ส่งให้ลูกค้าแล้ว" เมื่อส่งเอกสารออกไป</div>' : '')
      + '<div class="docgrid">'
      + '<div><div class="dim">ผู้ขาย (ตามที่พิมพ์บนใบกำกับ)</div><b>' + esc(DB.company.name) + '</b>'
      + '<div>' + esc(DB.company.address) + '</div>'
      + '<div>เลขประจำตัวผู้เสียภาษี ' + esc(DB.company.taxId) + ' · ' + esc(DB.company.branchName) + '</div></div>'
      + '<div><div class="dim">ผู้ซื้อ (ข้อมูล ณ วันที่ออกเอกสาร' + (d.snap.edited ? ' · แก้บนใบนี้' : '') + ')</div><b>' + esc(d.snap.name) + '</b>'
      + '<div>' + esc(d.snap.address) + '</div>'
      + '<div>' + esc(buyerIdLine(d.snap)) + '</div>'
      + (d.snap.contactPerson || d.snap.phone ? '<div>' + esc([d.snap.contactPerson, d.snap.phone].filter(Boolean).join(' · ')) + '</div>' : '') + '</div>'
      + '</div>'
      + docInfoHtml(d, 'customer')
      + docLinesTable(d, [{t:'บัญชีรายได้'}], (l) => [accLabel(l.acc)])
      + '<div class="totals">' + docTotalsHtml(d)
      + whtTotalsHtml(d, 'customer')
      + (d.paid ? '<div><span>รับชำระแล้ว</span><b>' + fmt(d.paid) + '</b></div>' : '')
      + (d.credited ? '<div><span>ลดหนี้แล้ว</span><b>' + fmt(d.credited) + '</b></div>' : '')
      + (d.debited ? '<div><span>เพิ่มหนี้แล้ว</span><b>' + fmt(d.debited) + '</b></div>' : '')
      + (d.refunded ? '<div><span>คืนเงินลูกค้าแล้ว</span><b>' + fmt(d.refunded) + '</b></div>' : '')
      + settleInvoiceTotals(d, 'bottom')
      + '<div class="gt"><span>' + (out < 0 ? 'ลูกค้ามีเครดิต (ต้องคืน)' : 'คงเหลือ') + '</span><b>' + fmt(Math.abs(out)) + '</b></div>'
      + '</div>'
      + (rcs.length ? '<div class="sub-h">ใบเสร็จรับเงินที่อ้างถึงใบนี้</div>' + tbl({
          cols:[{t:'เลขที่'},{t:'วันที่'},{t:'รับก่อนหัก',a:'r'},{t:'ถูกหัก ณ ที่จ่าย',a:'r'},{t:'รับสุทธิ',a:'r'},{t:'สถานะ'}],
          rows: rcs.map((r) => [{mono:r.no}, thDateNum(r.date), {n:r.gross}, {n:r.wht}, {n:r.net}, statusPill(r.status || 'posted')]),
          rowAttr: (r, i) => rowCls(rcs[i]) + ' data-act="open:receipts:' + r[0].mono + '"' }) : '')
      + (cns.length ? '<div class="sub-h">ใบลดหนี้ที่อ้างถึงใบนี้</div>' + tbl({
          cols:[{t:'เลขที่'},{t:'วันที่'},{t:'เหตุผลตามมาตรา 86/10'},{t:'รวม',a:'r'},{t:'สถานะ'}],
          rows: cns.map((c) => [{mono:c.no}, thDateNum(c.date), c.reasonText, {n:c.total}, statusPill(c.status || 'posted')]),
          rowAttr: (r, i) => rowCls(cns[i]) + ' data-act="open:creditnotes:' + r[0].mono + '"' }) : '')
      + (dns.length ? '<div class="sub-h">ใบเพิ่มหนี้ที่อ้างถึงใบนี้</div>' + tbl({
          cols:[{t:'เลขที่'},{t:'วันที่'},{t:'เหตุผลตามมาตรา 86/9'},{t:'รวม',a:'r'},{t:'สถานะ'}],
          rows: dns.map((c) => [{mono:c.no}, thDateNum(c.date), c.reasonText, {n:c.total}, statusPill(c.status || 'posted')]),
          rowAttr: (r, i) => rowCls(dns[i]) + ' data-act="open:debitnotes:' + r[0].mono + '"' }) : '')
      + (rfs.length ? '<div class="sub-h">คืนเงินลูกค้า</div>' + tbl({
          cols:[{t:'เลขที่'},{t:'วันที่'},{t:'วิธี'},{t:'จำนวนเงิน',a:'r'},{t:'สถานะ'},{t:''}],
          rows: rfs.map((c) => [{mono:c.no}, thDateNum(c.date), PAY_METHOD[c.method] || c.method, {n:c.amount},
            statusPill(c.status || 'posted'), {html: isVoid(c) ? '' : btn('void:customerRefund:' + c.no, 'ยกเลิก', 'danger')}]),
          rowAttr: (r, i) => isVoid(rfs[i]) ? 'class="is-void"' : '' }) : '')
      + (bns.length ? '<div class="sub-h">ใบวางบิลที่มีใบนี้</div>' + tbl({
          cols:[{t:'เลขที่'},{t:'วันที่วางบิล'},{t:'นัดชำระ'},{t:'สถานะ'}],
          rows: bns.map((b) => [{mono:b.no}, thDateNum(b.date), thDateNum(b.dueDate), {st: DOC_STATUS.billingNote(b)}]),
          rowAttr: (r) => 'class="row-link" data-act="open:billingnotes:' + r[0].mono + '"' }) : '')
      + revisionsHtml(d)
      + settleInvoiceSection(d),
    foot: isVoid(d)
      ? 'ใบกำกับที่ยกเลิกยังอยู่ในรายงานภาษีขายด้วยยอดศูนย์ เลขที่จึงเรียงต่อเนื่องไม่ขาดช่วง · ถ้าต้องเก็บเงินจริงให้ออกใบกำกับใบใหม่'
      : 'ครบองค์ประกอบตามมาตรา 86/4 · ส่งกรมสรรพากรแบบ e-Tax Invoice แล้ว (จำลอง)'
        + ' · ยกเลิกได้เฉพาะใบที่ยังไม่มีเอกสารอ้างถึงและยังไม่ยื่น ภ.พ.30 ถ้ายื่นแล้วให้ออกใบลดหนี้',
  });
}
/** รีเซ็ตเป็นรอดำเนินการได้หรือไม่ (ไม่มีเอกสารอ้างถึง งวดเปิด ยังไม่ยื่น ภ.พ.30) — ใช้ซ่อน/แสดงปุ่ม */
function invoiceResettable(d) {
  if (!d || isVoid(d)) return false;
  try { assertInvoiceEditable(d, 'รีเซ็ต'); return true; } catch (e) { return false; }
}
/** ประวัติการแก้ไขของเอกสาร — ยอดเดิม ใบสำคัญเดิม (กลับรายการแล้ว) และเหตุผล */
function revisionsHtml(d) {
  const rv = d.revisions || [];
  if (!rv.length) return '';
  return '<div class="sub-h">ประวัติการแก้ไข</div>' + tbl({
    cols:[{t:'ครั้งที่',a:'c'},{t:'แก้เมื่อ'},{t:'วันที่เดิม'},{t:'ลูกค้าเดิม'},{t:'ยอดเดิม',a:'r'},{t:'ใบสำคัญเดิม'},{t:'เหตุผล'}],
    rows: rv.slice().reverse().map((r) => [{c:String(r.rev)}, thDate(String(r.at).slice(0, 10)), thDateNum(r.date), r.partnerName,
      {n:r.total}, r.entryNo ? {html: btn('entry:' + r.entryNo, r.entryNo)} : '—', r.reason || {dim:'—'}]),
  });
}

/** เลขผู้เสียภาษีและสาขาของผู้ซื้อ — บุคคลธรรมดาที่ไม่ได้จด VAT ไม่มีสาขา ไม่ต้องขึ้นว่า "สาขา null" */
function buyerIdLine(snap) {
  const s = snap || {};
  const reg = partnerVatRegistered(s);
  return (s.taxId ? 'เลขประจำตัวผู้เสียภาษี ' + s.taxId : reg ? 'ยังไม่มีเลขประจำตัวผู้เสียภาษี' : 'บุคคลธรรมดา ไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม')
    + (s.branch ? ' · ' + (s.branch === '00000' ? 'สำนักงานใหญ่' : 'สาขาที่ ' + s.branch) : '');
}
const accLabel = (code) => { const a = code && DB.accounts.find((x) => x.code === code); return a ? a.code + ' ' + a.name : '—'; };

/* ---------- หัวเอกสารและยอดท้ายเอกสารแบบเอกสารธุรกิจ — ใช้ทั้งหน้ารายละเอียดและเอกสารพิมพ์ ----------
   ใบที่บันทึกก่อนมีส่วนลด/เงื่อนไขชำระ (ไม่มี totals creditType) คิดจากบรรทัดและวันครบกำหนดเดิม */
/** เงื่อนไขชำระ: เงินสด · เครดิต N วัน · เครดิต (ไม่แสดงวันครบกำหนด) — ใบรุ่นก่อนนับวันจากวันครบกำหนด */
function creditTermText(d, forPrint) {
  const days = d.creditDays !== undefined && d.creditDays !== null ? d.creditDays
    : d.due ? Math.round((Date.parse(d.due) - Date.parse(d.date)) / 86400000) : 0;
  const t = d.creditType || (days > 0 ? 'credit' : 'cash');
  if (t === 'cash') return 'เงินสด';
  if (t === 'creditHidden') return forPrint ? 'เครดิต' : 'เครดิต ' + days + ' วัน (ไม่พิมพ์วันครบกำหนด)';
  return days > 0 ? 'เครดิต ' + days + ' วัน' : 'เงินสด';
}
/** วันครบกำหนดที่แสดงได้ — เงินสดและเครดิตไม่แสดงวันครบกำหนด ไม่มี */
const showDue = (d) => !!d.due && d.creditType !== 'cash' && d.creditType !== 'creditHidden' && creditTermText(d) !== 'เงินสด';
/** ยอดท้ายเอกสาร: รวมเป็นเงิน (หลังส่วนลดรายการ) → ส่วนลด → ราคาหลังหักส่วนลด → [หักเงินมัดจำ] → ยอดยกเว้น/0%
    → มูลค่าที่คำนวณภาษี → ภาษี → รวมทั้งสิ้น · หักเงินมัดจำแล้วมูลค่าและภาษีเป็นยอดที่ลงบัญชีจริง */
function docTotalsOf(d) {
  const lines = d.lines || [];
  const t = d.totals;
  const bucket = (code) => (code === 'VAT0' || code === 'EXEMPT' ? 'ex' : 'std');
  const sumBy = (b) => lines.reduce((s, l) => s + (bucket(l.taxCode || 'VAT7') === b ? l.amount : 0), 0);
  const incl = t ? (d.pricing && d.pricing.mode === 'inclusive') : !!d.vatInclusive;
  const subTotal = t ? t.subTotal - t.lineDiscount
    : lines.reduce((s, l) => s + (incl && l.gross !== undefined ? l.gross : l.amount), 0);
  const billDiscount = t ? t.billDiscount : 0;
  const afterDiscount = t ? t.afterDiscount : subTotal;
  const dep = { std: 0, ex: 0 };
  (d.deposits || []).forEach((r) => { dep[bucket(r.taxCode || 'VAT7')] += r.base; });
  const vatable = (t ? t.vatable : sumBy('std')) - dep.std;
  const exempt = (t ? t.exempt : sumBy('ex')) - dep.ex;
  const bill = d.pricing && d.pricing.bill;
  return { incl, subTotal, lineDiscount: t ? t.lineDiscount : 0, billDiscount, afterDiscount,
    billLabel: bill && bill.kind === 'percent' ? 'ส่วนลด ' + bill.value + '%' : 'ส่วนลด',
    deposit: d.depositBase || 0, depositNos: (d.deposits || []).map((r) => r.no),
    exempt, vatable, vat: d.vat, total: d.total, rate: (resolveRate('VAT7', d.date) || {}).rate || '7' };
}
/** แถวยอดท้ายเอกสาร [ชื่อ, จำนวนเงิน, ตัวหนา?] — ชุดเดียวกันทั้งจอและเอกสารพิมพ์ */
function docTotalsRows(d) {
  const x = docTotalsOf(d);
  const out = [['รวมเป็นเงิน', x.subTotal], [x.billLabel, x.billDiscount], ['ราคาหลังหักส่วนลด', x.afterDiscount]];
  if (x.deposit) out.push(['หัก เงินมัดจำ ' + x.depositNos.join(', '), x.deposit]);
  if (x.exempt) out.push(['ยอดยกเว้นภาษี / อัตรา 0%', x.exempt]);
  out.push(['มูลค่าที่คำนวณภาษี', x.vatable], ['ภาษีมูลค่าเพิ่ม ' + x.rate + '%', x.vat], ['จำนวนเงินรวมทั้งสิ้น', x.total, true]);
  return out;
}
const docTotalsHtml = (d) => docTotalsRows(d).map((r) => '<div' + (r[2] ? ' class="gt"' : '') + '><span>' + esc(r[0]) + '</span><b>'
  + fmt(r[1]) + '</b></div>').join('');
/** หัวเอกสารในหน้ารายละเอียด — เงื่อนไขชำระ วันครบกำหนด โปรเจกต์ พนักงานขาย เลขอ้างอิง หมายเหตุ และโน้ตภายใน (ไม่พิมพ์) */
function docInfoHtml(d, side) {
  const rows = [['เงื่อนไขชำระ', creditTermText(d)], showDue(d) ? ['ครบกำหนด', thDate(d.due)] : null,
    d.pricing && d.pricing.mode === 'inclusive' ? ['ราคา', 'ราคารวมภาษีมูลค่าเพิ่มแล้ว'] : null,
    d.project ? ['โปรเจกต์', d.project] : null, d.salesName ? [side === 'vendor' ? 'ผู้จัดทำ' : 'พนักงานขาย', d.salesName] : null,
    d.reference ? ['เลขที่อ้างอิง', d.reference] : null].filter(Boolean);
  return '<div class="kv doc-info">' + rows.map((r) => '<div><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>').join('')
    + (d.note ? '<div class="wide"><span>หมายเหตุ (พิมพ์บนเอกสาร)</span><p>' + esc(d.note) + '</p></div>' : '')
    + (d.internalNote ? '<div class="wide internal"><span>โน้ตภายใน — ไม่พิมพ์ เห็นเฉพาะในระบบ</span><p>' + esc(d.internalNote) + '</p></div>' : '')
    + '</div>';
}
/** ตารางรายการแบบเอกสารธุรกิจ — คอลัมน์ส่วนลดขึ้นเมื่อมีบรรทัดที่มีส่วนลด · จำนวนเงิน = หลังหักส่วนลดรายการ ตามแบบราคาของใบ */
function docLinesTable(d, extraCols, extraCells) {
  const disc = (d.lines || []).some((l) => lineDiscText(l.disc));
  const pctUnit = !d.pricing || d.pricing.lineDisc !== 'amount';
  const incl = docTotalsOf(d).incl;
  const amt = (l) => lineShownAmount(d, l, incl);
  return tbl({
    cols: [{t:'รายการ'}, {t:'จำนวน',a:'r'}, {t:'หน่วย'}, {t:'ราคาต่อหน่วย',a:'r'}]
      .concat(disc ? [{t:'ส่วนลด' + (pctUnit ? ' (%)' : ''),a:'r'}] : [])
      .concat([{t:'ภาษี'}]).concat(extraCols || []).concat([{t: incl ? 'จำนวนเงิน (รวมภาษี)' : 'จำนวนเงิน',a:'r'}]),
    rows: d.lines.map((l, i) => [l.desc, {n:M(String(l.qty))}, l.uom || '—', {n:l.price}]
      .concat(disc ? [lineDiscText(l.disc) ? {c: lineDiscText(l.disc) + (pctUnit ? '%' : '')} : ''] : [])
      .concat([l.taxCode === 'VAT7' ? 'VAT 7%' : l.taxCode === 'VAT0' ? 'อัตรา 0%' : 'ยกเว้น'])
      .concat(extraCells ? extraCells(l, i) : []).concat([{n: amt(l)}])),
  });
}
/** ส่วนลดของบรรทัดเป็นบาท — คิดใหม่จากที่กรอก (เปอร์เซ็นต์หรือบาทตามใบ) ด้วยสูตรเดียวกับตอนลงบัญชี */
function lineDiscAmount(d, l) {
  try { return discountOf(l.gross, l.disc, (d.pricing && d.pricing.lineDisc) || 'percent', 'ส่วนลด'); } catch (e) { return 0; }
}
/** จำนวนเงินของบรรทัดที่แสดง/พิมพ์ = จำนวน × ราคา − ส่วนลดรายการ (ตามแบบราคาของใบ) — รวมกันเท่า "รวมเป็นเงิน" พอดี */
function lineShownAmount(d, l, incl) {
  if (d.totals && l.gross !== undefined) return l.gross - lineDiscAmount(d, l);
  return incl && l.gross !== undefined ? l.gross : l.amount;
}
/** การกระทำที่เปิดเอกสารเลขที่นี้ (ใบเสนอราคา ใบสั่งขาย ใบวางบิล ใบกำกับ ขายเงินสด รายการตั้งหนี้) — ไม่พบ = null */
function openDocAct(no) {
  const map = [['invoice', 'invoices'], ['salesOrder', 'salesorders'], ['billingNote', 'billingnotes'], ['cashSale', 'cashsales'],
    ['quotation', 'quotations'], ['bill', 'bills']];
  const hit = map.find((m) => (DB.docs[m[0]] || []).some((x) => x.no === no));
  return hit ? 'open:' + hit[1] + ':' + no : null;
}
/** เอกสารต้นทางของเอกสารนี้ { kind, no, screen, label } — ใบรุ่นก่อนไม่มีชนิด หาจากเลขที่ */
function docSourceOf(d) {
  if (!d || !d.fromDoc) return null;
  const kind = d.fromKind || (d.soNo ? 'salesOrder' : ['quotation', 'salesOrder', 'billingNote'].find((k) => (DB.docs[k] || []).some((x) => x.no === d.fromDoc)));
  const meta = { quotation:['quotations','ใบเสนอราคา'], salesOrder:['salesorders','ใบสั่งขาย'], billingNote:['billingnotes','ใบวางบิล'] }[kind];
  return meta ? { kind, no: d.fromDoc, screen: meta[0], label: meta[1] } : null;
}

/** หมวดหมู่ค่าใช้จ่าย = ชื่อบัญชีของบรรทัดแรก (หลายหมวด = บอกว่ามีหลายหมวด) */
function expCategory(e) {
  const accs = Array.from(new Set((e.lines || []).map((l) => l.acc).filter(Boolean)));
  const a = accs.length ? DB.accounts.find((x) => x.code === accs[0]) : null;
  return (a ? a.name : 'ไม่ระบุหมวด') + (accs.length > 1 ? ' +' + (accs.length - 1) : '');
}
/* ---------- คอลัมน์รายการเอกสาร ----------
   แบบเดียวกับโปรแกรมบัญชีที่คุ้นมือ: วันที่ · เลขที่ · ชื่อคู่ค้า (โปรเจกต์ใต้ชื่อ) · ยอดรวมสุทธิ · สถานะ
   ยอดก่อนภาษี/ภาษี/รายละเอียดอื่นดูในหน้าเอกสาร ตารางเหลือเฉพาะที่ใช้ตัดสินใจ */
const docNameCell = (d, name) => ({ html: '<span class="dl-name">' + esc(name || d.partnerName || '—') + '</span>'
  + (d.project ? '<div class="dim">' + esc(d.project) + '</div>' : '') });
const docNoCell = (d, extra) => ({ html: '<span class="mono">' + esc(d.no) + '</span>' + (extra ? '<div class="dim">' + esc(extra) + '</div>' : '') });
/** ยอดรวมสุทธิ + ยอดค้าง (แสดงเมื่อรับ/จ่ายไปบางส่วน) */
const netCell = (total, left) => (left && left !== total
  ? { html: '<div class="num-c">' + fmt(total) + '</div><div class="dim num-c">ค้าง ' + fmt(left) + '</div>', cls: 'num' }
  : { n: total });

function scInvoices() {
  /* ตัวกรอง "ค้างชำระทุกเดือน" ดูใบที่ยังค้างจากทุกงวด — ใบเก่าที่ยังไม่ได้เก็บเงินต้องไม่หายไปเพราะเปลี่ยนเดือน
     ตัวกรองอื่นดูเฉพาะงวดที่เลือก (เงื่อนไขงวดอยู่ใน LIST_CHIPS) */
  const base = DB.docs.invoice.filter((d) => hit(d.no) || hit(d.partnerName));
  const allOpen = STATE.chip.invoices === 'allopen';
  const rows = base.filter((d) => chipPass('invoices', d))
    .sort((a, b) => (allOpen ? (a.due < b.due ? -1 : a.due > b.due ? 1 : 0) : 0));
  const totals = liveOnly(rows).reduce((s, d) => ({ base:s.base + d.base, vat:s.vat + d.vat, total:s.total + d.total }), {base:0,vat:0,total:0});
  return (STATE.sel ? invoiceDetail(STATE.sel) : '')
    + card({
      title:'ใบกำกับภาษี', sub: (allOpen ? 'ค้างชำระทุกเดือน เรียงตามวันครบกำหนด' : thPeriod(STATE.period)) + ' · ' + countNote(rows, 'ฉบับ'),
      actions: btn('new:invoice', '+ ออกใบกำกับภาษี', periodIsOpen() ? 'primary' : 'disabled'),
      filters: listFilters('invoices', 'ค้นหาเลขที่หรือชื่อลูกค้า', base),
      body: tbl({
        cols:[{t:'วันที่'},{t:'เลขที่เอกสาร'},{t:'ชื่อลูกค้า / โปรเจกต์'},{t:'ครบกำหนด'},{t:'ยอดรวมสุทธิ',a:'r'},{t:'สถานะ'}],
        rows: rows.map((d) => [thDateNum(d.date), docNoCell(d), docNameCell(d), showDue(d) ? thDateNum(d.due) : {dim: creditTermText(d)},
          netCell(d.total, invOutstanding(d)), docStatusCell('invoice', d)]),
        rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + rows[i].no + '"',
        foot: ['', '', 'ยอดรวมทั้งหมด', '', {n:totals.total}, ''],
        empty: 'ยังไม่มีใบกำกับภาษีในงวดนี้',
        emptyAction: btn('new:invoice', 'ออกใบกำกับภาษีใบแรก', 'primary'),
      }),
      foot: 'ระบบจองเลขที่เอกสารตอนลงบัญชีเท่านั้น เลขจึงเรียงต่อเนื่องไม่มีช่องว่าง · ใบที่ยกเลิกยังแสดงอยู่แต่ไม่นับในยอดรวม',
    });
}

/* ===================================================================
   ขายเงินสด — ใบกำกับภาษีอย่างย่อ (ม.86/6)
   =================================================================== */
function cashSaleDetail(no) {
  const d = DB.docs.cashSale.find((x) => x.no === no);
  if (!d) return '';
  const payAcc = DB.accounts.find((a) => a.code === d.payTo);
  const src = docSourceOf(d);
  return card({
    title:'ใบกำกับภาษีอย่างย่อ เลขที่ ' + d.no,
    sub:'ขายเงินสดวันที่ ' + thDate(d.date) + ' · ' + (d.buyerName || 'ลูกค้าทั่วไป')
      + ' · ' + (d.vatInclusive ? 'ราคารวมภาษีแล้ว' : 'ราคายังไม่รวมภาษี') + (src ? ' · จาก' + src.label + ' ' + src.no : ''),
    actions: (src ? btn('open:' + src.screen + ':' + src.no, 'ดู' + src.label + ' ' + src.no) : '')
      + printBtn('cashSale', d.no) + btn('entry:' + d.entryNo, 'ดูใบสำคัญ') + voidBtn('cashSale', d) + btn('sel:', 'ปิด'),
    body: voidBanner(d)
      + (d.snap ? '<div class="docgrid"><div><div class="dim">ผู้ซื้อ' + (d.snap.edited ? ' (แก้บนใบนี้)' : '') + '</div><b>' + esc(d.buyerName || d.snap.name) + '</b>'
        + '<div>' + esc(d.snap.address || '') + '</div><div>' + esc(buyerIdLine(d.snap)) + '</div></div></div>' : '')
      + docInfoHtml(d, 'customer')
      + docLinesTable(d, [{t:'บัญชีรายได้'}], (l) => [accLabel(l.acc)])
      + '<div class="totals">' + docTotalsHtml(d)
      + '<div><span>รับชำระโดย</span><b>' + esc(RECEIPT_METHODS[d.method] || d.method) + '</b></div>'
      + '<div><span>รับเข้าบัญชี</span><b>' + esc(payAcc ? payAcc.code + ' ' + payAcc.name : d.payTo) + '</b></div>'
      + '</div>',
    foot: isVoid(d) ? 'ยกเลิกแล้ว — รายงานภาษีขายแสดงใบนี้ว่า "ยกเลิก" ยอดเป็นศูนย์ และคืนสินค้าเข้าคลังแล้ว'
      : 'ใบกำกับอย่างย่อใช้ขอคืนภาษีซื้อไม่ได้ ถ้าลูกค้าขอใบกำกับเต็มรูป ให้ยกเลิกใบนี้แล้วออกใบกำกับเต็มรูปแทน'
        + ' · ยกเลิกได้ถ้ายังไม่ยื่น ภ.พ.30 ของเดือนนั้น',
  });
}

function scCashSales() {
  const base = DB.docs.cashSale.filter((d) => periodOf(d.date) === STATE.period
    && (hit(d.no) || hit(d.partnerName) || hit(d.buyerName || '')));
  const rows = base.filter((d) => chipPass('cashsales', d));
  const t = liveOnly(rows).reduce((s, d) => ({ base:s.base + d.base, vat:s.vat + d.vat, total:s.total + d.total }), {base:0,vat:0,total:0});
  return (STATE.sel ? cashSaleDetail(STATE.sel) : '') + card({
    title:'ขายเงินสด (ใบกำกับภาษีอย่างย่อ)', sub: thPeriod(STATE.period) + ' · ' + countNote(rows, 'ใบ'),
    actions: btn('new:cashsale', '+ ขายเงินสด', periodIsOpen() ? 'primary' : 'disabled'),
    filters: listFilters('cashsales', 'ค้นหาเลขที่หรือชื่อผู้ซื้อ', base),
    body: tbl({
      cols:[{t:'วันที่'},{t:'เลขที่เอกสาร'},{t:'ชื่อผู้ซื้อ / โปรเจกต์'},{t:'ยอดรวมสุทธิ',a:'r'},{t:'สถานะ'}],
      rows: rows.map((d) => [thDateNum(d.date), docNoCell(d, RECEIPT_METHODS[d.method] || d.method), docNameCell(d, d.buyerName || 'ลูกค้าทั่วไป'),
        {n:d.total}, docStatusCell('cashSale', d)]),
      rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + rows[i].no + '"',
      foot: rows.length ? ['', '', 'ยอดรวมทั้งหมด', {n:t.total}, ''] : null,
      empty:'ยังไม่มีการขายเงินสดในงวดนี้',
      emptyAction: periodIsOpen() ? btn('new:cashsale', 'ขายเงินสดใบแรก', 'primary') : '',
    }),
    foot:'ขายปลีกให้ผู้บริโภคทั่วไป รับเงินทันทีไม่ผ่านลูกหนี้ · เข้ารายงานภาษีขายเป็นใบกำกับอย่างย่อ ไม่มีเลขผู้เสียภาษีของผู้ซื้อ'
      + ' · ลูกค้าที่ต้องการใบกำกับเต็มรูปเพื่อขอคืนภาษีซื้อ ให้ออกใบกำกับภาษีแทน',
  });
}

/** รายละเอียดเอกสารที่ไม่มีบรรทัดสินค้า — ใบเสร็จ ใบลดหนี้ ใบเพิ่มหนี้ ใบสำคัญจ่าย */
function simpleDocCard(o) {
  const d = o.doc;
  return card({
    title: o.title + ' เลขที่ ' + d.no, sub: o.sub,
    actions: (o.actions || '') + printBtn(o.kind, d.no) + btn('entry:' + d.entryNo, 'ดูใบสำคัญ')
      + voidBtn(o.kind, d) + btn('sel:', 'ปิด'),
    body: voidBanner(d)
      + '<div class="kv">' + o.kv.filter(Boolean).map((r) => '<div><span>' + esc(r[0]) + '</span><b>'
        + (r[2] ? r[1] : esc(r[1])) + '</b></div>').join('') + '</div>',
    foot: o.foot,
  });
}
function receiptDetail(no) {
  const d = DB.docs.receipt.find((x) => x.no === no);
  if (!d) return '';
  return simpleDocCard({ kind:'receipt', doc:d, title:'ใบเสร็จรับเงิน',
    sub:'รับวันที่ ' + thDate(d.date) + ' · ' + d.partnerName,
    actions: btn('open:invoices:' + d.invoiceNo, 'ดูใบกำกับ ' + d.invoiceNo)
      + (d.excess ? btn('open:deposits:' + d.no, 'ดูเครดิตรับเกิน') : ''),
    kv:[['อ้างใบกำกับภาษี', d.invoiceNo], d.billingNoteNo ? ['ตามใบวางบิล', d.billingNoteNo] : null,
      ['วิธีรับเงิน', RECEIPT_METHODS[d.method] || PAY_METHOD[d.method] || d.method],
      d.payerBank ? ['ธนาคารของผู้โอน', d.payerBank] : null,
      d.chequeNo || d.chequeBank ? ['เช็ค', [d.chequeNo ? 'เลขที่ ' + d.chequeNo : '', d.chequeDate ? 'ลงวันที่ ' + thDate(d.chequeDate) : '',
        d.chequeBank || ''].filter(Boolean).join(' · ')] : null,
      d.bankAccount ? ['รับเข้าบัญชี', d.bankAccount + ' ' + acc(d.bankAccount).name] : null, ['ยอดที่ชำระ (ก่อนหัก)', fmt(d.gross)],
      ['ลูกค้าหัก ณ ที่จ่าย' + (d.whtRate ? ' ' + d.whtRate + '%' : d.whtManual ? ' (ตาม 50 ทวิ)' : ''), fmt(d.wht)],
      d.fee ? ['ค่าธรรมเนียมธนาคาร', fmt(d.fee)] : null]
      .concat((d.adjustments || []).map((a) => [a.label + ' (' + a.acc + ')', fmt(a.amount)]))
      .concat([d.gap ? [(RECEIPT_GAP[d.gapType] || {}).label + (d.gap > 0 ? ' (ขาด)' : ' (เกิน)'), fmt(Math.abs(d.gap))] : null,
      d.diff ? ['ปิดส่วนต่างเป็น' + ((RECEIPT_DIFF[d.diffType] || {}).label || ''), fmt(d.diff)] : null,
      d.excess ? ['รับเกิน (เครดิตของลูกค้า)', fmt(d.excess)] : null, ['รับสุทธิเข้าบัญชี', fmt(d.net)],
      d.note ? ['หมายเหตุ', d.note] : null,
      ['สถานะ', isVoid(d) ? 'ยกเลิก' : 'ลงบัญชีแล้ว']]),
    foot: isVoid(d) ? 'ยอดคงค้างของใบกำกับ ' + d.invoiceNo + ' กลับไปเหมือนก่อนรับชำระแล้ว'
      : 'ยกเลิกใบเสร็จแล้ว ระบบกลับรายการ ณ วันที่เดิม และยอดคงค้างของใบกำกับกลับไปเหมือนเดิม',
  });
}

function scReceipts() {
  const base = DB.docs.receipt.filter((d) => periodOf(d.date) === STATE.period && (hit(d.no) || hit(d.partnerName) || hit(d.invoiceNo)));
  const rows = base.filter((d) => chipPass('receipts', d));
  const t = liveOnly(rows).reduce((s, d) => ({g:s.g + d.gross, w:s.w + d.wht, n:s.n + d.net}), {g:0,w:0,n:0});
  return (STATE.sel ? receiptDetail(STATE.sel) : '') + card({
    title:'ใบเสร็จรับเงิน', sub: thPeriod(STATE.period) + ' · ' + countNote(rows, 'ฉบับ'),
    actions: btn('new:receipt', '+ ออกใบเสร็จรับเงิน', periodIsOpen() ? 'primary' : 'disabled'),
    filters: listFilters('receipts', 'ค้นหาเลขที่ ลูกค้า หรือใบกำกับ', base),
    body: tbl({
      cols:[{t:'วันที่'},{t:'เลขที่เอกสาร'},{t:'ชื่อลูกค้า / โปรเจกต์'},{t:'ยอดรับสุทธิ',a:'r'},{t:'สถานะ'}],
      rows: rows.map((d) => [thDateNum(d.date), docNoCell(d, 'อ้าง ' + d.invoiceNo + (d.billingNoteNo ? ' · ' + d.billingNoteNo : '') + ' · ' + (RECEIPT_METHODS[d.method] || 'โอนเงิน')),
        docNameCell(d), d.wht ? { html: '<div>' + fmt(d.net) + '</div><div class="dim">ลูกค้าหัก ' + fmt(d.wht) + '</div>', cls: 'num' } : {n:d.net},
        docStatusCell('receipt', d)]),
      rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + rows[i].no + '" title="คลิกเพื่อดูรายละเอียด พิมพ์ หรือยกเลิก"',
      foot: ['', '', 'ยอดรวมทั้งหมด', {n:t.n}, ''],
      empty:'ยังไม่มีการรับชำระในงวดนี้',
      emptyAction: periodIsOpen() ? btn('new:receipt', 'ออกใบเสร็จรับเงิน', 'primary') : '',
    }),
    foot: 'ภาษีที่ลูกค้าหักไว้บันทึกเป็นสินทรัพย์ (ภาษีถูกหัก ณ ที่จ่าย) รอนำไปเครดิตภาษีเงินได้นิติบุคคลปลายปี',
  });
}

function noteDetail(kind, no) {
  const d = DB.docs[kind].find((x) => x.no === no);
  if (!d) return '';
  const cn = kind === 'creditNote';
  return simpleDocCard({ kind, doc:d, title: cn ? 'ใบลดหนี้' : 'ใบเพิ่มหนี้',
    sub:'ออกวันที่ ' + thDate(d.date) + ' · ' + d.partnerName,
    actions: btn('open:invoices:' + d.invoiceNo, 'ดูใบกำกับเดิม ' + d.invoiceNo),
    kv:[['อ้างใบกำกับภาษีเดิม', d.invoiceNo], ['เหตุตามมาตรา ' + (cn ? '86/10' : '86/9'), d.reasonText],
      ['มูลค่า' + (cn ? 'ที่ลด' : 'ที่เพิ่ม'), fmt(d.base)], ['ภาษีมูลค่าเพิ่ม', fmt(d.vat)], ['รวม', fmt(d.total)],
      ['สถานะ', isVoid(d) ? 'ยกเลิก' : 'ลงบัญชีแล้ว']],
    foot: isVoid(d) ? 'ยกเลิกแล้ว — รายงานภาษีขายแสดงใบนี้ว่า "ยกเลิก" ยอดเป็นศูนย์'
      : 'ภาษีขายที่' + (cn ? 'ลด' : 'เพิ่ม') + 'เข้ารายงานภาษีขายเดือนที่ออกใบนี้ · ยกเลิกได้ถ้ายังไม่ยื่น ภ.พ.30 ของเดือนนั้น',
  });
}

function scCreditNotes() {
  const base = DB.docs.creditNote.filter((d) => periodOf(d.date) === STATE.period && (hit(d.no) || hit(d.partnerName) || hit(d.invoiceNo)));
  const rows = base.filter((d) => chipPass('creditnotes', d));
  const t = liveOnly(rows).reduce((a, d) => ({ base:a.base + d.base, vat:a.vat + d.vat, total:a.total + d.total }), {base:0,vat:0,total:0});
  return (STATE.sel ? noteDetail('creditNote', STATE.sel) : '') + card({
    title:'ใบลดหนี้', sub: thPeriod(STATE.period) + ' · ' + countNote(rows, 'ฉบับ') + ' · ออกได้เฉพาะเหตุตามมาตรา 86/10 และต้องอ้างใบกำกับเดิมเสมอ',
    actions: btn('new:creditnote', '+ ออกใบลดหนี้', periodIsOpen() ? 'primary' : 'disabled'),
    filters: listFilters('creditnotes', 'ค้นหาเลขที่ ลูกค้า หรือใบกำกับเดิม', base),
    body: tbl({
      cols:[{t:'เลขที่'},{t:'วันที่'},{t:'ลูกค้า'},{t:'อ้างใบกำกับเดิม'},{t:'เหตุตามกฎหมาย'},{t:'มูลค่า',a:'r'},{t:'ภาษี',a:'r'},{t:'รวม',a:'r'},{t:'สถานะ'}],
      rows: rows.map((d) => [{mono:d.no}, thDateNum(d.date), d.partnerName, {mono:d.invoiceNo},
        d.reasonText, {n:d.base}, {n:d.vat}, {n:d.total}, docStatusCell('creditNote', d)]),
      rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + r[0].mono + '" title="คลิกเพื่อดูรายละเอียด พิมพ์ หรือยกเลิก"',
      foot: rows.length ? ['รวม','','','','', {n:t.base}, {n:t.vat}, {n:t.total}, ''] : null,
      empty:'ไม่มีใบลดหนี้ในงวดนี้',
    }),
    foot: 'ภาษีขายที่ลดลงจะเข้ารายงานภาษีขายเดือนที่ออกใบลดหนี้ ไม่ใช่เดือนของใบกำกับเดิม',
  });
}

function agingScreen(kind) {
  const to = pEnd();
  const a = aging(kind, to);
  const label = kind === 'ar' ? 'ลูกหนี้การค้า' : 'เจ้าหนี้การค้า';
  return card({
    title:'อายุ' + label, sub:'ณ วันที่ ' + thDate(to),
    body: tbl({
      cols:[{t:'รหัส'},{t:'ชื่อ'},{t:'ยังไม่ครบกำหนด',a:'r'},{t:'1–30 วัน',a:'r'},{t:'31–60 วัน',a:'r'},{t:'61–90 วัน',a:'r'},{t:'เกิน 90 วัน',a:'r'},{t:'รวม',a:'r'}],
      rowAttr: (r, i) => 'class="row-link" data-act="' + peekAct({ kind:'partner', side: kind, code: a.rows[i].code, asOf: to,
        expect: a.rows[i].total }) + '"',
      rows: a.rows.map((r) => [{mono:r.code}, r.name, {n:r.notDue}, {n:r.b30}, {n:r.b60}, {n:r.b90},
        {n:r.over, cls:r.over ? 'bad' : ''}, {n:r.total}]),
      foot: ['รวม','', {n:a.totals.notDue}, {n:a.totals.b30}, {n:a.totals.b60}, {n:a.totals.b90}, {n:a.totals.over}, {n:a.totals.total}],
      empty:'ไม่มียอดคงค้าง',
    }),
    foot: 'ยอดรวมคอลัมน์สุดท้ายต้องเท่ากับยอดบัญชีคุม' + label + 'ในงบทดลองเสมอ — ระบบตรวจให้ในหน้าแดชบอร์ด',
  });
}

function partnerScreen(kind) {
  const scr = kind === 'customer' ? 'customers' : 'vendors';
  const role = (p) => (kind === 'customer' ? isCustomer(p) : isVendor(p));
  /* ค้นได้ทั้งชื่อ รหัส เลขผู้เสียภาษี ผู้ติดต่อ อีเมล และเบอร์โทร — แบบที่ค้นในสมุดรายชื่อ */
  const base = DB.partners.filter((p) => role(p) && [p.name, p.code, p.taxId, p.contactPerson, p.email, p.phone, p.mobile, p.branchName]
    .some((x) => x && hit(x)));
  const list = base.filter((p) => chipPass(scr, p));
  const off = DB.partners.filter((p) => role(p) && p.active === false).length;
  const to = pEnd();
  const ag = aging(kind === 'customer' ? 'ar' : 'ap', to);
  const bal = {};
  ag.rows.forEach((r) => { bal[r.code] = r.total; });
  const typeLabel = (p) => (p.entityType === 'individual' ? 'บุคคลธรรมดา' : 'นิติบุคคล')
    + (p.entityType === 'individual' && partnerVatRegistered(p) ? ' (จด VAT)' : '')
    + (p.entityType !== 'individual' && !partnerVatRegistered(p) ? ' (ไม่ได้จด VAT)' : '');
  /* ผู้จำหน่ายและลูกค้าขึ้นทั้งสองทะเบียน มีป้ายบอกให้รู้ว่าเป็นรายเดียวกัน */
  const nameCell = (p) => ({ html: '<span class="p-name">' + esc(p.name) + '</span>'
    + (p.kind === 'both' ? ' <span class="ptag" title="รายเดียวกันอยู่ทั้งทะเบียนลูกค้าและผู้ขาย">' + esc(PARTNER_KINDS.both) + '</span>' : '')
    + (p.branchName ? '<div class="dim">' + esc(p.branchName) + '</div>' : '') });
  const contactCell = function (p) {
    const tel = p.mobile || p.phone || '';
    if (!p.contactPerson && !tel && !p.email) return { dim: '—' };
    return { html: (p.contactPerson ? '<div>' + esc(p.contactPerson) + '</div>' : '')
      + (tel || p.email ? '<div class="dim">' + esc([tel, p.email].filter(Boolean).join(' · ')) + '</div>' : '') };
  };
  return card({
    title: kind === 'customer' ? 'ทะเบียนลูกค้า' : 'ทะเบียนผู้ขาย',
    sub: list.length + ' ราย' + (off ? ' · เลิกใช้งาน ' + off + ' ราย' : '') + ' · ข้อมูลนี้จะถูกคัดลอกลงเอกสารทุกใบ ณ วันที่ออก',
    actions: btn('masterimp:go:contact:' + kind, 'นำเข้าจากไฟล์ Excel')
      + btn('partner:new:' + kind, kind === 'customer' ? '+ เพิ่มลูกค้า' : '+ เพิ่มผู้ขาย', 'primary'),
    filters: listFilters(scr, 'ค้นหาชื่อ รหัส เลขผู้เสียภาษี ผู้ติดต่อ หรือเบอร์โทร', base),
    body: tbl({
      cols:[{t:'รหัส'},{t:'ชื่อ'},{t:'ผู้ติดต่อ'},{t:'เลขประจำตัวผู้เสียภาษี'},{t:'สาขา'},{t:'กลุ่ม'},{t:'เครดิต (วัน)',a:'r'}]
        .concat(kind === 'vendor' ? [{t:'หัก ณ ที่จ่าย'}] : [])
        .concat([{t:'คงค้าง',a:'r'}, {t:'สถานะ'}]),
      rows: list.map((p) => [{mono:p.code}, nameCell(p), contactCell(p), p.taxId ? {mono:p.taxId} : {dim:'—'},
        p.branch === '00000' ? 'สำนักงานใหญ่' : (p.branch ? 'สาขา ' + p.branch : '—'),
        typeLabel(p),
        {c:String(p.termDays)}]
        .concat(kind === 'vendor' ? [p.whtCode ? resolveRate(p.whtCode, TODAY, {channel:'manual'}).label
          + ' ' + resolveRate(p.whtCode, TODAY, {channel:'manual'}).rate + '%' : '—'] : [])
        .concat([{n: bal[p.code] || 0}, p.active === false ? {st:['late','เลิกใช้งาน']} : {st:['paid','ใช้งานอยู่']}])),
      rowAttr: (r) => 'class="row-link" data-act="partner:edit:' + r[0].mono + '"',
      empty: DB.partners.some((x) => role(x))
        ? 'ไม่พบรายชื่อที่ค้นหา' : 'ยังไม่มีรายชื่อในทะเบียนนี้',
      emptyAction: btn('partner:new:' + kind,
        kind === 'customer' ? 'เพิ่มลูกค้ารายแรก' : 'เพิ่มผู้ขายรายแรก', 'primary')
        + btn('masterimp:go:contact:' + kind, 'นำเข้าจากไฟล์ Excel'),
    }),
    foot: 'กดที่แถวเพื่อแก้ไข ตั้งเลิกใช้งาน หรือลบรายที่ยังไม่เคยใช้ · เลขประจำตัวผู้เสียภาษีทุกเลขผ่านการตรวจหลักที่ 13 แล้ว '
      + 'และกันการสร้างคู่ค้าซ้ำด้วยเลขเดียวกัน · ผู้จำหน่ายและลูกค้าขึ้นทั้งทะเบียนลูกค้าและผู้ขาย (รายเดียวกัน) '
      + '· รายที่เลิกใช้งานไม่ขึ้นให้เลือกในเอกสารใหม่ แต่ยอดค้างและรายงานเดิมยังอยู่ครบ',
  });
}

/* ===================================================================
   ซื้อและเจ้าหนี้
   =================================================================== */
/** หัวเอกสารฝั่งซื้อในหน้ารายละเอียด — เงื่อนไขชำระ ครบกำหนด โปรเจกต์ ผู้จัดทำ เลขอ้างอิง เอกสารต้นทาง หมายเหตุ
    และโน้ตภายใน (ระบุชัดว่าไม่พิมพ์) · ใบรุ่นก่อนที่ไม่มีช่องเหล่านี้ไม่แสดงช่องว่าง · extra = [ชื่อ, ค่า] เพิ่มเติมของเอกสารนั้น */
function purHeadInfo(d, extra) {
  const credit = !d.creditType ? null : d.creditType === 'cash' ? 'เงินสด'
    : d.creditType === 'creditHidden' ? 'เครดิต ' + (d.creditDays || 0) + ' วัน (ไม่แสดงวันครบกำหนด)' : 'เครดิต ' + (d.creditDays || 0) + ' วัน';
  const rows = (extra || []).concat([
    credit ? ['เงื่อนไขชำระ', credit + (d.creditType !== 'cash' && d.due ? ' · ครบกำหนด ' + thDate(d.due) : '')] : null,
    d.pricing && d.pricing.mode === 'inclusive' ? ['ราคาในเอกสาร', 'ราคารวมภาษีแล้ว'] : null,
    d.project ? ['โปรเจกต์', d.project] : null,
    d.salesName ? ['ผู้จัดทำ', d.salesName] : null,
    d.reference ? ['เลขที่อ้างอิง', d.reference] : null,
    d.fromDoc ? ['สร้างจาก', d.fromDoc] : null,
    d.snap && d.snap.edited ? ['ข้อมูลผู้ขายบนเอกสาร', [d.snap.name, d.snap.branch ? branchLabel(d.snap.branch) : '', d.snap.address].filter(Boolean).join(' · ')] : null,
  ]).filter((r) => r && r[1]);
  const kv = rows.length ? '<div class="kv">' + rows.map((r) => '<div><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>').join('') + '</div>' : '';
  return kv + (d.note ? '<div class="note"><b>หมายเหตุ (พิมพ์บนเอกสาร):</b> ' + esc(d.note) + '</div>' : '')
    + (d.internalNote ? '<div class="note internal"><b>โน้ตภายใน — ไม่พิมพ์:</b> ' + esc(d.internalNote) + '</div>' : '');
}
/** ตารางรายการของเอกสารซื้อ — คอลัมน์ส่วนลดขึ้นเฉพาะใบที่มีส่วนลด · จำนวนเงินคือมูลค่าที่ลงบัญชี (ก่อนภาษี หลังหักส่วนลด) */
function purLineTable(d, accOf, taxOf) {
  const disc = (d.lines || []).some((l) => lineDiscText(l.disc));
  const unit = d.pricing && d.pricing.lineDisc === 'amount' ? '' : '%';
  return tbl({
    cols:[{t:'รายการ'}].concat(accOf ? [{t:'บันทึกเข้าบัญชี'}] : []).concat([{t:'จำนวน',a:'r'},{t:'หน่วย'},{t:'ราคาต่อหน่วย',a:'r'}])
      .concat(disc ? [{t:'ส่วนลด',a:'r'}] : []).concat([{t:'ภาษี'},{t:'มูลค่าก่อนภาษี',a:'r'}]),
    rows: d.lines.map((l) => [l.desc].concat(accOf ? [accOf(l)] : []).concat([{n:M(String(l.qty))}, l.uom || '', {n:l.price}])
      .concat(disc ? [lineDiscText(l.disc) ? {c: lineDiscText(l.disc) + unit} : {dim:'—'}] : [])
      .concat([TAX_CODE_LABEL[(taxOf ? taxOf(l) : l.taxCode) || 'VAT7'] || '—', {n:l.amount}])),
  });
}
/** ยอดท้ายเอกสารซื้อ — รวมเป็นเงิน ส่วนลด หลังหักส่วนลด (เมื่อมีส่วนลดหรือราคารวมภาษี) หักมัดจำ ก่อนภาษี ภาษี รวมทั้งสิ้น */
function purTotalRows(d, vatLabel) {
  const t = d.totals;
  const rows = [];
  const incl = d.pricing && d.pricing.mode === 'inclusive';
  if (t && (t.discount || incl)) {
    rows.push(['รวมเป็นเงิน' + (incl ? ' (ราคารวมภาษี)' : ''), t.subTotal]);
    if (t.discount) { rows.push(['ส่วนลด', t.discount]); rows.push(['ราคาหลังหักส่วนลด', t.afterDiscount]); }
  }
  if (d.depositBase) { rows.push(['รวมรายการ (ก่อนภาษี)', d.base + d.depositBase]); rows.push(['หักเงินมัดจำ', d.depositBase]); }
  rows.push(['มูลค่าก่อนภาษี', d.base]);
  rows.push([vatLabel, d.vat]);
  rows.push(['รวมทั้งสิ้น', d.total, 'gt']);
  return rows.map((r) => '<div' + (r[2] ? ' class="gt"' : '') + '><span>' + esc(r[0]) + '</span><b>' + fmt(r[1]) + '</b></div>').join('');
}
function billDetail(no) {
  const d = DB.docs.bill.find((x) => x.no === no);
  if (!d) return '';
  const out = billOutstanding(d);
  const pays = DB.docs.payment.filter((p) => p.billNo === no);
  return card({
    title:'ตั้งหนี้ผู้ขาย เลขที่ ' + d.no,
    sub:(d.vendorNo ? 'ใบกำกับภาษีซื้อเลขที่ ' + d.vendorNo + (d.vendorDate && d.vendorDate !== d.date ? ' ลงวันที่ ' + thDate(d.vendorDate) : '')
        : 'ไม่มีใบกำกับภาษี') + ' · ' + d.partnerName + (d.grnNo ? ' · จากใบรับสินค้า ' + d.grnNo : '')
      + (d.expenseLater ? ' · ค่าใช้จ่ายที่จ่ายภายหลัง' : '') + ' · ' + docStatusLabel('bill', d),
    actions: (out > 0 ? btn('paybill:' + d.no, 'จ่ายชำระ', 'primary') : '')
      + settleBillActions(d)
      + (d.grnNo ? btn('open:goodsreceipts:' + d.grnNo, 'ดูใบรับสินค้า') : '')
      + (d.fromDoc && !d.grnNo ? btn('open:purchaseorders:' + d.fromDoc, 'ดูใบสั่งซื้อ') : '')
      + printBtn('bill', d.no) + btn('entry:' + d.entryNo, 'ดูใบสำคัญ') + voidBtn('bill', d) + btn('sel:', 'ปิด'),
    body: voidBanner(d) + purHeadInfo(d) + purLineTable(d, (l) => l.acc ? l.acc + ' ' + acc(l.acc).name : (d.grnNo ? 'พักรับสินค้า' : {dim:'—'}),
      (l) => billLineCode(d, l))
    + '<div class="totals">'
    + purTotalRows(d, 'ภาษีซื้อ' + (d.claimable ? ' (ขอคืนได้)' : ' (ต้องห้าม — บันทึกเป็นค่าใช้จ่าย)'))
    + (d.paid ? '<div><span>จ่ายแล้ว</span><b>' + fmt(d.paid) + '</b></div>' : '')
    + (d.credited ? '<div><span>ลดหนี้แล้ว</span><b>' + fmt(d.credited) + '</b></div>' : '')
    + (d.settled ? '<div><span>หักกลบ/ปิดส่วนต่าง</span><b>' + fmt(d.settled) + '</b></div>' : '')
    + '<div class="gt"><span>' + (out < 0 ? 'ผู้ขายเป็นหนี้เรา (เครดิต)' : 'คงเหลือต้องจ่าย') + '</span><b>' + fmt(Math.abs(out)) + '</b></div></div>'
    + (d.whtCode ? '<div class="note">หักภาษี ณ ที่จ่ายตอนจ่าย: ' + esc(resolveRate(d.whtCode, d.date, { channel:'manual' }).label) + ' — เปลี่ยนหรือไม่หักได้ในฟอร์มจ่ายชำระ</div>' : '')
    + settleBillSection(d)
    + (pays.length ? '<div class="sub-h">ใบสำคัญจ่ายที่อ้างถึงรายการนี้</div>' + tbl({
        cols:[{t:'เลขที่'},{t:'วันที่'},{t:'ชำระโดย'},{t:'ยอดก่อนหัก',a:'r'},{t:'หัก ณ ที่จ่าย',a:'r'},{t:'จ่ายสุทธิ',a:'r'},{t:'50 ทวิ'},{t:'สถานะ'}],
        rows: pays.map((p) => [{mono:p.no}, thDateNum(p.date),
          (PAYMENT_METHODS[p.method] || 'โอนเงิน') + (p.chequeNo ? ' ' + p.chequeNo : '') + (p.channel === 'e_wht' ? ' · e-Withholding Tax' : ''),
          {n:p.gross}, {n:p.wht}, {n:p.net},
          p.certNo ? {mono:p.certNo} : (p.wht ? {dim:'ธนาคารออกให้'} : {dim:'—'}), statusPill(p.status || 'posted')]),
        rowAttr: (r, i) => rowCls(pays[i]) + ' data-act="open:payments:' + r[0].mono + '"' }) : ''),
    foot: d.claimable
      ? 'ภาษีซื้อใบนี้เข้ารายงานภาษีซื้องวด ' + thPeriod(periodOf(d.date))
      : 'ภาษีซื้อต้องห้ามตามมาตรา 82/5 — ไม่นำไปหักในแบบ ภ.พ.30 และบันทึกเป็นค่าใช้จ่ายทันที',
  });
}

function scBills() {
  /* "ค้างชำระทุกเดือน" ดูหนี้ที่ยังค้างทุกเดือน ไม่ใช่เฉพาะเดือนที่เลือก — หนี้เดือนก่อนที่ยังไม่จ่ายจะได้ไม่หายจากสายตา */
  const all = DB.docs.bill.filter((d) => hit(d.no) || hit(d.partnerName) || hit(d.vendorNo));
  const allOpen = STATE.chip.bills === 'allopen';
  const base = all.filter((d) => periodOf(d.date) === STATE.period);
  const rows = allOpen ? all.filter((d) => billOutstanding(d) > 0).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0))
    : base.filter((d) => chipPass('bills', d));
  const t = liveOnly(rows).reduce((s, d) => ({b:s.b + d.base, v:s.v + d.vat, t:s.t + d.total}), {b:0,v:0,t:0});
  return (STATE.sel ? billDetail(STATE.sel) : '')
    + card({
      title:'ตั้งหนี้ผู้ขาย', sub: (allOpen ? 'ค้างชำระทุกเดือน เรียงตามวันครบกำหนด' : thPeriod(STATE.period)) + ' · ' + countNote(rows, 'รายการ'),
      actions: btn('new:bill', '+ บันทึกใบกำกับภาษีซื้อ', periodIsOpen() ? 'primary' : 'disabled'),
      filters: listFilters('bills', 'ค้นหาผู้ขายหรือเลขที่ใบกำกับ', base, all),
      body: tbl({
        cols:[{t:'เลขที่ระบบ'},{t:'วันที่'},{t:'ผู้ขาย'},{t:'ใบกำกับผู้ขาย'},{t:'ครบกำหนด'},{t:'ก่อนภาษี',a:'r'},{t:'ภาษีซื้อ',a:'r'},{t:'รวม',a:'r'},{t:'คงเหลือ',a:'r'},{t:'สถานะ'}],
        rows: rows.map((d) => [{mono:d.no}, thDateNum(d.date), d.partnerName, d.vendorNo ? {mono:d.vendorNo} : {dim:'—'},
          d.creditType === 'creditHidden' ? {dim:'—'} : thDateNum(d.due),
          {n:d.base}, {n:d.vat}, {n:d.total}, {n:billOutstanding(d)}, docStatusCell('bill', d)]),
        rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + r[0].mono + '"',
        foot: ['รวม','','','','', {n:t.b}, {n:t.v}, {n:t.t}, {n:liveOnly(rows).reduce((s, d) => s + billOutstanding(d), 0)}, ''],
        empty:'ยังไม่มีรายการซื้อในงวดนี้',
        emptyAction: btn('new:bill', 'บันทึกใบกำกับภาษีซื้อ', 'primary'),
      }),
      foot: 'ระบบกันการบันทึกเลขที่ใบกำกับซ้ำของผู้ขายรายเดียวกันไว้แล้ว',
    });
}

function paymentDetail(no) {
  const d = DB.docs.payment.find((x) => x.no === no);
  if (!d) return '';
  return simpleDocCard({ kind:'payment', doc:d, title:'ใบสำคัญจ่าย',
    sub:'จ่ายวันที่ ' + thDate(d.date) + ' · ' + d.partnerName,
    actions: btn('open:bills:' + d.billNo, 'ดูรายการตั้งหนี้ ' + d.billNo)
      + (d.certNo ? btn('open:whtcert:' + d.certNo, 'ดู 50 ทวิ ' + d.certNo) : ''),
    kv:[['อ้างรายการตั้งหนี้', d.billNo], d.batchNo ? ['ตามใบเตรียมจ่าย', d.batchNo] : null,
      ['ชำระโดย', PAYMENT_METHODS[d.method] || 'โอนเงิน'],
      d.chequeNo ? ['เช็คเลขที่', d.chequeNo + (d.chequeDate ? ' ลงวันที่ ' + thDate(d.chequeDate) : '')] : null,
      ['ช่องทางนำส่งภาษี', d.channel === 'e_wht' ? 'e-Withholding Tax (ธนาคารนำส่ง)' : 'หักและนำส่งเอง'],
      d.bankAccount ? ['จ่ายจากบัญชี', d.bankAccount + ' ' + acc(d.bankAccount).name] : null,
      ['ยอดก่อนหัก', fmt(d.gross)], ['หัก ณ ที่จ่าย' + (d.whtRate ? ' ' + d.whtRate + '%' : '') + (d.whtTyped ? ' (กรอกจำนวนเอง)' : ''), fmt(d.wht)],
      d.wht ? ['ฐานภาษีหัก ณ ที่จ่าย', fmt(d.whtBase)] : null,
      d.diff ? ['ปิดส่วนต่างเป็น' + ((PAYMENT_DIFF[d.diffType] || {}).label || ''), fmt(d.diff)] : null,
      d.fee ? ['ค่าธรรมเนียมที่จ่ายเพิ่ม', fmt(d.fee)] : null,
      ['จ่ายสุทธิ', fmt(d.net)], ['หนังสือรับรอง 50 ทวิ', d.certNo || (d.wht ? 'ธนาคารออกให้' : '—')],
      ['สถานะ', docStatusLabel('payment', d)], d.note ? ['หมายเหตุ', d.note] : null],
    foot: isVoid(d) ? 'ยกเลิกแล้ว — ยอดค้างของ ' + d.billNo + ' กลับไปเหมือนก่อนจ่าย' + (d.certNo ? ' และ 50 ทวิ ' + d.certNo + ' ถูกยกเลิกด้วย' : '')
      : 'ยกเลิกใบสำคัญจ่ายแล้ว ระบบยกเลิก 50 ทวิ และตัดออกจากแบบ ภ.ง.ด. ให้ในครั้งเดียว (ถ้ายังไม่ยื่นแบบของเดือนนั้น)',
  });
}

function scPayments() {
  const base = DB.docs.payment.filter((d) => periodOf(d.date) === STATE.period && (hit(d.no) || hit(d.partnerName) || hit(d.billNo)));
  const rows = base.filter((d) => chipPass('payments', d));
  const t = liveOnly(rows).reduce((s, d) => ({g:s.g + d.gross, w:s.w + d.wht, n:s.n + d.net}), {g:0,w:0,n:0});
  const ewht = liveOnly(rows).filter((d) => d.channel === 'e_wht').length;
  return (STATE.sel ? paymentDetail(STATE.sel) : '') + card({
    title:'ใบสำคัญจ่าย', sub: thPeriod(STATE.period) + ' · ' + countNote(rows, 'รายการ')
      + (ewht ? ' (นำส่งผ่าน e-Withholding Tax ' + ewht + ' รายการ)' : ''),
    actions: btn('new:payment', '+ จ่ายชำระเจ้าหนี้', periodIsOpen() ? 'primary' : 'disabled'),
    filters: listFilters('payments', 'ค้นหาเลขที่ ผู้ขาย หรือรายการตั้งหนี้', base),
    body: tbl({
      cols:[{t:'เลขที่'},{t:'วันที่'},{t:'ผู้ขาย'},{t:'อ้างตั้งหนี้'},{t:'ช่องทาง'},{t:'ก่อนหัก',a:'r'},{t:'หัก ณ ที่จ่าย',a:'r'},{t:'จ่ายสุทธิ',a:'r'},{t:'หนังสือรับรอง'},{t:'สถานะ'}],
      rows: rows.map((d) => [{mono:d.no}, thDateNum(d.date), d.partnerName,
        {mono:d.billNo + (d.batchNo ? ' · ' + d.batchNo : '')},
        d.channel === 'e_wht' ? {st:['open','e-Withholding']} : {st:['draft','หักเอง']},
        {n:d.gross}, {n:d.wht}, {n:d.net},
        d.certNo ? {mono:d.certNo} : (d.wht ? {dim:'ธนาคารออกให้'} : {dim:'—'}), docStatusCell('payment', d)]),
      rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + r[0].mono + '" title="คลิกเพื่อดูรายละเอียด พิมพ์ หรือยกเลิก"',
      foot: ['รวม','','','','', {n:t.g}, {n:t.w}, {n:t.n}, '', ''],
      empty:'ยังไม่มีการจ่ายชำระในงวดนี้',
    }),
    foot: 'รายการที่นำส่งผ่าน e-Withholding Tax ธนาคารนำส่งและออกหลักฐานให้ ระบบจึงไม่ออก 50 ทวิ ซ้ำ และตัดออกจากแบบ ภ.ง.ด. โดยอัตโนมัติ',
  });
}

/* ===================================================================
   ธนาคารและเงินสด
   =================================================================== */
function scCashFlow() {
  const cf = cashFlow(pStart(), pEnd());
  const sec = (title, amount, detail) => {
    const keys = Object.keys(detail).filter((k) => detail[k] !== 0)
      .sort((a, b) => Math.abs(detail[b]) - Math.abs(detail[a]));
    return '<tr class="fs-h2"><td colspan="2">' + esc(title) + '</td></tr>'
      + keys.map((k) => '<tr><td class="ind">' + esc(k) + '</td><td class="num' + (detail[k] < 0 ? ' neg' : '') + '">' + fmt(detail[k]) + '</td></tr>').join('')
      + '<tr class="fs-s"><td>เงินสดสุทธิจาก' + esc(title) + '</td><td class="num' + (amount < 0 ? ' neg' : '') + '">' + fmt(amount) + '</td></tr>';
  };
  return card({
    title:'งบกระแสเงินสด', sub: thPeriod(STATE.period) + ' · แสดงตามวิธีทางตรง',
    body: '<div class="scroll"><table class="fs"><tbody>'
      + '<tr class="fs-h"><td>เงินสดและรายการเทียบเท่าเงินสดต้นงวด</td><td class="num">' + fmt(cf.opening) + '</td></tr>'
      + sec('กิจกรรมดำเนินงาน', cf.operating, cf.detail.operating)
      + sec('กิจกรรมลงทุน', cf.investing, cf.detail.investing)
      + sec('กิจกรรมจัดหาเงิน', cf.financing, cf.detail.financing)
      + '<tr class="fs-s"><td>เงินสดเพิ่มขึ้น (ลดลง) สุทธิ</td><td class="num' + (cf.net < 0 ? ' neg' : '') + '">' + fmt(cf.net) + '</td></tr>'
      + '<tr class="fs-t"><td>เงินสดและรายการเทียบเท่าเงินสดปลายงวด</td><td class="num">' + fmt(cf.closing) + '</td></tr>'
      + '</tbody></table></div>',
    foot: cf.unexplained === 0
      ? 'ตรวจแล้ว: ต้นงวด + การเปลี่ยนแปลงสุทธิ = ปลายงวด พอดี ไม่มีส่วนที่อธิบายไม่ได้'
      : 'พบส่วนที่อธิบายไม่ได้ ' + fmt(cf.unexplained) + ' บาท',
  });
}

/* ===================================================================
   บัญชีแยกประเภท
   =================================================================== */
/** การ์ดใบสำคัญ — ใช้ทั้งสมุดรายวันรวมและสมุดรายวันแต่ละเล่ม */
const ENTRY_SOURCE_SCREEN = { invoice:'invoices', receipt:'receipts', creditNote:'creditnotes', debitNote:'debitnotes',
  bill:'bills', payment:'payments', expense:'expenses', goodsReceipt:'goodsreceipts', payroll:'payroll',
  depreciation:'deprec', import:'import' };
ENTRY_SOURCE_SCREEN.cashSale = 'cashsales';
function entryCard(no) {
  const e = DB.entries.find((x) => x.no === no);
  if (!e) return '';
  /* ใบสำคัญที่เกิดจากเอกสาร กลับรายการที่ใบสำคัญตรง ๆ ไม่ได้ ต้องไปยกเลิกที่เอกสาร
     ไม่งั้นบัญชีกลับแล้วแต่ลูกหนี้รายตัว สต๊อก และทะเบียนภาษียังค้างอยู่ */
  const from = ENTRY_FROM[e.src];
  const srcAct = ENTRY_SOURCE_SCREEN[e.src];
  return card({
    title:'ใบสำคัญ ' + e.no, sub: thDate(e.date) + ' · ' + JOURNAL_BOOKS[journalOf(e)].label + ' · ' + e.desc,
    actions: printBtn('entry', e.no)
      + (srcAct && e.srcId ? btn('open:' + srcAct + ':' + e.srcId, 'ไปที่' + from[0]) : '')
      + (e.status === 'posted' && !from ? btn('rev:' + e.no, 'กลับรายการ') : '') + btn('sel:', 'ปิด'),
    body: tbl({
      cols:[{t:'#',a:'c'},{t:'รหัสบัญชี'},{t:'ชื่อบัญชี'},{t:'คู่ค้า'},{t:'คำอธิบาย'},{t:'เดบิต',a:'r'},{t:'เครดิต',a:'r'}],
      rows: e.lines.map((l) => [{c:String(l.n)}, {mono:l.acc}, acc(l.acc).name,
        l.partner ? l.partner : {dim:'—'}, l.memo || '', {n:l.dr}, {n:l.cr}]),
      foot: ['','','','','รวม', {n:e.total}, {n:e.total}],
    }),
    foot: e.status === 'reversed'
      ? 'รายการนี้ถูกกลับด้วย ' + e.reversedBy + ' — เหตุผล: ' + (e.reason || '')
      : from && e.status === 'posted'
      ? 'ใบสำคัญนี้เกิดจาก' + from[0] + ' — ' + from[1]
      : 'ใบสำคัญที่ลงบัญชีแล้วแก้ไม่ได้ ถ้าผิดต้องกลับรายการเท่านั้น (พ.ร.บ.การบัญชี 2543 มาตรา 20)'
        + (e.src === 'manual' ? ' · ใบนี้บันทึกด้วยมือ' + (e.srcId ? ' อ้างอิง ' + e.srcId : '') : ''),
  });
}

function scJournals() {
  const rows = DB.entries.filter((e) => periodOf(e.date) === STATE.period
    && (hit(e.no) || hit(e.desc))).slice().reverse();
  return (STATE.sel ? entryCard(STATE.sel) : '') + card({
    title:'สมุดรายวันรวมทุกเล่ม', sub: thPeriod(STATE.period) + ' · ' + rows.length + ' ใบสำคัญ',
    filters: searchBox('ค้นหาเลขที่หรือคำอธิบาย'),
    body: tbl({
      cols:[{t:'เลขที่'},{t:'วันที่'},{t:'สมุด'},{t:'ประเภท'},{t:'คำอธิบาย'},{t:'ที่มา'},{t:'ยอด',a:'r'},{t:'สถานะ'}],
      rows: rows.map((e) => [{mono:e.no}, thDateNum(e.date), JOURNAL_BOOKS[journalOf(e)].label.replace('สมุดรายวัน', ''),
        JE_TYPE[e.type] || e.type, e.desc, e.srcId ? {mono:e.srcId} : {dim:'—'}, {n:e.total}, statusPill(e.status)]),
      rowAttr: (r) => 'class="row-link" data-act="sel:' + r[0].mono + '"',
      empty:'ไม่มีใบสำคัญในงวดนี้',
    }),
    foot:'บันทึกรายการด้วยมือได้ที่เมนู บัญชี → สมุดรายวันแต่ละเล่ม',
  });
}

/* ===================================================================
   สมุดรายวันเฉพาะ 5 เล่ม — หน้าตาเหมือนสมุดจริง หัวใบสำคัญตามด้วยเดบิตและเครดิต
   =================================================================== */
const BOOK_SCREEN = { general:'jgeneral', purchase:'jpurchase', sales:'jsales', payment:'jpayment', receipt:'jreceipt' };
const BOOK_NOTE = {
  general: 'รายการที่ไม่ใช่การซื้อขายเงินเชื่อและไม่มีเงินเข้าออก เช่น ตั้งค้างจ่าย ค่าเสื่อมราคา เงินเดือน ปรับปรุง กลับรายการ และโอนเงินระหว่างบัญชีของบริษัทเอง',
  purchase: 'ซื้อเงินเชื่อ — ใบรับสินค้าและตั้งหนี้ผู้ขายลงเล่มนี้ให้เอง บันทึกเองได้เฉพาะรายการที่ไม่มีเงินออก เช่น ตั้งค่าใช้จ่ายค้างจ่าย',
  sales: 'ขายเงินเชื่อ — ใบกำกับภาษี ใบลดหนี้ และใบเพิ่มหนี้ลงเล่มนี้ให้เอง บันทึกเองได้เฉพาะรายการที่ไม่มีเงินเข้า เช่น รายได้ค้างรับ',
  payment: 'ทุกรายการที่มีเงินออก — ใบสำคัญจ่าย ค่าใช้จ่าย ใบเตรียมจ่าย และการนำส่งภาษีลงเล่มนี้ให้เอง',
  receipt: 'ทุกรายการที่มีเงินเข้า — ใบเสร็จรับเงินลงเล่มนี้ให้เอง บันทึกเองได้สำหรับเงินเข้าที่ไม่มีเอกสารขาย เช่น ดอกเบี้ยรับ',
};

function journalBookScreen(book) {
  const cfg = JOURNAL_BOOKS[book];
  /* เรียงตามวันที่แล้วตามเลขที่ เหมือนสมุดที่เขียนต่อกันไปทีละวัน */
  const list = DB.entries.filter((e) => journalOf(e) === book && periodOf(e.date) === STATE.period
    && (hit(e.no) || hit(e.desc) || hit(e.srcId || '')))
    .slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.no < b.no ? -1 : a.no > b.no ? 1 : 0));
  const manual = list.filter((e) => e.src === 'manual').length;
  const rows = [];
  let dr = 0, cr = 0;
  list.forEach(function (e) {
    rows.push({ head: e });
    e.lines.forEach(function (l) { rows.push({ line: l }); dr += l.dr; cr += l.cr; });
  });
  return (STATE.sel ? entryCard(STATE.sel) : '') + card({
    title: cfg.label,
    sub: thPeriod(STATE.period) + ' · ' + list.length + ' ใบสำคัญ' + (manual ? ' · บันทึกเอง ' + manual + ' ใบ' : ''),
    actions: btn('jv:' + book, '+ สร้าง' + cfg.voucher, periodIsOpen() ? 'primary' : 'disabled'),
    filters: searchBox('ค้นหาเลขที่ คำอธิบาย หรือเอกสารต้นทาง'),
    body: tbl({
      cols:[{t:'วันที่'},{t:'เลขที่'},{t:'บัญชี / คำอธิบาย'},{t:'อ้างอิง'},{t:'เดบิต',a:'r'},{t:'เครดิต',a:'r'},{t:'สถานะ'}],
      rows: rows,
      render: function (r) {
        if (r.head) {
          const e = r.head;
          return '<td>' + thDateNum(e.date) + '</td><td class="mono">' + esc(e.no) + '</td>'
            + '<td>' + esc(e.desc) + '</td>'
            + '<td class="mono">' + esc(e.srcId || (e.src === 'manual' ? 'บันทึกเอง' : '')) + '</td>'
            + '<td></td><td></td>' + cell(statusPill(e.status));
        }
        const l = r.line;
        return '<td></td><td></td><td class="' + (l.dr ? 'acc-dr' : 'acc-cr') + '">'
          + '<span class="mono">' + esc(l.acc) + '</span> ' + esc(acc(l.acc).name)
          + (l.partner ? ' <span class="dim">· ' + esc(l.partner) + '</span>' : '') + '</td>'
          + '<td class="dim">' + esc(l.memo || '') + '</td>' + money(l.dr) + money(l.cr) + '<td></td>';
      },
      rowAttr: (r) => (r.head ? 'class="je-h row-link" data-act="sel:' + r.head.no + '"' : 'class="je-l"'),
      foot: ['', '', 'รวม ' + list.length + ' ใบสำคัญ', '', {n:dr}, {n:cr}, ''],
      empty: 'ไม่มีรายการใน' + cfg.label + 'งวดนี้',
      emptyAction: periodIsOpen() ? btn('jv:' + book, 'สร้าง' + cfg.voucher + 'ใบแรก', 'primary') : '',
    }),
    foot: BOOK_NOTE[book] + ' · บัญชีคุม (ลูกหนี้ เจ้าหนี้ ภาษีซื้อ ภาษีขาย ภาษีหัก ณ ที่จ่ายค้างนำส่ง พักรับสินค้า) ต้องเกิดจากเอกสารเท่านั้น',
  });
}
const JE_TYPE = { sales:'ขาย', purchase:'ซื้อ', receipt:'รับเงิน', payment:'จ่ายเงิน',
  general:'ทั่วไป', adjustment:'ปรับปรุง', payroll:'เงินเดือน', asset:'ทรัพย์สิน',
  inventory:'สินค้า', opening:'ยอดยกมา', closing:'ปิดบัญชี' };

function scLedger() {
  const code = STATE.drill || accBySub('bank');
  const a = acc(code);
  const from = pStart(), to = pEnd();
  let bal = balanceOf(code, addDays(from, -1));
  const opening = bal;
  const rows = [];
  DB.entries.filter((e) => LIVE(e) && e.date >= from && e.date <= to)
    .slice().sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0))
    .forEach(function (e) {
      e.lines.forEach(function (l) {
        if (l.acc !== code) return;
        bal += l.dr - l.cr;
        rows.push([thDateNum(e.date), {mono:e.no}, e.desc, l.partner || '', {n:l.dr}, {n:l.cr}, {n:bal}]);
      });
    });
  const opts = DB.accounts.filter((x) => x.postable)
    .map((x) => '<option value="' + x.code + '"' + (x.code === code ? ' selected' : '') + '>'
      + esc(x.code + ' ' + x.name) + '</option>').join('');
  return card({
    title:'บัญชีแยกประเภท', sub: a.code + ' ' + a.name + ' · ' + thPeriod(STATE.period),
    filters: '<select id="accSel" class="search">' + opts + '</select>',
    body: '<div class="reco"><div><span>ยอดยกมา</span><b>' + fmt(opening) + '</b></div>'
      + '<div class="gt"><span>ยอดยกไป</span><b>' + fmt(bal) + '</b></div></div>'
      + tbl({
        cols:[{t:'วันที่'},{t:'ใบสำคัญ'},{t:'คำอธิบาย'},{t:'คู่ค้า'},{t:'เดบิต',a:'r'},{t:'เครดิต',a:'r'},{t:'คงเหลือ',a:'r'}],
        rows: rows,
        empty:'บัญชีนี้ไม่มีความเคลื่อนไหวในงวดนี้',
      }),
    foot:'ยอดคงเหลือแสดงเป็นเดบิตเป็นบวก เครดิตเป็นลบ ตามหลักการบันทึกสองด้าน',
  });
}

function scTrialBalance() {
  const tb = trialBalance(pStart(), pEnd());
  return card({
    title:'งบทดลอง', sub: thPeriod(STATE.period) + ' · ' + tb.rows.length + ' บัญชีที่มีความเคลื่อนไหว',
    actions: btn('print', 'พิมพ์'),
    body: tbl({
      cols:[{t:'รหัส'},{t:'ชื่อบัญชี'},{t:'ยอดยกมา',a:'r'},{t:'เดบิต',a:'r'},{t:'เครดิต',a:'r'},{t:'ยอดยกไป',a:'r'}],
      rows: tb.rows.map((r) => [{mono:r.code}, r.name, {n:r.opening}, {n:r.dr}, {n:r.cr}, {n:r.closing}]),
      rowAttr: (r, i) => 'class="row-link" data-act="' + peekAct({ kind:'acc', acc: tb.rows[i].code, from: pStart(), to: pEnd(),
        expectRaw: tb.rows[i].closing }) + '" title="คลิกเพื่อดูรายการที่ประกอบเป็นยอดนี้"',
      foot: ['','รวม','', {n:tb.totalDr}, {n:tb.totalCr}, ''],
    }),
    foot: tb.balanced ? 'เดบิตรวมเท่ากับเครดิตรวมพอดี — คลิกบรรทัดใดก็ได้เพื่อดูรายการที่ประกอบเป็นยอด พร้อมตรวจว่าบวกกันแล้วตรง'
                      : 'ไม่สมดุล ต่างกัน ' + fmt(tb.totalDr - tb.totalCr) + ' บาท',
  });
}

function scCoa() {
  const to = pEnd();
  const TYPE_TH = { asset:'สินทรัพย์', liability:'หนี้สิน', equity:'ส่วนของผู้ถือหุ้น', revenue:'รายได้', expense:'ค่าใช้จ่าย' };
  const order = ['asset','liability','equity','revenue','expense'];
  let body = '';
  order.forEach(function (t) {
    const list = DB.accounts.filter((a) => a.type === t && (hit(a.code) || hit(a.name)));
    if (!list.length) return;
    body += '<div class="sub-h">' + TYPE_TH[t] + ' — ' + list.length + ' บัญชี</div>'
      + tbl({
        cols:[{t:'รหัส'},{t:'ชื่อบัญชี'},{t:'ประเภทย่อยที่ระบบใช้ผูก'},{t:'ลงรายการได้'},{t:'ยอด ณ ' + thDateNum(to),a:'r'},{t:''}],
        rows: list.map((a) => [{mono:a.code}, (a.postable ? '' : '▸ ') + a.name + (a.isDefault ? ' · หลัก' : '') + (a.custom ? ' · เพิ่มเอง' : ''),
          {dim:a.subType}, a.postable ? {c:'ได้'} : {dim:'หัวข้อ'}, {n: a.postable ? balanceOf(a.code, to) : 0},
          {html: btn('acct:edit:' + a.code, 'แก้ไข')}]),
        rowAttr: (r, i) => (list[i].postable ? 'class="row-link" data-act="drill:' + list[i].code + '"' : ''),
      });
  });
  return card({
    title:'ผังบัญชี', sub: DB.accounts.length + ' บัญชี ครบทั้ง 5 หมวดตามที่กรมพัฒนาธุรกิจการค้ากำหนด',
    actions: btn('acct:new', '+ เพิ่มบัญชี', 'primary'),
    filters: searchBox('ค้นหารหัสหรือชื่อบัญชี'),
    body: body || '<div class="empty">ไม่พบบัญชีที่ค้นหา</div>',
    foot:'คอลัมน์ "ประเภทย่อย" คือกุญแจที่ระบบใช้เลือกบัญชีอัตโนมัติเวลาออกเอกสาร ทำให้เปลี่ยนรหัสบัญชีได้โดยไม่ต้องแก้โค้ด',
  });
}

/* ===================================================================
   ภาษี
   =================================================================== */
function nextMonthDay(period, day) {
  let [y, m] = period.split('-').map(Number);
  m += 1; if (m > 12) { m = 1; y += 1; }
  return y + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

function vatRegister(kind) {
  const isOut = kind === 'vat_output';
  /* เอกสารที่ยกเลิกยังต้องอยู่ในรายงานภาษี ยอดเป็นศูนย์และเขียนว่า "ยกเลิก" เลขที่จะได้เรียงต่อกันไม่ขาดช่วง */
  const rows = DB.taxTx.filter((t) => t.kind === kind && t.period === STATE.period);
  const voided = rows.filter((t) => t.void).length;
  const base = rows.reduce((s, t) => s + t.base, 0);
  const tax  = rows.reduce((s, t) => s + t.tax, 0);
  const nonClaim = rows.reduce((s, t) => s + (t.nonClaimable || 0), 0);
  return card({
    title: isOut ? 'รายงานภาษีขาย' : 'รายงานภาษีซื้อ',
    sub: thPeriod(STATE.period) + ' · ' + (rows.length - voided) + ' รายการ'
      + (voided ? ' · ยกเลิก ' + voided + ' ใบ' : '') + ' · '
      + (isOut ? 'ตามมาตรา 87 (1)' : 'ตามมาตรา 87 (2)'),
    actions: btn('print', 'พิมพ์'),
    body: tbl({
      cols:[{t:'ลำดับ',a:'c'},{t:'วันที่'},{t:'เลขที่ใบกำกับ'},{t:'ชื่อผู้' + (isOut ? 'ซื้อ' : 'ขาย')},
        {t:'เลขประจำตัวผู้เสียภาษี'},{t:'สาขา'},{t:'มูลค่า',a:'r'},{t:'ภาษี',a:'r'}]
        .concat(isOut ? [] : [{t:'หมายเหตุ'}]),
      /* ภาษีซื้อ: วันที่ตามใบกำกับของผู้ขาย (ขอคืนในงวดที่บันทึก ซึ่งอาจเป็นเดือนถัดมา) */
      rows: rows.map((t, i) => [{c:String(i + 1)}, thDateNum(!isOut && t.invDate ? t.invDate : t.date), {mono:t.docNo},
        t.void ? {html: esc(t.partnerName) + ' <span class="st void">ยกเลิก</span>'}
          : t.partnerName + (t.docType === 'credit_note' ? ' (ใบลดหนี้อ้าง ' + t.refDoc + ')' : '')
            + (t.docType === 'debit_note' ? ' (ใบเพิ่มหนี้อ้าง ' + t.refDoc + ')' : ''),
        {mono:t.taxId}, t.branch === '00000' ? 'สนญ.' : (t.branch || '—'),
        {n:t.base}, {n:t.tax}]
        .concat(isOut ? [] : [t.void ? {dim:'ยกเลิก: ' + (t.voidReason || '')}
          : t.nonClaimable ? {dim:'ภาษีต้องห้าม ' + fmt(t.nonClaimable)} : {dim:'ขอคืนได้'}])),
      foot: ['','','','รวม','','', {n:base}, {n:tax}].concat(isOut ? [] : ['']),
      empty:'ไม่มีรายการในงวดนี้',
    }),
    foot: isOut
      ? 'ยอดนี้ต้องตรงกับบัญชีภาษีขายในงบทดลองเสมอ ระบบตรวจให้ทุกครั้งในหน้าแดชบอร์ด'
      : (nonClaim ? 'มีภาษีซื้อต้องห้าม ' + fmt(nonClaim) + ' บาท ที่ไม่นำไปหักในแบบ ภ.พ.30 และบันทึกเป็นค่าใช้จ่ายแล้ว'
                  : 'ภาษีซื้อทั้งหมดในงวดนี้ขอคืนได้'),
  });
}

function scPp30() {
  const f = DB.docs.filing.find((x) => x.form === 'PP30' && x.period === STATE.period);
  const r = vatReturnOf(STATE.period);
  /* ยื่นแล้วใช้ตัวเลขที่ยื่นจริง (แบบเก่าก่อนมียอดยกมาไม่มี carryIn/diff ให้คำนวณจากยอดที่ยื่น) */
  const v = f ? { outBase: f.outBase, outZero: f.outZero || 0, outExempt: f.outExempt || 0, outTax: f.outTax, inBase: f.inBase,
    inTax: f.inTax, diff: f.diff != null ? f.diff : f.outTax - f.inTax, carryIn: f.carryIn || 0, net: f.payable,
    refund: f.refund || 0, carryOut: f.carryOut != null ? f.carryOut : (f.payable < 0 ? -f.payable : 0) }
    : Object.assign({ refund: 0, carryOut: r.overpaid }, r);
  const due = nextMonthDay(STATE.period, 15);
  const dueE = nextMonthDay(STATE.period, 23);
  const nonVat = DB.company.vatRegistered === false;

  const line = (n, label, val, cls) =>
    '<tr class="' + (cls || '') + '"><td class="ctr dim">' + n + '</td><td>' + esc(label)
    + '</td><td class="num' + (val < 0 ? ' neg' : '') + '">' + fmt(val) + '</td></tr>';

  return card({
    title:'แบบแสดงรายการภาษีมูลค่าเพิ่ม ภ.พ.30',
    sub:'ประจำเดือน ' + thPeriod(STATE.period) + ' · ' + DB.company.name + ' · สำนักงานใหญ่',
    actions: f ? btn('print', 'พิมพ์แบบ')
               : nonVat ? '<span class="st draft">กิจการไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม</span>'
               : btn('run:pp30', 'ยื่นแบบและปิดภาษีงวดนี้', periodIsOpen() ? 'primary' : 'disabled'),
    body: '<div class="scroll"><table class="fs"><tbody>'
      + '<tr class="fs-h"><td colspan="3">ยอดขายและภาษีขาย</td></tr>'
      + line(1, 'ยอดขายในเดือนนี้', v.outBase + v.outZero + v.outExempt)
      + line(2, 'หัก ยอดขายที่เสียภาษีอัตราร้อยละ 0', v.outZero)
      + line(3, 'หัก ยอดขายที่ได้รับยกเว้น', v.outExempt)
      + line(4, 'ยอดขายที่ต้องเสียภาษี', v.outBase)
      + line(5, 'ภาษีขายเดือนนี้', v.outTax, 'fs-s')
      + '<tr class="fs-h"><td colspan="3">ยอดซื้อและภาษีซื้อ</td></tr>'
      + line(6, 'ยอดซื้อที่มีสิทธินำภาษีซื้อมาหัก', v.inBase)
      + line(7, 'ภาษีซื้อเดือนนี้', v.inTax, 'fs-s')
      + '<tr class="fs-h"><td colspan="3">การคำนวณภาษี</td></tr>'
      + (v.diff >= 0 ? line(8, 'ภาษีที่ต้องชำระเดือนนี้', v.diff) : line(9, 'ภาษีที่ชำระเกินเดือนนี้', -v.diff))
      + line(10, 'ภาษีที่ชำระเกินยกมา', v.carryIn)
      + (v.net >= 0
          ? line(11, 'ภาษีสุทธิที่ต้องชำระ', v.net, 'fs-t')
          : line(12, 'ภาษีสุทธิที่ชำระเกิน' + (v.refund ? ' (ขอคืนเป็นเงินสด)' : ' (ยกไปเครดิตเดือนถัดไป)'), -v.net, 'fs-t'))
      + '</tbody></table></div>'
      + '<div class="reco">'
      + '<div><span>กำหนดยื่นแบบกระดาษ</span><b>' + thDate(due) + '</b></div>'
      + '<div><span>กำหนดยื่นผ่านอินเทอร์เน็ต (ขยาย 8 วัน)</span><b>' + thDate(dueE) + '</b></div>'
      + (v.net < 0 ? '<div><span>' + (v.refund ? 'ขอคืนเป็นเงินสด' : 'ยกไปหักเดือนถัดไป') + '</span><b>'
          + fmt(v.refund || v.carryOut) + '</b></div>' : '')
      + (f ? '<div class="gt"><span>สถานะ</span><b>ยื่นแล้วเมื่อ ' + thDate(f.filedDate)
             + (f.entryNo ? ' · ใบสำคัญ ' + f.entryNo : ' · ไม่มียอดต้องลงบัญชี') + '</b></div>'
           : '<div class="gt"><span>สถานะ</span><b>ยังไม่ได้ยื่น</b></div>')
      + '</div>',
    foot: nonVat ? 'กิจการไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม จึงไม่ต้องยื่น ภ.พ.30 — เปลี่ยนได้ที่ข้อมูลบริษัท'
      : 'เมื่อยื่นแบบ ระบบจะปิดบัญชีภาษีขายและภาษีซื้อของงวดเป็นศูนย์ หักภาษีที่ชำระเกินยกมา แล้วตั้งเป็นภาษีค้างชำระหรือภาษีขอคืน ตามผลการคำนวณ',
  });
}

function scPnd() {
  const forms = [
    ['PND1', 'ภ.ง.ด.1', 'ภาษีหัก ณ ที่จ่ายจากเงินเดือนและค่าจ้าง มาตรา 40(1)'],
    ['PND3', 'ภ.ง.ด.3', 'ผู้รับเงินเป็นบุคคลธรรมดา'],
    ['PND53', 'ภ.ง.ด.53', 'ผู้รับเงินเป็นนิติบุคคล'],
  ];
  let body = '';
  forms.forEach(function (F) {
    const filed = DB.docs.filing.find((x) => x.form === F[0] && x.period === STATE.period);
    const rows = DB.taxTx.filter((t) => t.kind === 'wht' && t.period === STATE.period
      && t.form === F[0] && t.channel === 'manual' && !t.void);
    const excl = DB.taxTx.filter((t) => t.kind === 'wht' && t.period === STATE.period
      && t.form === F[0] && t.channel === 'e_wht' && !t.void);
    const total = rows.reduce((s, t) => s + t.tax, 0);
    body += '<div class="sub-h">' + F[1] + ' — ' + F[2]
      + '<span class="grow"></span>'
      + (filed ? '<span class="st paid">ยื่นแล้ว ' + thDateNum(filed.filedDate) + '</span>'
               : (rows.length ? btn('run:pnd:' + F[0], 'ยื่น ' + F[1], periodIsOpen() ? 'primary' : 'disabled')
                              : '<span class="st draft">ไม่มีรายการต้องยื่น</span>'))
      + '</div>'
      + tbl({
        cols:[{t:'วันที่'},{t:'ผู้รับเงิน'},{t:'เลขประจำตัวผู้เสียภาษี'},{t:'ประเภทเงินได้'},{t:'อัตรา',a:'r'},{t:'ฐานภาษี',a:'r'},{t:'ภาษีที่หัก',a:'r'}],
        rows: rows.map((t) => [thDateNum(t.date), t.partnerName, t.taxId ? {mono:t.taxId} : {dim:'—'},
          t.incomeType, t.rate ? {c:t.rate + '%'} : {dim:'ตามขั้น'}, {n:t.base}, {n:t.tax}]),
        foot: ['','','','','รวม', '', {n:total}],
        empty:'ไม่มีรายการที่ต้องยื่นในแบบนี้',
      })
      + (excl.length ? '<div class="note">กันออกจากแบบนี้ ' + excl.length + ' รายการ รวม '
          + fmt(excl.reduce((s, t) => s + t.tax, 0))
          + ' บาท เพราะนำส่งผ่าน e-Withholding Tax แล้ว ธนาคารเป็นผู้นำส่งและออกหลักฐานให้</div>' : '');
  });
  return card({
    title:'แบบภาษีหัก ณ ที่จ่าย', sub: thPeriod(STATE.period) + ' · กำหนดยื่นภายในวันที่ 7 ของเดือนถัดไป (ยื่นออนไลน์ถึงวันที่ 15)',
    body: body,
    foot:'ระบบแยกช่องทางการนำส่งไว้ตั้งแต่ตอนจ่ายเงิน จึงไม่มีทางนำส่งซ้ำหรือออกหนังสือรับรองซ้ำ',
  });
}

function scTaxCal() {
  const p = STATE.period;
  const items = [
    ['ภ.ง.ด.1', 'นำส่งภาษีหัก ณ ที่จ่ายจากเงินเดือน', nextMonthDay(p, 7), nextMonthDay(p, 15)],
    ['ภ.ง.ด.3', 'นำส่งภาษีหัก ณ ที่จ่าย ผู้รับเป็นบุคคลธรรมดา', nextMonthDay(p, 7), nextMonthDay(p, 15)],
    ['ภ.ง.ด.53', 'นำส่งภาษีหัก ณ ที่จ่าย ผู้รับเป็นนิติบุคคล', nextMonthDay(p, 7), nextMonthDay(p, 15)],
    ['ภ.พ.30', 'ยื่นแบบภาษีมูลค่าเพิ่มประจำเดือน', nextMonthDay(p, 15), nextMonthDay(p, 23)],
    ['เงินสมทบประกันสังคม', 'นำส่งเงินสมทบผู้ประกันตนมาตรา 33', nextMonthDay(p, 15), nextMonthDay(p, 15)],
  ];
  /* กำหนดรายปีนับจากรอบบัญชีของงวดที่ดูอยู่ — บริษัทที่รอบบัญชีไม่ตรงปีปฏิทินก็ได้วันที่ถูก */
  const fy = fiscalYearOf(pEnd());
  const monthEndAfter = (date, n) => {
    let [y, m] = date.split('-').map(Number);
    m += n; while (m > 12) { m -= 12; y += 1; }
    return endOfMonth(y + '-' + String(m).padStart(2, '0') + '-01');
  };
  const fyEnd = fy ? fy.end : pEnd();
  const halfEnd = fy && fy.periods[5] ? fy.periods[5].end : monthEndAfter(fyEnd, -6);
  const annual = [
    ['ภ.ง.ด.51', 'ประมาณการกำไรสุทธิครึ่งรอบบัญชี — ประมาณต่ำกว่าจริงเกินร้อยละ 25 มีเงินเพิ่มร้อยละ 20', monthEndAfter(halfEnd, 2)],
    ['ภ.ง.ด.50', 'แบบแสดงรายการภาษีเงินได้นิติบุคคลประจำปี ภายใน 150 วันนับแต่วันสิ้นรอบบัญชี', addDays(fyEnd, 150)],
    ['งบการเงิน (DBD e-Filing)', 'นำส่งงบการเงินต่อกรมพัฒนาธุรกิจการค้าภายใน 5 เดือน', monthEndAfter(fyEnd, 5)],
    ['บอจ.5', 'สำเนาบัญชีรายชื่อผู้ถือหุ้น ภายใน 14 วันนับแต่วันประชุมสามัญ (ประชุมภายใน 4 เดือน)', addDays(monthEndAfter(fyEnd, 4), 14)],
  ];
  const status = (form) => {
    const map = { 'ภ.ง.ด.1':'PND1', 'ภ.ง.ด.3':'PND3', 'ภ.ง.ด.53':'PND53', 'ภ.พ.30':'PP30' };
    const k = map[form];
    if (!k) return {dim:'ทำนอกระบบ'};
    return DB.docs.filing.find((f) => f.form === k && f.period === p)
      ? {st:['paid','ยื่นแล้ว']} : {st:['wait','ยังไม่ยื่น']};
  };
  return card({
    title:'ปฏิทินภาษีและการนำส่ง', sub:'อ้างอิงงวด ' + thPeriod(p),
    body: '<div class="sub-h">รายเดือน</div>'
      + tbl({
        cols:[{t:'แบบ'},{t:'เรื่อง'},{t:'ยื่นกระดาษภายใน'},{t:'ยื่นออนไลน์ภายใน'},{t:'สถานะ'}],
        rows: items.map((i) => [i[0], i[1], thDate(i[2]), thDate(i[3]), status(i[0])]),
      })
      + '<div class="sub-h">รายปีของรอบบัญชี ' + (fy ? fy.label : DB.company.fiscalYear) + '</div>'
      + tbl({
        cols:[{t:'แบบ'},{t:'เรื่อง'},{t:'กำหนดภายใน'}],
        rows: annual.map((i) => [i[0], i[1], thDate(i[2])]),
      }),
    foot:'วันครบกำหนดที่ตรงวันหยุดราชการให้เลื่อนเป็นวันทำการถัดไป ระบบเก็บปฏิทินวันหยุดธนาคารไว้แล้วในฐานข้อมูลเต็ม',
  });
}

/* ===================================================================
   สินค้าคงคลัง
   =================================================================== */
/* ชื่อชนิดภาษีแบบสั้นในตาราง */
const ITEM_VAT_SHORT = { exclusive: 'ไม่รวมภาษี', inclusive: 'รวมภาษี', zero: '0%', exempt: 'ยกเว้น' };
function scItems() {
  const base = DB.items.filter((i) => hit(i.code) || hit(i.name) || hit(i.category) || (i.barcode && hit(i.barcode)));
  const list = base.filter((i) => chipPass('items', i));
  const value = DB.items.reduce((s, i) => s + (i.type === 'stock' ? i.value : 0), 0);
  const glInv = balBySub(['inventory'], pEnd());
  const low = DB.items.filter((i) => i.type === 'stock' && i.qty <= i.reorder);
  const stock = (i) => i.type === 'stock';
  return card({
    title:'ทะเบียนสินค้า', sub: DB.items.length + ' รายการ · ตีราคาด้วยวิธีถัวเฉลี่ยถ่วงน้ำหนัก',
    actions: btn('item:new', '+ เพิ่มสินค้าหรือบริการ', 'primary')
      + btn('masterimp:go:product', 'นำเข้าจากไฟล์ Excel')
      + btn('stock:new:opening', 'ตั้งยอดยกมา', periodIsOpen() ? '' : 'disabled')
      + btn('stock:new:count', 'ตรวจนับ', periodIsOpen() ? '' : 'disabled'),
    filters: listFilters('items', 'ค้นหารหัส ชื่อ หมวด หรือบาร์โค้ด', base),
    body: stockGapNote() + (low.length ? '<div class="note warn">ต่ำกว่าจุดสั่งซื้อ ' + low.length + ' รายการ: '
        + esc(low.map((i) => i.code).join(', ')) + '</div>' : '')
      + tbl({
        cols:[{t:'รหัส'},{t:'ชื่อสินค้า'},{t:'ประเภท'},{t:'หน่วย'},{t:'ราคาขาย',a:'r'},{t:'ภาษีขาย'},{t:'ราคาซื้อ',a:'r'},{t:'ภาษีซื้อ'},
          {t:'บาร์โค้ด'},{t:'คงเหลือ',a:'r'},{t:'ต้นทุนเฉลี่ย',a:'r'},{t:'มูลค่าคงเหลือ',a:'r'},{t:''}],
        rows: list.map((i) => [{mono:i.code},
          { html: esc(i.name) + (i.category && i.category !== 'ทั่วไป' ? '<div class="dim">' + esc(i.category) + '</div>' : '') },
          stock(i) ? ITEM_TYPES[i.type] : {dim: ITEM_TYPES[i.type] || i.type}, i.uom,
          {n:i.price}, {dim: ITEM_VAT_SHORT[i.sellVat || 'exclusive']},
          {n:i.buyPrice || 0}, {dim: ITEM_VAT_SHORT[i.buyVat || 'exclusive']},
          i.barcode ? {mono:i.barcode} : {dim:'—'},
          /* บริการและสินค้าไม่นับสต๊อกไม่มีคงเหลือ — ขีดชิดขวาตรงกับคอลัมน์ตัวเลข */
          stock(i) ? {n:M(String(i.qty)), cls: i.qty <= i.reorder ? 'bad' : ''} : {n:0},
          stock(i) ? {n:i.avgCost} : {n:0}, stock(i) ? {n:i.value} : {n:0},
          stock(i) ? {html: btn('stock:card:' + i.code, 'สต๊อกการ์ด')} : '']),
        rowAttr: (r) => 'class="row-link" data-act="item:edit:' + r[0].mono + '"',
        foot: ['','','','','','','','','','','รวมมูลค่าสินค้าคงเหลือ', {n:value}, ''],
        empty: DB.items.length ? 'ไม่พบสินค้าที่ค้นหา' : 'ยังไม่มีสินค้าในทะเบียน',
        emptyAction: btn('item:new', 'เพิ่มสินค้ารายการแรก', 'primary') + btn('masterimp:go:product', 'นำเข้าจากไฟล์ Excel'),
      })
      + '<div class="reco"><div><span>มูลค่าตามทะเบียนสินค้า</span><b>' + fmt(value) + '</b></div>'
      + '<div><span>ยอดบัญชีสินค้าคงเหลือในงบทดลอง</span><b>' + fmt(glInv) + '</b></div>'
      + '<div class="gt"><span>ผลต่าง</span><b>' + fmt(value - glInv) + '</b></div></div>',
    foot: (value === glInv ? 'ทะเบียนสินค้าตรงกับบัญชีคุมพอดี'
      : invPeriodic() && stockUnallocated(pEnd()) <= 0
      ? 'วิธีสิ้นงวด: ระหว่างเดือนบัญชีสินค้าคงเหลือยังไม่เปลี่ยน ปรับให้เท่าทะเบียนตอนกด "ปรับปรุงสินค้าปลายงวด" ในหน้าปิดงวด'
      : 'ยังไม่ตรงกัน — ตั้งยอดยกมาส่วนที่ยังไม่แยกรายตัว ระบบไม่ให้ปิดงวดจนกว่าจะตรง')
      + ' · กดที่แถวเพื่อแก้ไข · ราคาขาย/ซื้อเป็นราคาตามชนิดภาษีที่ตั้งไว้ · จำนวนคงเหลือเปลี่ยนด้วยเอกสารซื้อขาย หรือใบปรับปรุงสินค้า (ยอดยกมา ตรวจนับ ตัดจำหน่าย เบิกใช้)',
  });
}

function scStockMoves() {
  const rows = DB.docs.stockMove.filter((m) => periodOf(m.date) === STATE.period && (hit(m.item) || hit(m.src)))
    .slice().reverse();
  const inQ  = rows.filter((m) => m.dir === 'in').reduce((s, m) => s + m.cost, 0);
  const outQ = rows.filter((m) => m.dir === 'out').reduce((s, m) => s + m.cost, 0);
  return card({
    title:'ความเคลื่อนไหวสินค้า', sub: thPeriod(STATE.period) + ' · ' + rows.length + ' รายการ',
    filters: searchBox('ค้นหารหัสสินค้าหรือเลขที่เอกสาร'),
    body: tbl({
      cols:[{t:'วันที่'},{t:'สินค้า'},{t:'ทิศทาง'},{t:'จำนวน',a:'r'},{t:'มูลค่าต้นทุน',a:'r'},{t:'คงเหลือหลังรายการ',a:'r'},{t:'เอกสารอ้างอิง'}],
      rows: rows.map((m) => [thDateNum(m.date),
        m.item + ' ' + ((DB.items.find((i) => i.code === m.item) || {}).name || ''),
        m.dir === 'in' ? {st:['paid','รับเข้า']} : {st:['wait','จ่ายออก']},
        {n:M(String(m.qty))}, {n:m.cost}, {n:M(String(m.balance))}, {mono:m.src}]),
      foot: ['','','','รวมรับเข้า', {n:inQ}, {n:outQ}, 'รวมจ่ายออก'],
      empty:'ไม่มีความเคลื่อนไหวในงวดนี้',
    }),
    foot:'ทุกครั้งที่ออกใบกำกับภาษีที่มีสินค้า ระบบตัดสต๊อกและลงต้นทุนขายให้ในชุดเดียวกัน ไม่มีทางลืม',
  });
}

/** งวดที่ยกเลิกไปแล้วของเดือนนี้ — แสดงไว้ให้เห็นว่าเคยทำแล้วยกเลิก ไม่ใช่หายไปเฉย ๆ (หน้าค่าเสื่อมราคาใช้) */
function voidedRunsNote(coll) {
  const v = DB.docs[coll].filter((r) => r.period === STATE.period && r.status === 'void');
  return v.length ? '<div class="note">งวดนี้เคยทำแล้วยกเลิก ' + v.length + ' ครั้ง: '
    + v.map((r) => esc(r.entryNo) + ' (' + esc(r.voidReason || '') + ')').join(' · ') + '</div>' : '';
}

/* ===================================================================
   งบการเงิน
   =================================================================== */
function scBalanceSheet() {
  const to = pEnd();
  const bs = balanceSheet(to);
  return card({
    title:'งบแสดงฐานะการเงิน', sub: DB.company.name + ' · ณ วันที่ ' + thDate(to)
      + ' · จัดทำตาม ' + DB.company.standard,
    actions: btn('print', 'พิมพ์'),
    body: fsRows(bs.lines, { to }),
    foot: bs.diff === 0
      ? 'งบสมดุล — รวมสินทรัพย์เท่ากับรวมหนี้สินและส่วนของผู้ถือหุ้นพอดี (กำไรของงวดที่ยังไม่ปิดบัญชีรวมอยู่ในกำไรสะสมแล้ว)'
      : 'ไม่สมดุล ต่างกัน ' + fmt(bs.diff) + ' บาท',
  });
}

function scIncomeStatement() {
  const from = pStart(), to = pEnd();
  const mo = incomeStatement(from, to);
  const ytd = incomeStatement(yStart(), to);
  const pctOf = (v, base) => (base ? (v / base * 100).toFixed(1) + '%' : '—');
  return card({
    title:'งบกำไรขาดทุน', sub: DB.company.name + ' · สำหรับงวด ' + thPeriod(STATE.period)
      + ' และสะสมตั้งแต่ต้นปี',
    actions: btn('print', 'พิมพ์'),
    body: '<div class="scroll"><table class="fs"><thead><tr><th>รายการ</th>'
      + '<th class="r">' + esc(thPeriod(STATE.period)) + '</th><th class="r">% ของรายได้</th>'
      + '<th class="r">สะสมตั้งแต่ต้นปี</th><th class="r">% ของรายได้</th></tr></thead><tbody>'
      + mo.lines.map(function (L, i) {
          const y = ytd.lines[i];
          const cls = L.k === 't' ? 'fs-t' : L.k === 's' ? 'fs-s' : '';
          const pk = (v, f) => L.k === 'd' && L.sub ? ' peekable" data-act="' + peekAct({ kind:'subs', subs: L.sub, sign: L.sign,
            from: f, to, expect: v, label: L.label + (f === from ? ' · ' + thPeriod(STATE.period) : ' · สะสมตั้งแต่ต้นปี') }) : '';
          return '<tr class="' + cls + '"><td>' + esc(L.label) + '</td>'
            + '<td class="num' + (L.value < 0 ? ' neg' : '') + pk(L.value, from) + '">' + fmt(L.value) + '</td>'
            + '<td class="num dim">' + pctOf(L.value, mo.revenue) + '</td>'
            + '<td class="num' + (y.value < 0 ? ' neg' : '') + pk(y.value, yStart()) + '">' + fmt(y.value) + '</td>'
            + '<td class="num dim">' + pctOf(y.value, ytd.revenue) + '</td></tr>';
        }).join('')
      + '</tbody></table></div>',
    foot:'ค่าเสื่อมราคาที่แสดงเป็นตัวเลขทางบัญชี ส่วนตัวเลขทางภาษีเก็บแยกไว้ในทะเบียนทรัพย์สินเพื่อใช้กรอก ภ.ง.ด.50',
  });
}

/* ===================================================================
   ระบบ
   =================================================================== */
function scAudit() {
  const rows = DB.audit.filter((a) => hit(a.entity) || hit(a.id) || hit(a.action)).slice(0, 200);
  const ACT = { post:'ลงบัญชี', reverse:'กลับรายการ', issue:'ออกเอกสาร', create:'สร้าง',
    run:'ประมวลผล', file:'ยื่นแบบ', close:'ปิดงวด', reopen:'เปิดงวด', match:'กระทบยอด' };
  return card({
    title:'ร่องรอยการตรวจสอบ', sub:'บันทึกทุกการกระทำที่กระทบตัวเลข ลบไม่ได้ แก้ไม่ได้',
    filters: searchBox('ค้นหาประเภทเอกสารหรือเลขที่'),
    body: tbl({
      cols:[{t:'เวลา'},{t:'ผู้ใช้'},{t:'ประเภท'},{t:'อ้างอิง'},{t:'การกระทำ'},{t:'รายละเอียด'},{t:'เหตุผล'}],
      rows: rows.map((a) => [{mono:a.at.slice(0, 19).replace('T', ' ')}, a.user, a.entity, {mono:a.id},
        ACT[a.action] || a.action,
        a.after ? {dim: Object.keys(a.after).map((k) => k + ': ' + a.after[k]).join(' · ')} : {dim:'—'},
        a.reason ? a.reason : {dim:'—'}]),
      empty:'ยังไม่มีรายการ',
    }),
    foot:'แสดง ' + rows.length + ' รายการล่าสุด · ระบบเต็มเก็บถาวรในฐานข้อมูลพร้อมเลขอ้างอิงต่อเนื่องเพื่อให้ผู้สอบบัญชีตรวจย้อนหลังได้',
  });
}

function scAbout() {
  const c = DB.company;
  const counts = [
    ['ผังบัญชี', DB.accounts.length + ' บัญชี'],
    ['ใบสำคัญที่ลงบัญชีแล้ว', DB.entries.length + ' ใบ'],
    ['ใบกำกับภาษีขาย', DB.docs.invoice.length + ' ฉบับ'],
    ['ตั้งหนี้ผู้ขาย', DB.docs.bill.length + ' รายการ'],
    ['รายการในทะเบียนภาษี', DB.taxTx.length + ' รายการ'],
    ['ร่องรอยการตรวจสอบ', DB.audit.length + ' รายการ'],
  ];
  return card({
    title:'ข้อมูลกิจการ', sub:'ข้อมูลชุดนี้จะถูกพิมพ์ลงเอกสารทุกใบตามที่มาตรา 86/4 กำหนด',
    body: '<div class="docgrid">'
      + '<div><div class="dim">ชื่อผู้ประกอบการ</div><b>' + esc(c.name) + '</b><div>' + esc(c.nameEn) + '</div></div>'
      + '<div><div class="dim">เลขประจำตัวผู้เสียภาษี</div><b>' + esc(c.taxId) + '</b><div>'
        + esc(c.branchName) + ' (' + esc(c.branch) + ')</div></div>'
      + '<div><div class="dim">สถานประกอบการ</div><div>' + esc(c.address) + '</div></div>'
      + '<div><div class="dim">รอบบัญชี / มาตรฐาน</div><b>' + esc(c.fiscalYear) + '</b><div>' + esc(c.standard) + '</div></div>'
      + '<div><div class="dim">ผู้ทำบัญชี</div><div>' + esc(c.bookkeeper) + '</div></div>'
      + '<div><div class="dim">ผู้สอบบัญชีรับอนุญาต</div><div>' + esc(c.auditor) + '</div></div>'
      + '</div>'
      + '<div class="sub-h">ปริมาณข้อมูลในระบบขณะนี้</div>'
      + tbl({ cols:[{t:'รายการ'},{t:'จำนวน',a:'r'}], rows: counts.map((x) => [x[0], {c:x[1]}]) }),
  })
  + card({
    title:'เกี่ยวกับระบบนี้',
    body: '<div class="prose">'
      + '<p><b>Financii</b> คือระบบบัญชีที่ยึดหลักว่า <b>ตัวเลขต้องถูกตั้งแต่ตอนบันทึก ไม่ใช่ตอนแก้</b> '
      + 'ทุกเอกสารที่ออกจะสร้างรายการบัญชีให้ทันทีผ่านประตูเดียว รายการที่ลงแล้วแก้ไม่ได้ ถ้าผิดต้องกลับรายการ '
      + 'ตามที่พระราชบัญญัติการบัญชี พ.ศ. 2543 มาตรา 20 กำหนด</p>'
      + '<p>สิ่งที่ทำงานจริงในหน้านี้: ออกใบกำกับภาษีตามมาตรา 86/4 · รับชำระพร้อมภาษีที่ลูกค้าหักไว้ · '
      + 'ใบลดหนี้ตามเหตุในมาตรา 86/10 · ตั้งหนี้และจ่ายชำระพร้อมหักภาษี ณ ที่จ่าย แยกช่องทาง e-Withholding Tax · '
      + 'ค่าเสื่อมราคาแยกบัญชีกับภาษี · เงินเดือนพร้อมประกันสังคมและภาษีตามอัตราก้าวหน้า · '
      + 'ภ.พ.30 · ภ.ง.ด.1/3/53 · กระทบยอดธนาคาร · ปิดงวดแบบมีรายการตรวจ · งบการเงินครบชุด</p>'
      + '<p>อัตราภาษีทุกตัวเก็บเป็นข้อมูลพร้อมช่วงวันที่มีผลบังคับ ระบบเลือกอัตราตาม<b>วันที่ของเอกสาร</b> '
      + 'ไม่ใช่วันที่ปัจจุบัน การออกเอกสารย้อนหลังจึงได้อัตราที่ถูกต้องเสมอ เช่น เพดานค่าจ้างประกันสังคม '
      + 'ที่เปลี่ยนจาก 15,000 เป็น 17,500 บาทตั้งแต่ 1 มกราคม 2569</p>'
      + '<p class="dim">' + (DB.isDemo
          ? 'ตอนนี้ระบบใช้ข้อมูลตัวอย่างที่สร้างขึ้นทั้งหมด ไม่ใช่ข้อมูลจริง '
          : 'ข้อมูลของคุณ ')
      + 'เก็บไว้ในเบราว์เซอร์เครื่องนี้เครื่องเดียว ไม่ได้ส่งออกไปที่ใด '
      + 'เปิดคนละเครื่องหรือคนละเบราว์เซอร์คือคนละชุดข้อมูล</p></div>',
    foot: btn('blank:new', 'เริ่มจากบริษัทเปล่า', 'primary')
      + btn('reset', 'ล้างและสร้างข้อมูลตัวอย่างใหม่'),
  });
}

/* ===================================================================
   ตารางหน้าจอ
   =================================================================== */
/* ===================================================================
   ใบเพิ่มหนี้ — มาตรา 86/9
   =================================================================== */
function scDebitNotes() {
  const base = DB.docs.debitNote.filter((d) => periodOf(d.date) === STATE.period && (hit(d.no) || hit(d.partnerName) || hit(d.invoiceNo)));
  const rows = base.filter((d) => chipPass('debitnotes', d));
  const t = liveOnly(rows).reduce((a, d) => ({ base:a.base + d.base, vat:a.vat + d.vat, total:a.total + d.total }), {base:0,vat:0,total:0});
  return (STATE.sel ? noteDetail('debitNote', STATE.sel) : '') + card({
    title:'ใบเพิ่มหนี้', sub: thPeriod(STATE.period) + ' · ' + countNote(rows, 'ฉบับ') + ' · ใช้เมื่อเก็บเงินต่ำกว่าที่ควร ต้องอ้างใบกำกับเดิมและเข้าเหตุตามมาตรา 86/9',
    actions: btn('new:debitnote', '+ ออกใบเพิ่มหนี้', periodIsOpen() ? 'primary' : 'disabled'),
    filters: listFilters('debitnotes', 'ค้นหาเลขที่ ลูกค้า หรือใบกำกับเดิม', base),
    body: tbl({
      cols:[{t:'เลขที่'},{t:'วันที่'},{t:'ลูกค้า'},{t:'อ้างใบกำกับเดิม'},{t:'เหตุตามกฎหมาย'},{t:'มูลค่า',a:'r'},{t:'ภาษี',a:'r'},{t:'รวม',a:'r'},{t:'สถานะ'}],
      rows: rows.map((d) => [{mono:d.no}, thDateNum(d.date), d.partnerName, {mono:d.invoiceNo},
        d.reasonText, {n:d.base}, {n:d.vat}, {n:d.total}, docStatusCell('debitNote', d)]),
      rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + r[0].mono + '" title="คลิกเพื่อดูรายละเอียด พิมพ์ หรือยกเลิก"',
      foot: rows.length ? ['รวม','','','','', {n:t.base}, {n:t.vat}, {n:t.total}, ''] : null,
      empty:'ไม่มีใบเพิ่มหนี้ในงวดนี้',
    }),
    foot:'กดออกใบเพิ่มหนี้แล้วเลือกใบกำกับเดิม หรือออกจากหน้าใบกำกับภาษีก็ได้ · ภาษีขายที่เพิ่มเข้ารายงานเดือนที่ออกใบเพิ่มหนี้',
  });
}

/* ===================================================================
   เอกสารก่อนลงบัญชี — ใบเสนอราคา ใบสั่งขาย ใบสั่งซื้อ
   ไม่มีตัวเลขเข้าบัญชี จึงไม่ผูกกับงวด แสดงทุกใบที่ยังเดินอยู่
   =================================================================== */
/* สถานะร่วมกับเอกสารอื่นทั้งระบบ แต่คำอธิบายต้องเป็นภาษาของเอกสารใบนั้น
   "ปิดแล้ว" บนใบเสนอราคาไม่สื่อ ต้องบอกว่าแปลงไปเป็นเอกสารถัดไปแล้ว */
const TRADE_LABEL = { closed:'แปลงเป็นเอกสารถัดไปแล้ว', approved:'ตอบรับแล้ว' };
function tradePill(st) {
  if (st === 'partially_invoiced') return { st: ['wait', 'ออกใบกำกับบางส่วน'] };
  const p = statusPill(st);
  return TRADE_LABEL[st] ? { st: [p.st[0], TRADE_LABEL[st]] } : p;
}

/** ภาษีหัก ณ ที่จ่ายที่ระบุไว้บนเอกสาร และยอดชำระสุทธิ — ยังไม่ลงบัญชี ภาษีจริงคิดตอนรับ/จ่ายเงิน */
function whtTotalsHtml(d, side) {
  if (!d.whtCode) return '';
  const who = side === 'customer' ? 'ลูกค้าหัก' : 'หัก';
  return '<div><span>' + who + 'ภาษี ณ ที่จ่าย ' + esc(d.whtRate) + '% (ฐาน ' + fmt(d.whtBase) + ')</span><b>' + fmt(d.wht) + '</b></div>'
    + (d.whtUnder && !d.wht ? '<div><span class="dim">มูลค่าต่ำกว่า 1,000 บาท ไม่ต้องหัก</span><b></b></div>' : '')
    + '<div class="gt"><span>' + (side === 'customer' ? 'ยอดชำระสุทธิ' : 'ยอดจ่ายสุทธิ') + '</span><b>' + fmt(d.payNet) + '</b></div>';
}
function tradeDocDetail(kind, no) {
  const cfg = TRADE_DOCS[kind];
  const d = (DB.docs[kind] || []).find((x) => x.no === no);
  if (!d) return '';
  const st = tradeDocStatus(kind, d);
  const live = st === 'issued' || st === 'approved';
  const isPo = kind === 'purchaseOrder', isSo = kind === 'salesOrder';
  /* รับของบางส่วน (ใบสั่งซื้อ) หรือออกใบกำกับบางส่วน (ใบสั่งขาย) — ยังทำต่อได้ ยกเลิกได้เฉพาะส่วนที่เหลือ */
  const partial = st === 'partially_received' || st === 'partially_invoiced';
  const got = isPo ? poReceived(d) : isSo ? soInvoiced(d) : null;
  const gotLabel = isPo ? ['รับแล้ว', 'ค้างรับ'] : ['ออกใบกำกับแล้ว', 'ค้างออก'];
  const nextLabel = cfg.next === 'salesOrder' ? 'แปลงเป็นใบสั่งขาย'
    : cfg.next === 'invoice' ? 'ออกใบกำกับภาษี' : 'ตั้งหนี้ผู้ขาย';
  /* แก้ไขได้เฉพาะใบที่ยังไม่ตอบรับ ไม่ได้แปลง และยังไม่ได้รับของ/ออกใบกำกับ (ใบหมดอายุแก้เพื่อต่อวันยืนราคาได้) */
  const editable = d.status === 'issued';
  return card({
    title: cfg.label + ' เลขที่ ' + d.no,
    sub: 'ออกวันที่ ' + thDate(d.date)
      + (d.validUntil ? ' · ยืนราคาถึง ' + thDate(d.validUntil) : '')
      + (d.fromDoc ? ' · มาจาก ' + d.fromDoc : '')
      + (d.revision ? ' · แก้ไขแล้ว ' + d.revision + ' ครั้ง' : ''),
    actions: ((live || partial) && isPo ? btn('grn:po:' + d.no, partial ? 'รับสินค้าส่วนที่เหลือ' : 'รับสินค้าเข้าคลัง', 'primary') : '')
      + ((live || partial) && isSo ? btn('trade:salesOrder:invoice:' + d.no, partial ? 'ออกใบกำกับส่วนที่เหลือ' : 'ออกใบกำกับภาษี', 'primary') : '')
      + (live && !isSo ? btn('trade:' + kind + ':convert:' + d.no, nextLabel, isPo ? '' : 'primary') : '')
      + (live && kind === 'quotation' ? btn('trade:quotation:toinvoice:' + d.no, 'ออกใบกำกับภาษีเลย')
        + btn('qt:billing:' + d.no, 'สร้างใบวางบิล') + btn('qt:cash:' + d.no, 'ขายเงินสด') : '')
      + (cfg.side === 'customer' && (st === 'approved' || st === 'rejected') ? btn('trade:' + kind + ':reset:' + d.no, 'รีเซ็ตเป็นรออนุมัติ') : '')
      + (d.fromDoc && openDocAct(d.fromDoc) ? btn(openDocAct(d.fromDoc), 'ดู ' + d.fromDoc) : '')
      + (d.convertedTo && openDocAct(d.convertedTo) ? btn(openDocAct(d.convertedTo), 'ดู ' + d.convertedTo) : '')
      + (editable ? btn('trade:' + kind + ':edit:' + d.no, 'แก้ไข') : '')
      + (st === 'issued' ? btn('trade:' + kind + ':approved:' + d.no,
          isPo ? 'ผู้ขายยืนยันแล้ว' : 'ลูกค้าตอบรับ') : '')
      + (live ? btn('trade:' + kind + ':cancelled:' + d.no, 'ยกเลิก') : '')
      + (partial ? btn('trade:' + kind + ':cancelled:' + d.no, isPo ? 'ยกเลิกส่วนที่ยังไม่ได้รับ' : 'ยกเลิกส่วนที่ยังไม่ได้ออก') : '')
      + (live && isPo && poStockKind(d).none ? btn('po:expense:' + d.no, 'สร้างค่าใช้จ่าย') : '')
      + printBtn(kind, d.no) + btn('sel:', 'ปิด'),
    body:
      '<div class="docgrid">'
      + '<div><div class="dim">' + (cfg.side === 'customer' ? 'ลูกค้า' : 'ผู้ขาย') + '</div>'
      + '<b>' + esc(d.partnerName) + '</b>'
      + '<div>' + esc(d.snap ? d.snap.address : '') + '</div></div>'
      + '<div><div class="dim">สถานะ</div><b>' + esc(docStatusLabel(kind, d)) + '</b>'
      + (d.convertedTo ? '<div>เอกสารปลายทาง ' + esc(d.convertedTo) + '</div>' : '')
      + (isPo && (d.grnNos || []).length && !d.convertedTo ? '<div>ใบรับสินค้า ' + esc(d.grnNos.join(', ')) + '</div>' : '')
      + (isSo && (d.invoiceNos || []).length && !d.convertedTo ? '<div>ใบกำกับภาษี ' + esc(d.invoiceNos.join(', ')) + '</div>' : '')
      + (d.statusReason ? '<div>' + esc(d.statusReason) + '</div>' : '') + '</div>'
      + '</div>'
      + docInfoHtml(d, cfg.side)
      + docLinesTable(d, (got ? [{t:gotLabel[0],a:'r'},{t:gotLabel[1],a:'r'}] : []).concat([{t:'บันทึกเข้าบัญชี'}]),
          (l, i) => (got ? [{n:M(String(got[i]))}, {n:M(String(roundQty(l.qty - got[i])))}] : [])
            .concat([l.acc ? accLabel(l.acc) : {dim:'ตามชนิดสินค้า'}]))
      + '<div class="totals">' + docTotalsHtml(d)
      + whtTotalsHtml(d, cfg.side)
      + '</div>',
    foot:'เอกสารใบนี้ยังไม่มีผลทางบัญชี ตัวเลขจะเข้าบัญชีเมื่อกด' + nextLabel + 'เท่านั้น'
      + (isSo ? ' · ออกใบกำกับทีละงวดได้ ใบสั่งขายปิดเองเมื่อออกครบทุกรายการ' : '')
      + (editable ? ' · แก้ไขได้จนกว่า' + (isPo ? 'ผู้ขายยืนยัน' : 'ลูกค้าตอบรับ') + 'หรือแปลงเป็นเอกสารถัดไป' : ''),
  });
}

function tradeDocScreen(kind) {
  const cfg = TRADE_DOCS[kind];
  const all = DB.docs[kind] || [];
  const scr = { quotation:'quotations', salesOrder:'salesorders', purchaseOrder:'purchaseorders' }[kind];
  const base = all.filter((d) => hit(d.no) || hit(d.partnerName));
  const rows = base.filter((d) => chipPass(scr, d));
  const openN = all.filter((d) => tradeDocStatus(kind, d) === 'issued').length;
  const newAct = { quotation:'quotation', salesOrder:'salesorder', purchaseOrder:'purchaseorder' }[kind];
  return (STATE.sel ? tradeDocDetail(kind, STATE.sel) : '')
    + card({
      title: 'ทะเบียน' + cfg.label,
      sub: all.length + ' ฉบับ · ยังรอผลอยู่ ' + openN + ' ฉบับ',
      actions: btn('new:' + newAct, '+ ออก' + cfg.label, 'primary'),
      filters: listFilters(scr, 'ค้นหาเลขที่หรือชื่อคู่ค้า', base),
      body: tbl({
        cols:[{t:'วันที่'},{t:'เลขที่เอกสาร'},{t: (cfg.side === 'customer' ? 'ชื่อลูกค้า' : 'ชื่อผู้จำหน่าย') + ' / โปรเจกต์'}]
          .concat(cfg.validDays ? [{t:'ยืนราคาถึง'}] : [])
          .concat([{t:'ยอดรวมสุทธิ',a:'r'},{t:'สถานะ'}]),
        rows: rows.map((d) => [thDateNum(d.date), docNoCell(d, d.convertedTo ? '→ ' + d.convertedTo : ''), docNameCell(d)]
          .concat(cfg.validDays ? [thDateNum(d.validUntil)] : [])
          .concat([{n:d.total}, docStatusCell(kind, d)])),
        rowAttr: (r, i) => 'class="row-link" data-act="sel:' + rows[i].no + '"',
        foot: ['', '', 'ยอดรวมทั้งหมด'].concat(cfg.validDays ? [''] : []).concat([{n: liveOnly(rows).reduce((s, d) => s + d.total, 0)}, '']),
        empty:'ยังไม่มี' + cfg.label,
        emptyAction: btn('new:' + newAct, 'ออก' + cfg.label + 'ใบแรก', 'primary'),
      }),
      foot: cfg.next === 'bill'
        ? 'ใบสั่งซื้อยังไม่ก่อหนี้ — ของเข้าคลังเมื่อออกใบรับสินค้า ยอดเข้าเจ้าหนี้เมื่อได้รับใบกำกับภาษีจากผู้ขายแล้วกดตั้งหนี้'
        : 'เอกสารกลุ่มนี้ยังไม่มีผลทางบัญชี จึงไม่ปรากฏในงบทดลองจนกว่าจะแปลงเป็นใบกำกับภาษี',
    });
}

/* ===================================================================
   ใบวางบิล — สองแบบในทะเบียนเดียว
   ใบวางบิล/ใบแจ้งหนี้ (มีรายการ ออกก่อนใบกำกับ): รอวางบิล → วางบิลแล้ว → เปิดบิลแล้ว / ยกเลิก
   ใบวางบิลรวมใบกำกับที่ออกแล้ว: รอวางบิล → วางบิลแล้ว → รับชำระบางส่วน → เก็บเงินแล้ว (คิดจากยอดคงค้างจริง)
   =================================================================== */
function bnPill(bn) {
  return { st: DOC_STATUS.billingNote(bn) };
}
/* ชื่อสถานะของใบวางบิลทั้งสองแบบ — ใบรวมใบกำกับเก็บเฉพาะยกเลิก สถานะที่เหลือคิดจากยอดคงค้างของใบกำกับ */
DOC_STATUS.billingNote = function (b) {
  const st = billingNoteStatus(b);
  if (st === 'cancelled') return ['void', 'ยกเลิก'];
  if (isItemBilling(b)) return ({ issued:['wait', 'รอวางบิล'], delivered:['open', 'วางบิลแล้ว'], closed:['paid', 'เปิดบิลแล้ว'] })[st] || statusPill(st).st;
  if (st === 'paid') return ['paid', 'เก็บเงินแล้ว'];
  if (b.dueDate < TODAY) return ['late', 'เลยวันนัดชำระ'];
  if (st === 'partially_paid') return ['wait', 'รับชำระบางส่วน'];
  return b.delivered ? ['open', 'วางบิลแล้ว'] : ['wait', 'รอวางบิล'];
};

/** ใบวางบิล/ใบแจ้งหนี้ที่มีรายการของตัวเอง — แก้ไขได้ตอนรอวางบิล เปิดบิลเป็นใบกำกับหรือขายเงินสด */
function itemBillingDetail(bn) {
  const st = bn.status;
  const live = st === 'issued' || st === 'delivered';
  const src = docSourceOf(bn);
  const to = bn.convertedTo && openDocAct(bn.convertedTo);
  return card({
    title:'ใบวางบิล/ใบแจ้งหนี้ เลขที่ ' + bn.no,
    sub:'วันที่ ' + thDate(bn.date) + ' · ' + (showDue(bn) ? 'ครบกำหนด ' + thDate(bn.due) : creditTermText(bn)) + ' · ' + docStatusLabel('billingNote', bn)
      + (src ? ' · จาก' + src.label + ' ' + src.no : '') + (bn.revision ? ' · แก้ไขแล้ว ' + bn.revision + ' ครั้ง' : ''),
    actions: (st === 'issued' ? btn('bn:edit:' + bn.no, 'แก้ไข') + btn('bn:delivered:' + bn.no, 'วางบิลแล้ว') : '')
      + (live ? btn('bn:toinvoice:' + bn.no, 'ออกใบกำกับภาษี', 'primary') + btn('bn:tocash:' + bn.no, 'ขายเงินสด') : '')
      + (st === 'delivered' ? btn('bn:reset:' + bn.no, 'รีเซ็ตเป็นรอวางบิล') : '')
      + (src ? btn('open:' + src.screen + ':' + src.no, 'ดู' + src.label + ' ' + src.no) : '')
      + (to ? btn(to, 'ดู ' + bn.convertedTo) : '')
      + printBtn('billingNote', bn.no) + (live ? btn('bn:cancel:' + bn.no, 'ยกเลิก', 'danger') : '') + btn('sel:', 'ปิด'),
    body: (st === 'cancelled' ? '<div class="void-banner"><b>ยกเลิกแล้ว</b><span>เหตุผล: ' + esc(bn.statusReason || '—') + '</span></div>' : '')
      + '<div class="docgrid">'
      + '<div><div class="dim">ผู้วางบิล</div><b>' + esc(DB.company.name) + '</b><div>' + esc(DB.company.address) + '</div></div>'
      + '<div><div class="dim">ลูกค้า' + (bn.snap && bn.snap.edited ? ' (แก้บนใบนี้)' : '') + '</div><b>' + esc(bn.snap ? bn.snap.name : bn.partnerName) + '</b>'
      + '<div>' + esc(bn.snap ? bn.snap.address : '') + '</div><div>' + esc(buyerIdLine(bn.snap)) + '</div></div>'
      + '<div><div class="dim">สถานะ</div><b>' + esc(docStatusLabel('billingNote', bn)) + '</b>'
      + (bn.convertedTo ? '<div>เปิดบิลเป็น ' + esc(bn.convertedTo) + '</div>' : '') + '</div>'
      + '</div>'
      + docInfoHtml(bn, 'customer')
      + docLinesTable(bn)
      + '<div class="totals">' + docTotalsHtml(bn) + whtTotalsHtml(bn, 'customer') + '</div>',
    foot:'ใบวางบิล/ใบแจ้งหนี้ยังไม่มีผลทางบัญชี — ตัวเลขเข้าบัญชีและรายงานภาษีขายเมื่อออกใบกำกับภาษี (เปิดบิล) จากใบนี้'
      + ' · แก้ไขได้เฉพาะตอนรอวางบิล · ออกใบกำกับพร้อมรับเงินได้ในขั้นเดียว',
  });
}

function billingNoteDetail(no) {
  const bn = DB.docs.billingNote.find((x) => x.no === no);
  if (!bn) return '';
  if (isItemBilling(bn)) return itemBillingDetail(bn);
  const st = billingNoteStatus(bn);
  const open = st === 'issued' || st === 'partially_paid';
  const out = billingNoteOutstanding(bn);
  const rcs = DB.docs.receipt.filter((r) => r.billingNoteNo === bn.no);
  return card({
    title:'ใบวางบิล เลขที่ ' + bn.no,
    sub:'วางบิลวันที่ ' + thDate(bn.date) + ' · นัดชำระ ' + thDate(bn.dueDate) + ' · ' + bnPill(bn).st[1],
    actions: (open && !bn.delivered ? btn('bn:delivered:' + bn.no, 'วางบิลแล้ว') : '')
      + (open ? btn('bn:receive:' + bn.no, 'รับชำระตามใบวางบิล', 'primary') : '')
      + (open && bn.delivered && !rcs.some((r) => !isVoid(r)) ? btn('bn:reset:' + bn.no, 'รีเซ็ตเป็นรอวางบิล') : '')
      + (open ? btn('bn:cancel:' + bn.no, 'ยกเลิก') : '')
      + printBtn('billingNote', bn.no) + btn('sel:', 'ปิด'),
    body:
      '<div class="docgrid">'
      + '<div><div class="dim">ผู้วางบิล</div><b>' + esc(DB.company.name) + '</b>'
      + '<div>' + esc(DB.company.address) + '</div></div>'
      + '<div><div class="dim">ลูกค้า</div><b>' + esc(bn.partnerName) + '</b>'
      + '<div>' + esc(bn.snap ? bn.snap.address : '') + '</div>'
      + (bn.note ? '<div>' + esc(bn.note) + '</div>' : '') + '</div>'
      + '</div>'
      + tbl({
        cols:[{t:'ใบกำกับภาษี'},{t:'วันที่'},{t:'ครบกำหนด'},{t:'ยอดตามใบกำกับ',a:'r'},{t:'ยอดที่วางบิล',a:'r'},{t:'คงค้างตอนนี้',a:'r'}],
        rows: bn.invoices.map(function (r) {
          const inv = DB.docs.invoice.find((d) => d.no === r.no);
          return [{mono:r.no}, thDateNum(r.date), thDateNum(r.due), {n:r.total}, {n:r.amount},
            {n: inv ? Math.max(0, invOutstanding(inv)) : 0}];
        }),
        rowAttr: (r) => 'class="row-link" data-act="open:invoices:' + r[0].mono + '"',
        foot: ['รวม ' + bn.invoices.length + ' ใบ', '', '', '', {n:bn.total}, {n:out}],
      })
      + '<div class="totals">'
      + '<div><span>ยอดวางบิล</span><b>' + fmt(bn.total) + '</b></div>'
      + '<div><span>รับชำระแล้ว</span><b>' + fmt(Math.max(0, bn.total - out)) + '</b></div>'
      + '<div class="gt"><span>คงเหลือต้องเก็บ</span><b>' + fmt(st === 'cancelled' ? 0 : out) + '</b></div>'
      + '</div>'
      + (rcs.length ? '<div class="sub-h">ใบเสร็จรับเงินที่ออกตามใบวางบิลนี้</div>' + tbl({
          cols:[{t:'เลขที่'},{t:'วันที่'},{t:'อ้างใบกำกับ'},{t:'รับก่อนหัก',a:'r'},{t:'ถูกหัก ณ ที่จ่าย',a:'r'},{t:'รับสุทธิ',a:'r'}],
          rows: rcs.map((r) => [{mono:r.no}, thDateNum(r.date), {mono:r.invoiceNo}, {n:r.gross}, {n:r.wht}, {n:r.net}]) }) : '')
      + (bn.statusReason ? '<div class="note">เหตุผลที่ยกเลิก: ' + esc(bn.statusReason) + '</div>' : ''),
    foot:'ใบวางบิลไม่มีผลทางบัญชี — ตัวเลขเข้าบัญชีตอนรับชำระ ซึ่งระบบออกใบเสร็จให้ทุกใบกำกับในคราวเดียว',
  });
}

function scBillingNotes() {
  const all = DB.docs.billingNote;
  const rows = all.filter((b) => hit(b.no) || hit(b.partnerName));
  const waiting = all.filter((b) => !isItemBilling(b) && ['issued', 'partially_paid'].indexOf(billingNoteStatus(b)) >= 0);
  const toBill = all.filter((b) => isItemBilling(b) && (b.status === 'issued' || b.status === 'delivered'));
  return (STATE.sel ? billingNoteDetail(STATE.sel) : '')
    + card({
      title:'ใบวางบิล',
      sub: all.length + ' ฉบับ · ใบแจ้งหนี้รอเปิดบิล ' + toBill.length + ' ฉบับ · ใบวางบิลรวมรอเก็บเงิน ' + waiting.length + ' ฉบับ รวม '
        + fmt(waiting.reduce((s, b) => s + billingNoteOutstanding(b), 0)) + ' บาท',
      actions: btn('new:billingdoc', '+ ใบวางบิล/ใบแจ้งหนี้', 'primary') + btn('new:billingnote', '+ ใบวางบิลรวมใบกำกับ'),
      filters: searchBox('ค้นหาเลขที่หรือชื่อลูกค้า'),
      body: tbl({
        cols:[{t:'วันที่'},{t:'เลขที่เอกสาร'},{t:'ชื่อลูกค้า / โปรเจกต์'},{t:'ครบกำหนด / นัดชำระ'},{t:'ยอดรวมสุทธิ',a:'r'},{t:'สถานะ'}],
        rows: rows.map((b) => isItemBilling(b)
          ? [thDateNum(b.date), docNoCell(b, 'ใบแจ้งหนี้ ' + b.lines.length + ' รายการ'), docNameCell(b),
            showDue(b) ? thDateNum(b.due) : {dim: creditTermText(b)}, {n:b.total}, docStatusCell('billingNote', b)]
          : [thDateNum(b.date), docNoCell(b, 'วางบิลรวม ' + b.invoices.length + ' ใบกำกับ'), docNameCell(b), thDateNum(b.dueDate),
            netCell(b.total, billingNoteStatus(b) === 'cancelled' ? 0 : billingNoteOutstanding(b)), docStatusCell('billingNote', b)]),
        rowAttr: (r, i) => 'class="row-link' + (billingNoteStatus(rows[i]) === 'cancelled' ? ' is-void' : '') + '" data-act="sel:' + rows[i].no + '"',
        empty:'ยังไม่มีใบวางบิล',
        emptyAction: btn('new:billingdoc', 'ออกใบวางบิล/ใบแจ้งหนี้ใบแรก', 'primary') + ' ' + btn('new:billingnote', 'วางบิลรวมใบกำกับที่ออกแล้ว'),
      }),
      foot:'ใบวางบิล/ใบแจ้งหนี้: ออกก่อนใบกำกับภาษี ยังไม่ลงบัญชี เปิดบิลเป็นใบกำกับหรือขายเงินสดเมื่อพร้อม'
        + ' · ใบวางบิลรวม: รวบใบกำกับที่ค้างชำระของลูกค้ารายเดียวไปวางเก็บเงินครั้งเดียว ใบกำกับหนึ่งใบอยู่ได้ในใบวางบิลที่ยังเปิดอยู่ใบเดียว',
    });
}

/* ===================================================================
   ใบรับสินค้า
   =================================================================== */

function goodsReceiptDetail(no) {
  const g = DB.docs.goodsReceipt.find((x) => x.no === no);
  if (!g) return '';
  return card({
    title:'ใบรับสินค้า เลขที่ ' + g.no,
    sub:'รับวันที่ ' + thDate(g.date) + ' · ' + g.partnerName
      + (g.vendorDoNo ? ' · ใบส่งของ ' + g.vendorDoNo : '') + (g.poNo ? ' · จากใบสั่งซื้อ ' + g.poNo : ''),
    actions: (g.status === 'received' ? btn('grn:bill:' + g.no, 'ตั้งหนี้จากใบรับสินค้า', 'primary') : '')
      + (g.billNo ? btn('open:bills:' + g.billNo, 'ดูรายการตั้งหนี้') : '')
      + (g.poNo ? btn('open:purchaseorders:' + g.poNo, 'ดูใบสั่งซื้อ') : '')
      + printBtn('goodsReceipt', g.no) + btn('entry:' + g.entryNo, 'ดูใบสำคัญ') + voidBtn('goodsReceipt', g) + btn('sel:', 'ปิด'),
    body: voidBanner(g) + purHeadInfo(g, [['สถานะ', docStatusLabel('goodsReceipt', g)]]) + tbl({
      cols:[{t:'รหัสสินค้า'},{t:'รายการ'},{t:'จำนวน',a:'r'},{t:'หน่วย'},{t:'ต้นทุนต่อหน่วย',a:'r'},{t:'มูลค่า',a:'r'}],
      rows: g.lines.map((l) => [{mono:l.itemCode}, l.desc, {n:M(String(l.qty))}, l.uom || '', {n:l.price}, {n:l.amount}]),
    })
    + '<div class="totals">'
    + '<div class="gt"><span>มูลค่ารับเข้าคลัง (ก่อนภาษี)</span><b>' + fmt(g.total) + '</b></div>'
    + '<div><span>สถานะ</span><b>' + (isVoid(g) ? 'ยกเลิก — นำสินค้าออกจากคลังแล้ว'
        : g.billNo ? 'ตั้งหนี้แล้ว ' + esc(g.billNo) + ' วันที่ ' + thDateNum(g.billDate)
        : 'รอใบกำกับภาษีจากผู้ขาย') + '</b></div>'
    + '</div>',
    foot:'รับของ: Dr สินค้าคงเหลือ / Cr พักรับสินค้า · ตั้งหนี้: Dr พักรับสินค้า + ภาษีซื้อ / Cr เจ้าหนี้ — ภาษีซื้อเกิดเมื่อได้ใบกำกับภาษีเท่านั้น',
  });
}

function scGoodsReceipts() {
  const base = DB.docs.goodsReceipt.filter((g) => (periodOf(g.date) === STATE.period || g.status === 'received')
    && (hit(g.no) || hit(g.partnerName) || hit(g.vendorDoNo || '') || hit(g.poNo || '')));
  const rows = base.filter((d) => chipPass('goodsreceipts', d));
  const waiting = DB.docs.goodsReceipt.filter((g) => g.status === 'received');
  return (STATE.sel ? goodsReceiptDetail(STATE.sel) : '')
    + card({
      title:'ใบรับสินค้า',
      sub: thPeriod(STATE.period) + ' · รอใบกำกับจากผู้ขาย ' + waiting.length + ' ใบ รวม '
        + fmt(waiting.reduce((s, g) => s + g.total, 0)) + ' บาท',
      actions: btn('new:goodsreceipt', '+ ออกใบรับสินค้า', periodIsOpen() ? 'primary' : 'disabled'),
      filters: listFilters('goodsreceipts', 'ค้นหาเลขที่ ผู้ขาย ใบส่งของ หรือใบสั่งซื้อ', base),
      body: tbl({
        cols:[{t:'วันที่รับ'},{t:'เลขที่เอกสาร'},{t:'ชื่อผู้จำหน่าย / โปรเจกต์'},{t:'ยอดรวม (ก่อนภาษี)',a:'r'},{t:'สถานะ'}],
        rows: rows.map((g) => [thDateNum(g.date),
          docNoCell(g, [g.poNo ? 'จาก ' + g.poNo : '', g.vendorDoNo ? 'ใบส่งของ ' + g.vendorDoNo : '', g.billNo ? 'ตั้งหนี้ ' + g.billNo : ''].filter(Boolean).join(' · ')),
          docNameCell(g), {n:g.total}, docStatusCell('goodsReceipt', g)]),
        rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + rows[i].no + '"',
        empty:'ยังไม่มีใบรับสินค้าในงวดนี้',
        emptyAction: periodIsOpen() ? btn('new:goodsreceipt', 'ออกใบรับสินค้าใบแรก', 'primary') : '',
      }),
      foot:'รับสินค้าได้ทั้งจากใบสั่งซื้อ (ปุ่มรับสินค้าเข้าคลังในหน้าใบสั่งซื้อ) หรือออกใหม่ที่นี่ · ยอดที่รอใบกำกับต้องเท่ากับบัญชีพักรับสินค้า ระบบตรวจให้ก่อนปิดงวด',
    });
}

/* ===================================================================
   ค่าใช้จ่าย — จ่ายทันที และผูกกับหนังสือรับรองหัก ณ ที่จ่าย
   =================================================================== */
const PAY_METHOD = { transfer:'โอนเงิน', cheque:'เช็ค', cash:'เงินสด' };

function expenseDetail(no) {
  const e = DB.docs.expense.find((x) => x.no === no);
  if (!e) return '';
  const p = DB.partners.find((x) => x.code === e.partnerCode) || {};
  const snap = e.snap || p;
  return card({
    title:'ค่าใช้จ่าย เลขที่ ' + e.no,
    sub:'จ่ายวันที่ ' + thDate(e.date) + ' · ' + (PAYMENT_METHODS[e.method] || e.method) + (e.chequeNo ? ' เลขที่ ' + e.chequeNo : '')
      + ' จาก ' + acc(e.payFrom).name + ' · ' + docStatusLabel('expense', e),
    actions: (e.certNo ? btn('open:whtcert:' + e.certNo, 'ดูหนังสือรับรอง ' + e.certNo) : '')
      + (e.fromDoc ? btn('open:purchaseorders:' + e.fromDoc, 'ดูใบสั่งซื้อ') : '')
      + printBtn('expense', e.no) + btn('entry:' + e.entryNo, 'ดูใบสำคัญ') + voidBtn('expense', e) + btn('sel:', 'ปิด'),
    body: voidBanner(e)
      + '<div class="docgrid">'
      + '<div><div class="dim">ผู้รับเงิน</div><b>' + esc(snap.name || e.partnerName) + '</b>'
      + '<div>เลขประจำตัวผู้เสียภาษี ' + esc(snap.taxId || '—') + (p.entityType === 'individual' ? ' · บุคคลธรรมดา' : ' · นิติบุคคล') + '</div></div>'
      + '<div><div class="dim">หลักฐาน</div><b>' + (e.taxInvoiceNo ? 'ใบกำกับภาษีเลขที่ ' + esc(e.taxInvoiceNo) : 'ไม่มีใบกำกับภาษี') + '</b>'
      + (e.taxInvoiceDate ? '<div>ลงวันที่ ' + esc(thDate(e.taxInvoiceDate)) + '</div>' : '') + '</div>'
      + '</div>'
      + purHeadInfo(Object.assign({}, e, { creditType: null }))
      + purLineTable(e, (l) => l.acc + ' ' + l.accName)
      + '<div class="totals">'
      + purTotalRows(e, 'ภาษีซื้อ' + (e.vat ? (e.claimable ? ' (ขอคืนได้)' : ' (ต้องห้าม — เป็นค่าใช้จ่าย)') : ''))
      + '<div><span>หักภาษี ณ ที่จ่าย' + (e.whtRate ? ' ' + e.whtRate + '%' : '') + '</span><b>' + fmt(e.wht) + '</b></div>'
      + '<div class="gt"><span>จ่ายสุทธิ</span><b>' + fmt(e.net) + '</b></div>'
      + '</div>'
      + (e.wht ? '<div class="note">' + (e.certNo
          ? 'หักภาษี ณ ที่จ่ายแล้ว ระบบออกหนังสือรับรอง 50 ทวิ เลขที่ ' + esc(e.certNo) + ' ในแถบหัก ณ ที่จ่ายให้อัตโนมัติ และจะเข้าแบบ ' + (p.entityType === 'individual' ? 'ภ.ง.ด.3' : 'ภ.ง.ด.53') + ' ของงวดนี้'
          : 'นำส่งผ่าน e-Withholding Tax — ธนาคารนำส่งและออกหลักฐานให้ ระบบจึงไม่ออก 50 ทวิ ซ้ำ') + '</div>' : ''),
    foot: isVoid(e) ? 'ยกเลิกแล้ว — ใบสำคัญถูกกลับรายการ ณ วันที่เดิม' + (e.certNo ? ' และ 50 ทวิ ' + e.certNo + ' ถูกยกเลิกด้วย' : '')
      : 'ค่าใช้จ่ายที่ลงบัญชีแล้วแก้ไม่ได้ ถ้าผิดให้กดยกเลิกเอกสาร ระบบจะยกเลิก 50 ทวิ และภาษีซื้อให้ด้วย แล้วบันทึกใหม่',
  });
}

function scExpenses() {
  const base = DB.docs.expense.filter((e) => periodOf(e.date) === STATE.period
    && (hit(e.no) || hit(e.partnerName) || hit(e.taxInvoiceNo || '') || e.lines.some((l) => hit(l.desc))));
  const rows = base.filter((d) => chipPass('expenses', d));
  const t = liveOnly(rows).reduce((a, e) => ({ b:a.b + e.base, v:a.v + e.vat, w:a.w + e.wht, n:a.n + e.net }), {b:0,v:0,w:0,n:0});
  return (STATE.sel ? expenseDetail(STATE.sel) : '')
    + card({
      title:'ค่าใช้จ่าย', sub: thPeriod(STATE.period) + ' · ' + countNote(rows, 'รายการ') + ' · หัก ณ ที่จ่ายรวม ' + fmt(t.w) + ' บาท',
      actions: btn('new:expense', '+ บันทึกค่าใช้จ่าย', periodIsOpen() ? 'primary' : 'disabled'),
      filters: listFilters('expenses', 'ค้นหาเลขที่ ผู้รับเงิน เลขใบกำกับ หรือรายการ', base),
      body: tbl({
        cols:[{t:'วันที่'},{t:'เลขที่เอกสาร'},{t:'ชื่อผู้จำหน่าย / โปรเจกต์'},{t:'หมวดหมู่'},{t:'ยอดรวมสุทธิ',a:'r'},{t:'สถานะ'}],
        rows: rows.map((e) => [thDateNum(e.date), docNoCell(e, e.certNo ? '50 ทวิ ' + e.certNo : ''), docNameCell(e),
          { html: '<span class="cat-pill">' + esc(expCategory(e)) + '</span><div class="dim">' + esc(e.lines[0].desc
            + (e.lines.length > 1 ? ' และอีก ' + (e.lines.length - 1) + ' รายการ' : '')) + '</div>' },
          e.wht ? { html: '<div>' + fmt(e.net) + '</div><div class="dim">หัก ณ ที่จ่าย ' + fmt(e.wht) + '</div>', cls: 'num' } : {n:e.net},
          docStatusCell('expense', e)]),
        rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + rows[i].no + '"',
        foot: ['', '', 'ยอดรวมทั้งหมด', '', {n:t.n}, ''],
        empty:'ยังไม่มีค่าใช้จ่ายในงวดนี้',
        emptyAction: periodIsOpen() ? btn('new:expense', 'บันทึกค่าใช้จ่ายรายการแรก', 'primary') : '',
      }),
      foot:'ค่าใช้จ่ายที่จ่ายทันที · ถ้ามีหัก ณ ที่จ่าย ระบบออกหนังสือรับรอง 50 ทวิ ให้เองในแถบหัก ณ ที่จ่าย · ซื้อเงินเชื่อให้ตั้งหนี้ผู้ขาย แล้วจ่ายผ่านเตรียมจ่ายเงิน',
    });
}

/* ===================================================================
   หัก ณ ที่จ่าย — หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)
   =================================================================== */
function whtCertDetail(no) {
  const c = DB.docs.whtCert.find((x) => x.no === no);
  if (!c) return '';
  const src = c.expenseNo ? ['expenses', c.expenseNo, 'ค่าใช้จ่าย']
    : c.paymentNo ? ['payments', c.paymentNo, 'ใบสำคัญจ่าย']
    : c.depositNo ? ['vdeposits', c.depositNo, 'ใบจ่ายเงินมัดจำ'] : null;
  const pv = c.paymentNo ? DB.docs.payment.find((x) => x.no === c.paymentNo) : null;
  return card({
    title:'หนังสือรับรองการหักภาษี ณ ที่จ่าย เลขที่ ' + c.no,
    sub:'ตามมาตรา 50 ทวิ แห่งประมวลรัษฎากร · ลงวันที่ ' + thDate(c.date),
    actions: (c.expenseNo ? btn('open:expenses:' + c.expenseNo, 'ดูค่าใช้จ่าย ' + c.expenseNo) : '')
      + (c.depositNo ? btn('open:vdeposits:' + c.depositNo, 'ดูใบจ่ายเงินมัดจำ ' + c.depositNo) : '')
      + (pv ? btn('open:bills:' + pv.billNo, 'ดูรายการตั้งหนี้ ' + pv.billNo) : '')
      + printBtn('whtCert', c.no) + btn('sel:', 'ปิด'),
    body: (isVoid(c) ? '<div class="void-banner"><b>ยกเลิกแล้ว</b><span>เพราะยกเลิก'
        + (src ? src[2] + ' ' + esc(src[1]) : '') + ' — ไม่เข้าแบบ ' + esc(c.form) + '</span></div>' : '')
      + '<div class="docgrid">'
      + '<div><div class="dim">ผู้มีหน้าที่หักภาษี ณ ที่จ่าย</div><b>' + esc(DB.company.name) + '</b>'
      + '<div>' + esc(DB.company.address) + '</div>'
      + '<div>เลขประจำตัวผู้เสียภาษี ' + esc(DB.company.taxId) + '</div></div>'
      + '<div><div class="dim">ผู้ถูกหักภาษี ณ ที่จ่าย</div><b>' + esc(c.partnerName) + '</b>'
      + '<div>เลขประจำตัวผู้เสียภาษี ' + esc(c.taxId || '—') + '</div>'
      + '<div>ยื่นในแบบ ' + esc(c.form) + '</div></div>'
      + '</div>'
      + tbl({
        cols:[{t:'ประเภทเงินได้'},{t:'วันที่จ่าย'},{t:'อัตรา',a:'r'},{t:'จำนวนเงินที่จ่าย',a:'r'},{t:'ภาษีที่หักและนำส่ง',a:'r'}],
        rows: [[c.incomeType, thDateNum(c.date), {c:c.rate + '%'}, {n:c.base}, {n:c.wht}]],
      })
      + (src ? '<div class="note">ออกจาก' + src[2] + 'เลขที่ ' + esc(src[1]) + ' โดยอัตโนมัติ — สองเอกสารนี้ผูกกัน ยอดตรงกันเสมอ</div>' : ''),
    foot:'ผู้จ่ายเงินหักภาษีไว้และนำส่งเอง · ภาษีรายการนี้เข้าแบบ ' + c.form + ' ของงวด ' + thPeriod(periodOf(c.date)),
  });
}

function scWhtCert() {
  const base = DB.docs.whtCert.filter((c) => periodOf(c.date) === STATE.period
    && (hit(c.no) || hit(c.partnerName) || hit(c.expenseNo || '') || hit(c.paymentNo || '') || hit(c.depositNo || '')));
  const rows = base.filter((d) => chipPass('whtcert', d));
  const ewht = DB.taxTx.filter((t) => t.kind === 'wht' && t.period === STATE.period && t.channel === 'e_wht' && !t.void);
  return (STATE.sel ? whtCertDetail(STATE.sel) : '')
    + card({
      title:'หัก ณ ที่จ่าย — หนังสือรับรอง 50 ทวิ',
      sub: thPeriod(STATE.period) + ' · ' + countNote(rows, 'ฉบับ'),
      actions: btn('new:whtcert', '+ ออกหนังสือรับรองหัก ณ ที่จ่าย', periodIsOpen() ? 'primary' : 'disabled'),
      filters: listFilters('whtcert', 'ค้นหาเลขที่ ผู้ถูกหัก หรือเอกสารต้นทาง', base),
      body: tbl({
        cols:[{t:'เลขที่'},{t:'วันที่'},{t:'ผู้ถูกหักภาษี'},{t:'เลขประจำตัวผู้เสียภาษี'},{t:'ยื่นในแบบ'},{t:'ประเภทเงินได้'},{t:'อัตรา',a:'r'},{t:'ฐานภาษี',a:'r'},{t:'ภาษีที่หัก',a:'r'},{t:'ออกจาก'},{t:'สถานะ'}],
        rows: rows.map((c) => [{mono:c.no}, thDateNum(c.date), c.partnerName, {mono:c.taxId},
          c.form, c.incomeType, {c:c.rate + '%'}, {n:c.base}, {n:c.wht},
          {mono: c.expenseNo || c.paymentNo || c.depositNo || '—'}, docStatusCell('whtCert', c)]),
        rowAttr: (r, i) => rowCls(rows[i]) + ' data-act="sel:' + r[0].mono + '"',
        foot: ['','','','','','','รวม', {n:liveOnly(rows).reduce((s, c) => s + c.base, 0)}, {n:liveOnly(rows).reduce((s, c) => s + c.wht, 0)}, '', ''],
        empty:'ไม่มีหนังสือรับรองที่ต้องออกในงวดนี้',
        emptyAction: periodIsOpen() ? btn('new:whtcert', 'ออกหนังสือรับรองฉบับแรก', 'primary') : '',
      })
      + (ewht.length ? '<div class="note">อีก ' + ewht.length + ' รายการ รวม ' + fmt(ewht.reduce((s, t) => s + t.tax, 0))
          + ' บาท นำส่งผ่าน e-Withholding Tax — ธนาคารออกหลักฐานให้ผู้รับเงินโดยตรง ระบบจึงไม่ออก 50 ทวิ ซ้ำ</div>' : ''),
      foot:'ทุกฉบับผูกกับการจ่ายเงินจริง — บันทึกค่าใช้จ่ายหรือจ่ายชำระเจ้าหนี้ที่มีหัก ณ ที่จ่าย ระบบออกให้ในแถบนี้เองอัตโนมัติ',
    });
}

/* ===================================================================
   เตรียมจ่ายเงิน
   =================================================================== */
const PB_LABEL = { pending_approval:['wait','รออนุมัติ'], approved:['open','อนุมัติแล้ว รอจ่าย'],
  paid:['paid','จ่ายแล้ว'], cancelled:['late','ยกเลิก'] };

function paymentBatchDetail(no) {
  const b = DB.docs.paymentBatch.find((x) => x.no === no);
  if (!b) return '';
  return card({
    title:'ใบเตรียมจ่าย เลขที่ ' + b.no,
    sub:'จัดทำ ' + thDate(b.date) + ' · กำหนดจ่าย ' + thDate(b.payDate) + ' · ' + PB_LABEL[b.status][1]
      + (b.paidDate ? ' เมื่อ ' + thDate(b.paidDate) : ''),
    actions: (b.status === 'pending_approval' ? btn('pb:approve:' + b.no, 'อนุมัติ', 'primary') : '')
      + (b.status === 'approved' ? btn('pb:pay:' + b.no, 'จ่ายตามใบเตรียมจ่าย', 'primary') : '')
      + (paymentBatchActive(b) ? btn('pb:cancel:' + b.no, 'ยกเลิก') : '')
      + printBtn('paymentBatch', b.no) + btn('sel:', 'ปิด'),
    body: tbl({
      cols:[{t:'ตั้งหนี้'},{t:'ผู้ขาย'},{t:'ใบกำกับผู้ขาย'},{t:'ครบกำหนด'},{t:'ยอดจ่าย',a:'r'},{t:'หัก ณ ที่จ่าย',a:'r'},{t:'จ่ายสุทธิ',a:'r'},{t:'ใบสำคัญจ่าย'}],
      rows: b.items.map((i) => [{mono:i.billNo}, i.partnerName, {mono:i.vendorNo}, thDateNum(i.due),
        {n:i.amount}, {n:i.wht}, {n:i.net},
        i.paymentNo ? {mono:i.paymentNo} : i.skipped ? {dim:i.skipped} : {dim:'—'}]),
      foot: ['รวม ' + b.items.length + ' ราย', '', '', '', {n:b.total}, {n:b.wht}, {n:b.net}, ''],
    })
    + '<div class="totals">'
    + '<div><span>ยอดตั้งหนี้ที่จะจ่าย</span><b>' + fmt(b.total) + '</b></div>'
    + '<div><span>หักภาษี ณ ที่จ่าย (ประมาณ)</span><b>' + fmt(b.wht) + '</b></div>'
    + '<div class="gt"><span>เงินที่ต้องเตรียม</span><b>' + fmt(b.net) + '</b></div>'
    + '</div>'
    + (b.statusReason ? '<div class="note">เหตุผลที่ยกเลิก: ' + esc(b.statusReason) + '</div>' : ''),
    foot:'จัดทำ → อนุมัติ → จ่าย · ตอนจ่าย ระบบออกใบสำคัญจ่ายทุกรายการ และออก 50 ทวิ ให้รายที่ต้องหักภาษีโดยอัตโนมัติ',
  });
}

function scPaymentPrep() {
  const all = DB.docs.paymentBatch;
  const rows = all.filter((b) => hit(b.no) || b.items.some((i) => hit(i.partnerName) || hit(i.billNo)));
  const pending = all.filter((b) => b.status === 'pending_approval');
  const approved = all.filter((b) => b.status === 'approved');
  const inBatch = new Set();
  all.filter(paymentBatchActive).forEach((b) => b.items.forEach((i) => inBatch.add(i.billNo)));
  const due = DB.docs.bill.filter((b) => billOutstanding(b) > 0 && !inBatch.has(b.no))
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
  return (STATE.sel ? paymentBatchDetail(STATE.sel) : '')
    + card({
      title:'เตรียมจ่ายเงิน',
      sub:'รออนุมัติ ' + pending.length + ' ใบ · อนุมัติแล้วรอจ่าย ' + approved.length + ' ใบ · เงินที่ต้องเตรียม '
        + fmt(pending.concat(approved).reduce((s, b) => s + b.net, 0)) + ' บาท',
      actions: btn('new:paymentbatch', '+ จัดทำใบเตรียมจ่าย', 'primary'),
      filters: searchBox('ค้นหาเลขที่ ผู้ขาย หรือรายการตั้งหนี้'),
      body: tbl({
        cols:[{t:'เลขที่'},{t:'วันที่จัดทำ'},{t:'กำหนดจ่าย'},{t:'ผู้ขาย',a:'c'},{t:'ยอดตั้งหนี้',a:'r'},{t:'หัก ณ ที่จ่าย',a:'r'},{t:'จ่ายสุทธิ',a:'r'},{t:'สถานะ'}],
        rows: rows.map((b) => [{mono:b.no}, thDateNum(b.date), thDateNum(b.payDate), {c:String(b.items.length)},
          {n:b.total}, {n:b.wht}, {n:b.net}, docStatusCell('paymentBatch', b)]),
        rowAttr: (r) => 'class="row-link" data-act="sel:' + r[0].mono + '"',
        empty:'ยังไม่มีใบเตรียมจ่าย',
        emptyAction: btn('new:paymentbatch', 'จัดทำใบเตรียมจ่ายใบแรก', 'primary'),
      })
      + '<div class="sub-h">เจ้าหนี้ค้างจ่ายที่ยังไม่อยู่ในใบเตรียมจ่าย (' + due.length + ')</div>'
      + tbl({
        cols:[{t:'ตั้งหนี้'},{t:'ผู้ขาย'},{t:'ครบกำหนด'},{t:'คงค้าง',a:'r'}],
        rows: due.slice(0, 12).map((b) => [{mono:b.no}, b.partnerName,
          b.due < TODAY ? {st:['late', thDateNum(b.due) + ' เลยกำหนด']} : thDateNum(b.due), {n:billOutstanding(b)}]),
        empty:'เจ้าหนี้ทุกรายอยู่ในใบเตรียมจ่ายแล้ว หรือจ่ายครบแล้ว',
      }),
      foot:'รวบรายการตั้งหนี้ที่ถึงกำหนด ส่งอนุมัติ แล้วจ่ายรวดเดียว · ไม่ผูกกับงวดบัญชี ตัวเลขเข้าบัญชีตอนกดจ่ายเท่านั้น',
    });
}

/* ===================================================================
   งบแสดงการเปลี่ยนแปลงส่วนของผู้ถือหุ้น
   =================================================================== */
function scEquity() {
  const from = yStart(), to = pEnd();
  const r = equityStatement(from, to);
  return card({
    title:'งบแสดงการเปลี่ยนแปลงส่วนของผู้ถือหุ้น',
    sub:'สำหรับงวดตั้งแต่ ' + thDate(from) + ' ถึง ' + thDate(to) + ' · หน่วย: บาท',
    actions: btnI('print', 'printer', 'พิมพ์'),
    body:'<div class="scroll"><table class="eq"><thead><tr><th>รายการ</th><th class="r">ทุนที่ออกและชำระแล้ว</th>'
      + '<th class="r">สำรองตามกฎหมาย</th><th class="r">กำไรสะสม</th><th class="r">รวม</th></tr></thead><tbody>'
      + r.rows.map((x) => '<tr' + (x.k ? ' class="' + x.k + '"' : '') + '><td>' + esc(x.label) + '</td>'
        + money(x.cap) + money(x.res) + money(x.ret) + money(x.total) + '</tr>').join('')
      + '</tbody></table></div>',
    foot: r.matchesBs
      ? 'ตรวจแล้ว: ส่วนของผู้ถือหุ้นปลายงวด ' + fmt(r.total) + ' บาท ตรงกับงบแสดงฐานะการเงิน ณ ' + thDate(to)
      : 'ยอดปลายงวดไม่ตรงกับงบแสดงฐานะการเงิน — ตรวจบัญชีหมวดส่วนของผู้ถือหุ้น',
  });
}

/* ===================================================================
   ข้อมูลกิจการ
   =================================================================== */
function scSettings() {
  const c = DB.company;
  const gaps = companyGaps();
  const yesNo = (v) => (v ? 'ใช่' : 'ไม่ใช่');
  return (gaps.length ? '<div class="demo-note"><div><b>ข้อมูลกิจการยังไม่ครบ</b><div>ขาด ' + esc(gaps.join(' · '))
      + ' — ใบกำกับภาษีต้องมีข้อมูลนี้ครบตามมาตรา 86/4</div></div><span class="grow"></span>'
      + btn('company:edit', 'กรอกข้อมูล', 'primary') + '</div>' : '')
    + card({
      title:'ข้อมูลกิจการ', sub:'พิมพ์ลงหัวเอกสารทุกใบ · แก้แล้วมีผลกับเอกสารที่พิมพ์หลังจากนี้',
      actions: btn('company:edit', 'แก้ไขข้อมูล', gaps.length ? '' : 'primary'),
      body:'<div class="kv">'
        + [['ชื่อผู้ประกอบการ', c.name], ['ชื่อภาษาอังกฤษ', c.nameEn || '—'],
           ['เลขประจำตัวผู้เสียภาษี', c.taxId || '—'], ['สถานประกอบการ', c.branchName || branchLabel(c.branch)],
           ['ที่อยู่', c.address || '—'], ['โทรศัพท์', c.phone || '—'],
           ['จดทะเบียนภาษีมูลค่าเพิ่ม', yesNo(c.vatRegistered !== false)], ['มาตรฐานการบัญชี', c.standard || 'TFRS for NPAEs'],
           ['รอบบัญชี', 'ปี พ.ศ. ' + (c.fiscalYear || '—')], ['ทุนชำระแล้ว', c.paidUpCapital ? fmt(c.paidUpCapital) + ' บาท' : '—'],
           ['ผู้ทำบัญชี', c.bookkeeper || '—'], ['ผู้สอบบัญชี', c.auditor || '—']]
          .map((x) => '<div><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b></div>').join('')
        + '</div>',
      foot:'ข้อมูลผู้ซื้อบนเอกสารเก่าไม่เปลี่ยนตาม เพราะระบบเก็บข้อมูล ณ วันที่ออกไว้ทุกใบ',
    })
    + companiesCard()
    + card({
      title:'การแสดงผล', sub:'ตั้งค่าเฉพาะเบราว์เซอร์เครื่องนี้ ไม่กระทบข้อมูลบัญชี',
      body:'<div class="set-rows">'
        + '<div><span>ปีบนหน้าจอ</span><div class="chips">'
        + chip('era:be', 'พ.ศ. ' + (Number(TODAY.slice(0, 4)) + 543), !YEAR_ERA.ce) + chip('era:ce', 'ค.ศ. ' + TODAY.slice(0, 4), YEAR_ERA.ce)
        + '</div><small>เอกสารที่พิมพ์ ใบกำกับภาษี และแบบภาษี ใช้ พ.ศ. เสมอ</small></div>'
        + '<div><span>ความหนาแน่นของตาราง</span><div class="chips">'
        + DENSITY.map((d) => chip('density:' + d[0], d[1], densityNow() === d[0])).join('')
        + '</div><small>กระชับ = เห็นรายการได้มากขึ้นต่อหน้าจอ</small></div>'
        + '<div><span>โหมดสี</span><div class="chips">'
        + chip(themeNow() === 'dark' ? 'theme' : '', 'สว่าง', themeNow() !== 'dark') + chip(themeNow() === 'dark' ? '' : 'theme', 'มืด', themeNow() === 'dark')
        + '</div><small>ค่าเริ่มต้นตามระบบปฏิบัติการ</small></div>'
        + '<div><span>มุมมองที่บันทึกไว้</span><div>' + (savedViews().length
          ? savedViews().map((v) => '<span class="view-chip"><button class="chip" data-act="sview:' + v.id + '">' + icon('bookmark') + esc(v.name)
            + '</button><button class="view-x" data-act="sviewdel:' + v.id + '" aria-label="ลบมุมมอง ' + esc(v.name) + '">×</button></span>').join(' ')
          : '<span class="dim">ยังไม่มี — กดไอคอนที่คั่นหน้าในแถบตัวกรองของรายการเอกสารเพื่อบันทึก</span>') + '</div></div>'
        + '</div>',
    })
    /* เลขที่เอกสาร และค่าเริ่มต้นของเอกสารใหม่ — ui-master.js */
    + numberingCard()
    + docDefaultsCard()
    + inventoryMethodCard()
    + accessCard()
    + widgetCard();
}

const SCREENS = {
  dashboard: scDashboard, close: scClose,
  invoices: scInvoices, receipts: scReceipts, creditnotes: scCreditNotes,
  ar: () => agingScreen('ar'), customers: () => partnerScreen('customer'),
  bills: scBills, payments: scPayments, ap: () => agingScreen('ap'),
  vendors: () => partnerScreen('vendor'),
  cashflow: scCashFlow,
  journals: scJournals, ledger: scLedger, tb: scTrialBalance, coa: scCoa,
  vatout: () => vatRegister('vat_output'), vatin: () => vatRegister('vat_input'),
  pp30: scPp30, pnd: scPnd, whtcert: scWhtCert, taxcal: scTaxCal,
  items: scItems, stockmoves: scStockMoves, stockadj: scStockAdj, stockcard: scStockCard,
  payroll: scPayroll, employees: scEmployees,
  bs: scBalanceSheet, pl: scIncomeStatement,
  debitnotes: scDebitNotes, cashsales: scCashSales,
  quotations: () => tradeDocScreen('quotation'),
  salesorders: () => tradeDocScreen('salesOrder'),
  purchaseorders: () => tradeDocScreen('purchaseOrder'),
  billingnotes: scBillingNotes, goodsreceipts: scGoodsReceipts,
  equity: scEquity, settings: scSettings,
  expenses: scExpenses, paymentprep: scPaymentPrep,
  jgeneral: () => journalBookScreen('general'), jpurchase: () => journalBookScreen('purchase'),
  jsales: () => journalBookScreen('sales'), jpayment: () => journalBookScreen('payment'),
  jreceipt: () => journalBookScreen('receipt'),
  audit: scAudit, about: scAbout,
  import: scImport, importResult: scImportResult,
};

/* ===================================================================
   นำเข้าข้อมูลจากระบบเดิม
   =================================================================== */
/** ผลตรวจไฟล์ (tbFileChecks) กับผลตรวจการนับซ้ำ (importPreflight) ของไฟล์ที่ลากเข้ามา */
function impChecks(I) {
  if (!I || !I.tb) return { file: [], pre: [] };
  const mode = I.mode || 'opening';
  const period = I.period || STATE.period;
  const date = mode === 'movement' ? endOfMonth(period + '-01') : (I.cutoff || pStart());
  return {
    file: tbFileChecks({ rows: I.rows, headerRow: I.headerRow, map: I.map, sets: I.sets || [], tb: I.tb,
      mode, date, period, dates: I.dates }),
    pre: importPreflight(mode, date, period),
  };
}

function scImport() {
  const IMP = STATE.imp || {};
  const accOptions = '<option value="">— เลือกบัญชีปลายทาง —</option>'
    + DB.accounts.filter((a) => a.postable)
      .map((a) => '<option value="' + a.code + '">' + esc(a.code + ' ' + a.name) + '</option>').join('');

  const step1 = card({
    title:'นำเข้าข้อมูลจากระบบบัญชีเดิม',
    sub:'รองรับไฟล์ .xlsx และ .csv ที่ส่งออกจากโปรแกรมบัญชีเดิม และแฟ้ม .json จากตัวดึงข้อมูล FlowAccount',
    body:'<div class="drop" id="drop">'
      + '<input type="file" id="file" accept=".xlsx,.xls,.csv,.txt,.json" hidden>'
      + '<div class="drop-in">'
      + '<b>ลากไฟล์มาวางที่นี่</b>'
      + '<div class="dim">หรือ</div>'
      + btn('pick:file', 'เลือกไฟล์จากเครื่อง', 'primary')
      + '<div class="dim" style="margin-top:14px">'
      + 'งบทดลอง — FlowAccount: เมนู รายงาน → หมวด บัญชี → งบทดลอง → เลือกช่วงเวลา → ดาวน์โหลด Excel<br>'
      + 'ผังบัญชี — เมนู บริหารบัญชี → ผังบัญชี → ปุ่ม เพิ่มเติม → ดาวน์โหลด Excel<br>'
      + 'สินค้าคงเหลือ (ตั้งยอดสินค้ายกมา) — ไฟล์ที่มี รหัส ชื่อสินค้า จำนวนคงเหลือ และต้นทุนต่อหน่วยหรือมูลค่า<br>'
      + 'สมุดรายชื่อ / สินค้าและบริการ — ไฟล์รายชื่อลูกค้า ผู้ขาย หรือรายการสินค้าจากโปรแกรมเดิม หรือแบบฟอร์มด้านล่าง<br>'
      + 'ไม่ต้องแก้ไฟล์ก่อน ลากไฟล์ที่ดาวน์โหลดมาได้เลย ระบบจะถามเองถ้าอ่านไม่ออก</div>'
      + '</div></div>'
      + (IMP.error ? '<div class="note warn">' + esc(IMP.error) + '</div>' : ''),
    foot:'ไฟล์ถูกอ่านในเครื่องคุณเท่านั้น ไม่ได้อัปโหลดไปที่ใด',
  });

  const blank = card({
    title: DB.isDemo ? 'เริ่มจากบริษัทเปล่า — ทำขั้นนี้ก่อน' : 'เริ่มจากบริษัทเปล่า',
    sub:'ล้างข้อมูลตัวอย่างทิ้ง เหลือแต่ผังบัญชีและงวดบัญชี พร้อมรับข้อมูลจริงของคุณ',
    actions: btn('blank:new', 'ตั้งค่าบริษัทใหม่'),
    body:(DB.isDemo ? '<div class="note warn">ตอนนี้ระบบยังใช้ข้อมูลตัวอย่างอยู่ '
        + 'ถ้านำเข้าข้อมูลจริงทับไปเลย ตัวเลขจะปนกันและยอดคุมจะไม่มีทางตรง</div>' : '')
      + '<div class="prose"><p>ก่อนย้ายข้อมูลจริงเข้ามา ควรเริ่มจากบริษัทเปล่าก่อน '
      + 'ไม่งั้นตัวเลขของคุณจะปนกับข้อมูลตัวอย่างที่ระบบสร้างไว้ให้ลอง '
      + 'และยอดคุมจะไม่มีทางตรง</p>'
      + '<p class="dim">ตอนนี้กำลังใช้ข้อมูลของ <b>' + esc(DB.company.name) + '</b> '
      + 'มีใบสำคัญ ' + DB.entries.length + ' ใบ · ใบกำกับภาษี ' + DB.docs.invoice.length + ' ฉบับ</p></div>',
    foot:'ข้อมูลเดิมทั้งหมดจะหายถาวร ระบบจะถามยืนยันอีกครั้งก่อนทำ',
  });

  /* ประวัติการนำเข้า — ต้องเห็นและย้อนกลับได้ ไม่งั้นนำเข้าผิดแล้วไปต่อไม่ถูก */
  const past = listImports();
  const history = past.length ? card({
    title:'สิ่งที่นำเข้าไปแล้ว',
    sub:'นำเข้าผิดก็ยกเลิกได้ ระบบจะกลับรายการให้ตามกฎหมาย แล้วนำเข้าใหม่ได้ทันที',
    body: tbl({
      cols:[{t:'ใบสำคัญ'},{t:'วันที่'},{t:'นำเข้าเป็น'},{t:'จำนวนบัญชี',a:'r'},{t:'ยอดรวม',a:'r'},{t:'สถานะ'},{t:''}],
      rows: past.map((im) => [{mono:im.no}, thDateNum(im.date),
        im.kind === 'movement' ? 'ยอดเคลื่อนไหว ' + thPeriod(im.key) : 'ยอดยกมา',
        {c:String(im.lines)}, {n:im.total},
        im.status === 'reversed' ? {st:['late','ยกเลิกแล้ว']} : {st:['paid','ใช้งานอยู่']},
        im.status === 'reversed'
          ? {dim:'กลับรายการด้วย ' + im.reversedBy}
          : {html: btn('impundo:' + im.no, 'ยกเลิกการนำเข้านี้')}]),
    }),
    foot:'การยกเลิกไม่ได้ลบใบเดิมทิ้ง แต่สร้างใบกลับรายการคู่กัน ตาม พ.ร.บ.การบัญชี มาตรา 20 '
      + 'บัญชีที่สร้างไว้จากการนำเข้ายังอยู่ในผังบัญชี ยอดเป็นศูนย์ ใช้ต่อได้เลย',
  }) : '';

  const health = past.some((im) => im.status !== 'reversed') ? importHealthCard() : '';
  /* สมุดรายชื่อและสินค้า (ui-master.js) */
  const mInfo = masterInfoCard(), mDone = masterDoneCard(), mHist = masterHistoryCard();
  if (!IMP.rows) return step1 + mDone + mInfo + health + history + mHist + blank;
  if (IMP.kind === 'master') return step1 + masterImportCard(IMP) + mHist + blank;

  /* ---- ไฟล์ไม่ใช่งบทดลอง บอกให้ชัดว่าไฟล์ไหนที่ต้องใช้ ---- */
  if (IMP.kind === 'stock') return step1 + importStockCard(IMP) + history + blank;
  if (IMP.kind === 'openItems') return step1 + importOpenItemsCard(IMP) + history + blank;
  if (IMP.kind === 'ledger' || IMP.kind === 'chart') {
    const isLedger = IMP.kind === 'ledger';
    return step1 + card({
      title: isLedger ? 'ไฟล์นี้คือบัญชีแยกประเภท ไม่ใช่งบทดลอง' : 'ไฟล์นี้คือผังบัญชี ไม่ใช่งบทดลอง',
      sub: esc(IMP.name) + ' · ' + IMP.rows.length + ' แถว',
      actions: btn('imp:reset', 'เลือกไฟล์ใหม่', 'primary'),
      body:'<div class="note warn">'
        + (isLedger
            ? 'ไฟล์นี้เก็บรายการเคลื่อนไหวทีละรายการตลอดทั้งปี ไม่ใช่ยอดคงเหลือ '
              + 'ถ้านำเข้าเป็นยอดยกมา ตัวเลขจะกลายเป็นผลรวมรายการทั้งปีซึ่งไม่ใช่ยอดจริง '
              + 'ระบบจึงไม่ยอมนำเข้าให้'
            : 'ไฟล์ผังบัญชีมีแต่รายชื่อบัญชี ไม่มีตัวเลขยอดคงเหลือ จึงตั้งยอดยกมาไม่ได้')
        + '</div>'
        + '<div class="prose"><p><b>ไฟล์ที่ต้องใช้คือ งบทดลอง</b> — ใน FlowAccount ไปที่ '
        + 'เมนู <b>รายงาน</b> → หมวด <b>บัญชี</b> → <b>งบทดลอง</b> → เลือกช่วงเวลาให้สิ้นสุดที่วันตัดยอด '
        + '→ กดแสดงผลรายงาน → <b>ดาวน์โหลด Excel</b></p>'
        + (isLedger
            ? '<p class="dim">เก็บไฟล์บัญชีแยกประเภทไว้ได้ ใช้ตรวจย้อนกลับตอนยอดไม่ตรงว่ารายการไหนทำให้ต่าง</p>'
            : '<p class="dim">ไม่ต้องนำผังบัญชีเข้ามาเอง ระบบสร้างบัญชีตามรหัสเดิมให้อัตโนมัติ'
              + 'ตอนนำเข้างบทดลองอยู่แล้ว</p>')
        + '</div>',
    }) + history + blank;
  }

  /* ---- อ่านไฟล์ได้แล้ว ให้เลือกคอลัมน์ ---- */
  const head = IMP.rows[IMP.headerRow] || [];
  const width = IMP.rows.slice(0, 40).reduce((w, r) => Math.max(w, r.length), head.length);
  const colLetter = (i) => (i < 26 ? String.fromCharCode(65 + i)
    : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
  /* ตัวอย่างข้อมูลจริงในคอลัมน์นั้น ช่วยให้เลือกถูกแม้หัวตารางจะว่างหรืออ่านไม่ออก */
  const sampleOf = (i) => {
    const r = IMP.rows.slice(IMP.headerRow + 1).find((x) => String(x[i] || '').trim() !== '');
    const v = r ? String(r[i]).trim() : '';
    return v.length > 18 ? v.slice(0, 18) + '…' : v;
  };
  const colOpts = function (sel) {
    let h = '<option value="">— ไม่ใช้ —</option>';
    for (let i = 0; i < width; i++) {
      const label = String(head[i] === undefined ? '' : head[i]).trim();
      const sample = sampleOf(i);
      h += '<option value="' + i + '"' + (String(i) === String(sel) ? ' selected' : '') + '>'
        + esc(colLetter(i) + ' · ' + (label || '(ไม่มีหัวคอลัมน์)')
          + (sample ? ' — เช่น ' + sample : '')) + '</option>';
    }
    return h;
  };
  const rowOpts = function () {
    let h = '';
    const n = Math.min(IMP.rows.length, 30);
    for (let i = 0; i < n; i++) {
      const txt = IMP.rows[i].map((c) => String(c || '').trim()).filter(Boolean).join(' | ');
      h += '<option value="' + i + '"' + (i === IMP.headerRow ? ' selected' : '') + '>'
        + esc('แถวที่ ' + (IMP.rows[i].line || i + 1) + ': ' + (txt.length > 60 ? txt.slice(0, 60) + '…' : txt || '(แถวว่าง)'))
        + '</option>';
    }
    return h;
  };
  /* ตารางดิบให้เห็นหน้าตาไฟล์จริง ๆ พร้อมตัวอักษรคอลัมน์เหมือนใน Excel */
  const rawGrid = function () {
    const n = Math.min(IMP.rows.length, 12);
    let h = '<div class="scroll"><table class="grid"><thead><tr><th></th>';
    for (let i = 0; i < width; i++) h += '<th>' + colLetter(i) + '</th>';
    h += '</tr></thead><tbody>';
    for (let i = 0; i < n; i++) {
      h += '<tr' + (i === IMP.headerRow ? ' class="hd"' : '') + '><th>' + (IMP.rows[i].line || i + 1) + '</th>';
      for (let j = 0; j < width; j++) {
        const v = String(IMP.rows[i][j] === undefined ? '' : IMP.rows[i][j]).trim();
        h += '<td>' + esc(v.length > 22 ? v.slice(0, 22) + '…' : v) + '</td>';
      }
      h += '</tr>';
    }
    return h + '</tbody></table></div>';
  };

  const preview = IMP.tb ? previewOpening(IMP.tb.rows, IMP.overrides || {}) : null;
  const readCount = IMP.tb ? IMP.tb.rows.length : 0;
  const mode = IMP.mode || 'opening';
  const sets = IMP.sets || [];
  const curSet = sets.find((x) => sameSet(x, IMP.map)) || null;
  const chk = impChecks(IMP);
  const allChecks = chk.file.concat(chk.pre);
  /* คำเตือนที่ตรงกับสิ่งที่ผู้ใช้กำลังจะทำ ไม่ใช่คำอธิบายรวม ๆ ที่อ่านแล้วยังไม่รู้ว่าต้องทำอะไร */
  const modeNote = mode === 'movement'
    ? '<div class="note">ไฟล์ที่ใช้ต้องเป็นงบทดลองที่ดึงมา<b>เฉพาะเดือนนั้นเดือนเดียว</b> '
      + '(ตั้งช่วงเวลาใน FlowAccount เป็นวันที่ 1 ถึงวันสิ้นเดือน) ถ้าใช้ไฟล์รายปี '
      + 'ตัวเลขทั้งปีจะไปกองอยู่เดือนเดียว</div>'
    : '<div class="note">ยอดยกมาลงใบสำคัญ<b>ใบเดียว</b> ณ วันตัดยอด ใช้ชุด<b>ยอดสะสมหรือยอดคงเหลือ</b> '
      + 'เหมาะกับการเริ่มใช้ระบบ ถ้าอยากให้งบกำไรขาดทุน<b>รายเดือน</b>ของปีนี้ถูกต้องด้วย '
      + 'ให้เปลี่ยนเป็นแบบยอดเคลื่อนไหวแล้วนำเข้าเดือนละไฟล์</div>';
  const setName = (x) => x.label + (x.role !== 'unknown' && norm(x.label).indexOf(norm(ROLE_TH[x.role])) < 0 ? ' — ' + ROLE_TH[x.role] : '')
    + ' (คอลัมน์ ' + colLetter(x.debit) + (x.credit !== undefined ? '/' + colLetter(x.credit) : ' ยอดเดียว ติดลบ = เครดิต') + ')';

  const step2 = card({
    title: IMP.needsMapping ? 'บอกระบบหน่อยว่าคอลัมน์ไหนคืออะไร' : 'ตรวจไฟล์ก่อนนำเข้า',
    sub: esc(IMP.name) + ' · ' + IMP.rows.length + ' แถว · '
      + (readCount ? 'อ่านบัญชีที่มียอดได้ ' + readCount + ' บัญชี' : 'ยังอ่านบัญชีไม่ได้'),
    actions: btn('imp:reset', 'เลือกไฟล์ใหม่'),
    body:(IMP.needsMapping && !sets.length
        ? '<div class="note warn">ระบบเดาหัวตารางเองไม่ได้ แต่ไม่ต้องแก้ไฟล์ '
          + 'ดูตารางข้างล่างว่าคอลัมน์ไหนคือรหัสบัญชี ชื่อบัญชี เดบิต เครดิต '
          + 'แล้วเลือกตัวอักษรคอลัมน์ให้ตรงกัน — เลือกเสร็จตัวเลขจะขึ้นให้ตรวจทันที</div>'
        : '')
      + (!curSet && sets.length
        ? '<div class="note warn"><b>ไฟล์นี้มีตัวเลข ' + sets.length + ' ชุด</b> แต่หัวตารางไม่ได้บอกชัดว่าชุดไหนคือยอดคงเหลือ '
          + 'ระบบจึงไม่เดาให้ — เลือกชุดในช่อง "ใช้ตัวเลขชุดไหนในไฟล์" ให้ตรงกับไฟล์จริง</div>'
        : '')
      + '<div class="sub-h">หน้าตาไฟล์จริง 12 แถวแรก (แถวที่ระบายสีคือหัวตาราง)</div>'
      + rawGrid()
      + '<div class="flds">'
      + '<div class="fld-w"><label for="impMode">จะนำตัวเลขชุดนี้เข้าเป็นอะไร</label>'
        + '<select id="impMode">'
        + '<option value="opening"' + (mode === 'opening' ? ' selected' : '') + '>'
          + 'ยอดยกมา — ตั้งต้นครั้งเดียว ณ วันตัดยอด</option>'
        + '<option value="movement"' + (mode === 'movement' ? ' selected' : '') + '>'
          + 'ยอดเคลื่อนไหวของเดือนเดียว — ลงเดือนละไฟล์</option>'
        + '</select></div>'
      + (sets.length > 1 || (sets.length && !curSet)
          ? '<div class="fld-w"><label for="impPair">ใช้ตัวเลขชุดไหนในไฟล์</label>'
            + '<select id="impPair">'
            + (curSet ? '' : '<option value="" selected>— เลือกชุดตัวเลข —</option>')
            + sets.map((x, i) => '<option value="' + i + '"' + (x === curSet ? ' selected' : '') + '>'
                + esc(setName(x)) + '</option>').join('')
            + '</select></div>'
          : '')
      + (mode === 'movement'
          ? field({ name:'impPeriod', label:'ตัวเลขชุดนี้เป็นของเดือนไหน', type:'select',
              value: IMP.period || STATE.period,
              options: DB.periods.map((pd) => [pd.code, thPeriod(pd.code)
                + (pd.status === 'open' ? '' : ' (ปิดแล้ว)')]),
              hint:'ระบบจะลงใบสำคัญวันสิ้นเดือนของเดือนนี้' })
          : field({ name:'cutoff', label:'วันตัดยอด (ยอดยกมาจะลงบัญชีวันนี้)', type:'date',
              value: IMP.cutoff || pStart(),
              hint: IMP.dates ? 'ไฟล์ระบุ' + (IMP.dates.from ? 'ช่วง ' + thDate(IMP.dates.from) + ' ถึง ' : ' ณ ') + thDate(IMP.dates.to)
                : 'ต้องอยู่ในงวดที่ยังเปิดอยู่ — ใช้วันเดียวกับวันที่ของงบทดลอง' }))
      + '</div>'
      /* เดาไม่ออกหรืออ่านไม่ได้สักบรรทัด ต้องกางช่องเลือกคอลัมน์ให้เห็นทันที
         ไม่ใช่ซ่อนไว้ใต้หัวข้อที่ผู้ใช้ไม่รู้ว่าต้องกด */
      + '<details class="adv"' + (IMP.needsMapping || !readCount ? ' open' : '')
      + '><summary>เลือกคอลัมน์เองทีละช่อง (ปกติไม่ต้องแตะ)</summary>'
      + '<div class="flds">'
      + '<div class="fld-w"><label for="impHeaderRow">หัวตารางอยู่แถวไหน</label>'
        + '<select id="impHeaderRow">' + rowOpts() + '</select></div>'
      + '<div class="fld-w"><label for="c_code">คอลัมน์รหัสบัญชี</label><select id="c_code" class="impcol" data-k="code">' + colOpts(IMP.map.code) + '</select></div>'
      + '<div class="fld-w"><label for="c_name">คอลัมน์ชื่อบัญชี</label><select id="c_name" class="impcol" data-k="name">' + colOpts(IMP.map.name) + '</select></div>'
      + '<div class="fld-w"><label for="c_debit">คอลัมน์เดบิต</label><select id="c_debit" class="impcol" data-k="debit">' + colOpts(IMP.map.debit) + '</select></div>'
      + '<div class="fld-w"><label for="c_credit">คอลัมน์เครดิต</label><select id="c_credit" class="impcol" data-k="credit">' + colOpts(IMP.map.credit) + '</select></div>'
      + '</div></details>'
      + modeNote
      + '<div class="sub-h">ตัวอย่าง 8 แถวแรกที่อ่านได้</div>'
      + tbl({
          cols:[{t:'รหัส'},{t:'ชื่อบัญชี'},{t:'เดบิต',a:'r'},{t:'เครดิต',a:'r'},{t:'จับคู่กับ'}],
          rows: (IMP.tb ? IMP.tb.rows.slice(0, 8) : []).map(function (r) {
            const t = (IMP.overrides || {})[r.code || r.name] || matchAccount(r.code, r.name);
            /* "+subType" = สร้างบัญชีใหม่ในบรรทัดงบที่เลือก ไม่ใช่รหัสบัญชี — ห้ามส่งเข้า acc() */
            if (t && t.charAt(0) === '+') return [{mono:r.code}, r.name, {n:r.debit}, {n:r.credit}, {dim:'สร้างใหม่ · ' + subTypeLabel(t.slice(1))}];
            const a = t ? DB.accounts.find((x) => x.code === t) : null;
            return [{mono:r.code}, r.name, {n:r.debit}, {n:r.credit},
              a ? {dim: a.code + ' ' + a.name} : (proposeAccount(r.code, r.name) && !codeClash(r.code) ? {dim:'สร้างใหม่ตามรหัสเดิม'} : {st:['late','ยังไม่จับคู่']})];
          }),
          empty:'ยังอ่านบรรทัดที่มียอดไม่ได้ — เลือกคอลัมน์ให้ตรงกับตารางข้างบนก่อน',
        })
      + (IMP.tb && IMP.tb.skipped.length
          ? '<details class="adv"><summary>ข้ามไป ' + IMP.tb.skipped.length + ' แถว (ผลรวม หัวข้อ ยอดยกไป–ยกมา หรืออ่านไม่ออก) — กดดูทุกแถว</summary>'
            + tbl({ cols:[{t:'แถวในไฟล์',a:'r'},{t:'รหัส'},{t:'ชื่อ'},{t:'เหตุผล'}],
                rows: IMP.tb.skipped.map((x) => [{c:String(x.line)}, {mono:x.code || ''}, x.name || '', x.bad ? {st:['late', x.why]} : {dim:x.why}]) })
            + '</details>'
          : ''),
  });

  const verify = preview ? importVerifyCard(IMP, mode) : '';
  if (!preview) return step1 + step2 + health + history + blank;

  /* ตรวจไฟล์ก่อนนำเข้า — สิ่งที่ "เดบิต = เครดิต" อย่างเดียวจับไม่ได้ */
  const IMP_ST = { ok:['paid','ผ่าน'], warn:['wait','ควรดู'], bad:['late','ต้องยืนยัน'], stop:['late','ต้องแก้ก่อน'] };
  const stops = allChecks.filter((c) => c.level === 'stop');
  const bads = allChecks.filter((c) => c.level === 'bad');
  const checkCard = allChecks.length ? card({
    title:'ตรวจไฟล์ก่อนนำเข้า',
    sub: stops.length ? 'มี ' + stops.length + ' เรื่องที่ต้องแก้ก่อน นำเข้าไม่ได้จนกว่าจะแก้'
      : bads.length ? bads.length + ' เรื่องต้องตรวจกับไฟล์ต้นฉบับแล้วยืนยัน'
      : 'ผ่านทุกข้อที่ตรวจได้',
    body: tbl({ cols:[{t:'ผล'},{t:'เรื่อง'},{t:'รายละเอียด'}],
        rows: allChecks.map((c) => [{st: IMP_ST[c.level]}, c.title, {dim: c.detail}]) })
      + (bads.length && !stops.length
        ? '<label class="ack"><input type="checkbox" id="impAck"' + (IMP.ack ? ' checked' : '') + '> '
          + 'ตรวจกับไฟล์ต้นฉบับแล้วทุกข้อที่ขึ้นว่า "ต้องยืนยัน" ตัวเลขถูกต้อง นำเข้าได้ (บันทึกไว้ในประวัติการแก้ไข)</label>'
        : ''),
  }) : '';
  const canRun = preview.ready && !stops.length && (!bads.length || IMP.ack);

  /* ตัวเลือกบรรทัดงบสำหรับบัญชีที่จะสร้างใหม่ จัดกลุ่มตามบรรทัดงบให้เลือกง่าย */
  const fsOpts = (function () {
    const list = fsChoices();
    let h = '', group = null;
    list.forEach(function (o) {
      if (o.group !== group) {
        if (group !== null) h += '</optgroup>';
        h += '<optgroup label="' + esc(o.group) + '">';
        group = o.group;
      }
      h += '<option value="+' + esc(o.sub) + '">' + esc(o.label) + '</option>';
    });
    return h + (group !== null ? '</optgroup>' : '');
  })();
  const fsSelect = (key, sub) =>
    '<select class="impmap" data-key="' + esc(key) + '">'
    + fsOpts.replace('value="+' + esc(sub) + '"', 'value="+' + esc(sub) + '" selected')
    + '<optgroup label="หรือรวมเข้าบัญชีที่ระบบมีอยู่แล้ว">'
    + DB.accounts.filter((a) => a.postable && !a.imported)
        .map((a) => '<option value="' + a.code + '">' + esc(a.code + ' ' + a.name) + '</option>').join('')
    + '</optgroup></select>';

  const step3 = card({
    title:'สรุปสิ่งที่จะเกิดขึ้น',
    sub: mode === 'movement'
      ? 'จะลงใบสำคัญของงวด ' + thPeriod(IMP.period || STATE.period) + ' หนึ่งใบ'
      : 'ยังไม่มีอะไรถูกบันทึกจนกว่าจะกดปุ่มนำเข้า',
    actions: btn('imp:run', mode === 'movement' ? 'ลงยอดเคลื่อนไหวของเดือนนี้' : 'นำเข้ายอดยกมา',
      canRun ? 'primary' : 'disabled'),
    body:'<div class="reco">'
      + '<div><span>บัญชีที่ตรงกับผังของระบบ</span><b>' + preview.matched.length + ' บัญชี</b></div>'
      + '<div><span>บัญชีที่จะสร้างใหม่ตามรหัสเดิม</span><b>' + preview.creating.length + ' บัญชี</b></div>'
      + '<div><span>บัญชีที่ยังจับคู่ไม่ได้</span><b class="' + (preview.unmatched.length ? 'neg' : '') + '">'
        + preview.unmatched.length + ' บัญชี</b></div>'
      + '<div><span>เดบิตรวม</span><b>' + fmt(preview.totalDr) + '</b></div>'
      + '<div><span>เครดิตรวม</span><b>' + fmt(preview.totalCr) + '</b></div>'
      + '<div class="gt"><span>ผลต่าง</span><b class="' + (preview.balanced ? '' : 'neg') + '">'
        + fmt(preview.diff) + '</b></div></div>'
      /* ทุกบรรทัดที่จะรวมเข้าบัญชีที่มีอยู่ ต้องเห็นครบ ไม่ใช่แค่ 8 แถวแรก — จับคู่ผิดคือตัวเลขผิดบัญชีทั้งก้อน */
      + (preview.matched.length
          ? '<details class="adv"' + (preview.matched.some((r) => r.typeWarn) ? ' open' : '') + '><summary>บัญชีที่จะรวมเข้าบัญชีที่มีในผังแล้ว '
            + preview.matched.length + ' บรรทัด — กดดูว่าแต่ละบรรทัดไปลงบัญชีไหน</summary>'
            + tbl({
                cols:[{t:'รหัสเดิม'},{t:'ชื่อบัญชีเดิม'},{t:'เดบิต',a:'r'},{t:'เครดิต',a:'r'},{t:'ลงบัญชี'}],
                rows: preview.matched.map((r) => [{mono:r.code}, r.name, {n:r.debit}, {n:r.credit},
                  r.typeWarn ? {st:['late', r.target + ' ' + r.targetName + ' — ' + r.typeWarn]}
                    : {dim: r.target + ' ' + r.targetName + (r.how === 'user' ? ' (เลือกเอง)' : '')}]),
              })
            + '</details>'
          : '')
      + (preview.creating.length
          ? '<div class="sub-h">บัญชีที่ระบบจะสร้างใหม่ให้ โดยใช้รหัสและชื่อเดิมของคุณ</div>'
            + '<div class="note">ระบบเดาให้แล้วว่าบัญชีแต่ละตัวควรอยู่บรรทัดไหนของงบการเงิน '
            + 'ไล่ดูให้ครบ ถ้าตัวไหนไม่ถูกให้เปลี่ยนในช่องขวาสุด</div>'
            + tbl({
                cols:[{t:'รหัสเดิม'},{t:'ชื่อบัญชี'},{t:'เดบิต',a:'r'},{t:'เครดิต',a:'r'},{t:'จะไปอยู่บรรทัดงบ'}],
                rows: preview.creating.map((r) => [{mono:r.code}, r.name, {n:r.debit}, {n:r.credit},
                  {html: '<div class="dim" style="margin-bottom:4px">' + esc(r.fsLine || '—') + '</div>'
                    + fsSelect(r.code || r.name, r.subType)}]),
              })
          : '')
      + (preview.unmatched.length
          ? '<div class="sub-h">เลือกบัญชีปลายทางให้ครบก่อนนำเข้า</div>'
            + tbl({
                cols:[{t:'รหัสเดิม'},{t:'ชื่อบัญชีเดิม'},{t:'เดบิต',a:'r'},{t:'เครดิต',a:'r'},{t:'ลงบัญชีของเราที่'}],
                rows: preview.unmatched.map((r) => [{mono:r.code}, r.reason ? {html: esc(r.name) + '<div class="dim">' + esc(r.reason) + '</div>'} : r.name, {n:r.debit}, {n:r.credit},
                  {html:'<select class="impmap" data-key="' + esc(r.code || r.name) + '">' + accOptions + '</select>'}]),
              })
          : '')
      + (preview.balanced ? '' : '<div class="note warn">เดบิตรวมไม่เท่ากับเครดิตรวม '
          + 'มักเกิดจากเลือกคอลัมน์ผิดคู่ — งบทดลองมักมีทั้งคู่ยอดยกมา คู่เคลื่อนไหว และคู่ยอดคงเหลือ '
          + 'ให้เลือกคู่ยอดคงเหลือปลายงวด</div>'),
    foot: canRun
      ? 'ระบบจะสร้างใบสำคัญ "ยอดยกมา" หนึ่งใบ ลงวันที่ตามที่เลือก แก้ไม่ได้ ถ้าผิดต้องกลับรายการ'
        + (preview.creating.length ? ' · บัญชีที่สร้างใหม่จะเข้าไปอยู่ในผังบัญชีถาวร' : '')
      : 'ยังนำเข้าไม่ได้ — ' + (!preview.balanced ? 'งบทดลองไม่สมดุล'
          : preview.unmatched.length ? 'ยังจับคู่บัญชีไม่ครบ'
          : stops.length ? stops[0].title
          : !curSet && sets.length ? 'ยังไม่ได้เลือกชุดตัวเลข'
          : 'ยังไม่ได้ติ๊กยืนยันข้อที่ต้องตรวจ'),
  });

  return step1 + step2 + verify + checkCard + step3 + health + history + blank;
}

/* ===================================================================
   ตรวจตัวเลขที่นำเข้า (ตรรกะอยู่ใน verify.js)
   =================================================================== */
const HEALTH_ST = { ok:['paid','ผ่าน'], warn:['wait','ควรตรวจ'], bad:['late','ต้องแก้'] };
function importHealthCard() {
  const h = importHealth(pEnd());
  return card({
    title:'ตรวจสุขภาพข้อมูลที่นำเข้า',
    sub:'ณ วันที่ ' + thDate(h.asOf) + ' · นำเข้าที่ใช้งานอยู่ ' + h.imports.length + ' ครั้ง · '
      + (h.bad ? 'ต้องแก้ ' + h.bad + ' ข้อ' : 'ไม่มีข้อที่ต้องแก้') + (h.warn ? ' · ควรตรวจ ' + h.warn + ' ข้อ' : ''),
    body: tbl({
      cols:[{t:'ผล'},{t:'เรื่อง'},{t:'รายละเอียด'},{t:'วิธีแก้'}],
      rows: h.items.map((x) => [{st: HEALTH_ST[x.level]}, x.title, x.detail || {dim:'—'}, x.fix || {dim:'—'}]),
    }),
    foot:'ตรวจจากข้อมูลที่อยู่ในระบบตอนนี้ ไม่ต้องมีไฟล์ · อยากรู้ว่าทุกตัวเลขตรงกับไฟล์ต้นทางหรือไม่ '
      + 'ให้ลากไฟล์งบทดลองเดิมเข้ามาอีกครั้ง ระบบจะเทียบให้ทีละบัญชีโดยไม่ลงบัญชีซ้ำ',
  });
}
function importVerifyCard(IMP, mode) {
  const live = DB.entries.filter((e) => e.src === 'import' && e.status === 'posted');
  if (!live.length || !IMP.tb) return '';
  const key = mode === 'movement' ? (IMP.period || STATE.period) : (IMP.cutoff || pStart());
  const auto = importFor(mode, key);
  const no = IMP.verifyNo && live.some((e) => e.no === IMP.verifyNo) ? IMP.verifyNo : (auto ? auto.no : live[live.length - 1].no);
  const v = verifyAgainstFile(IMP.tb.rows, IMP.overrides || {}, no, IMP.tb.skipped);
  const only = IMP.verifyBadOnly && v.bad.length;
  const ST = { ok:['paid','ตรง'], diff:['late','ไม่ตรง'], missing:['late','ไม่ได้นำเข้า'], extra:['late','ไม่มีในไฟล์'],
    no_account:['late','ไม่มีบัญชีนี้ในระบบ'] };
  const rows = only ? v.bad : v.rows;
  return card({
    title:'ตรวจเทียบไฟล์นี้กับที่นำเข้าไปแล้ว',
    sub:'เทียบกับ ' + v.entry.no + ' · ' + v.label + ' · ไม่ลงบัญชีอะไรเพิ่ม',
    actions: '<select id="impVerify" class="search" aria-label="เลือกการนำเข้าที่จะเทียบ">'
      + live.map((e) => '<option value="' + esc(e.no) + '"' + (e.no === v.entry.no ? ' selected' : '') + '>'
        + esc(e.no + ' · ' + importLabel(e)) + '</option>').join('') + '</select>'
      + (v.bad.length ? chip('impverify:bad', 'เฉพาะที่ไม่ตรง ' + v.bad.length, !!only) : ''),
    body: '<div class="pk-chk ' + (v.ok ? 'ok' : 'bad') + '" style="margin:12px 16px">'
      + (v.ok ? '<b>ตรงกันทุกบัญชี ✓</b> ' + v.rows.length + ' บัญชี ทุกสตางค์ — ตัวเลขในระบบเท่ากับไฟล์ต้นทาง'
        : '<b>ไม่ตรง ' + v.bad.length + ' บัญชี</b>' + (v.unmatched.length ? ' · บรรทัดในไฟล์ที่ไม่มีบัญชีรองรับ ' + v.unmatched.length + ' บรรทัด' : '')
          + (v.fileBalanced ? '' : ' · ไฟล์ไม่สมดุล') + ' — ดูคอลัมน์ผลต่าง')
      + '</div>'
      + '<div class="reco" style="margin:0 16px 12px">'
      + '<div><span>บรรทัดในไฟล์ที่อ่านได้</span><b>' + IMP.tb.rows.length + ' บรรทัด</b></div>'
      + '<div><span>บรรทัดที่ข้าม (ผลรวม/อ่านไม่ออก)</span><b>' + v.skipped.length + ' บรรทัด</b></div>'
      + '<div><span>เดบิตรวมในไฟล์</span><b>' + fmt(v.fileDr) + '</b></div>'
      + '<div><span>เครดิตรวมในไฟล์</span><b>' + fmt(v.fileCr) + '</b></div>'
      + '<div class="gt"><span>ยอดสุทธิทุกบัญชี ไฟล์ / ระบบ</span><b>' + fmt(v.fileAbs / 2) + ' / ' + fmt(v.entryAbs / 2) + '</b></div></div>'
      + tbl({
        cols:[{t:'รหัส'},{t:'ชื่อบัญชี'},{t:'มาจากบรรทัดในไฟล์'},{t:'ในไฟล์',a:'r'},{t:'ที่นำเข้า',a:'r'},{t:'ผลต่าง',a:'r'},{t:'ผล'},{t:'หมายเหตุ'}],
        rows: rows.map((r) => [{mono:r.code}, r.name, {dim: r.from.join(' · ') || '—'}, {n:r.file}, {n:r.entry}, {n:r.diff},
          {st: ST[r.status]}, r.other ? {dim:'มีรายการอื่นในบัญชีนี้ช่วงเดียวกัน ' + fmt(r.other) + ' ยอดในบัญชีตอนนี้ ' + fmt(r.gl)} : {dim:''}]),
        empty:'ไม่มีบัญชีที่มียอด',
      })
      + (v.skipped.length ? '<div class="note">บรรทัดที่ข้าม: ' + esc(v.skipped.map((s) => 'แถว ' + s.line + ' ' + (s.code || '') + ' ' + (s.name || '') + ' (' + s.why + ')').join(' · ')) + '</div>' : ''),
    foot:'ยอดเป็นเดบิตบวก เครดิตติดลบ · "ไม่ได้นำเข้า" = มีในไฟล์แต่ไม่มีในใบสำคัญ · "ไม่มีในไฟล์" = มีในใบสำคัญแต่ไฟล์ไม่มี · '
      + 'ถ้าไม่ตรง ให้ยกเลิกการนำเข้านั้นแล้วนำเข้าใหม่จากไฟล์นี้',
  });
}

function scImportResult() {
  const r = STATE.impResult;
  if (!r) { STATE.screen = 'import'; return scImport(); }
  return card({
    title:'นำเข้าข้อมูลเรียบร้อย',
    sub:'จากระบบ ' + r.source + ' ตัดยอด ณ ' + thDate(r.cutoff),
    actions: btn('go:tb', 'ดูงบทดลอง', 'primary') + btn('go:import', 'นำเข้าไฟล์อื่นต่อ'),
    body: kpi([
      { label:'คู่ค้าที่เพิ่มใหม่', value: r.partners + ' / ' + r.partnersSeen + ' ราย' },
      { label:'สินค้าที่เพิ่มใหม่', value: r.items + ' / ' + r.itemsSeen + ' รายการ' },
      { label:'พนักงานที่เพิ่มใหม่', value: (r.employees || 0) + ' / ' + (r.employeesSeen || 0) + ' คน' },
      { label:'ลูกหนี้ค้างยกมา', value: r.invoices + ' ใบ' },
      { label:'เจ้าหนี้ค้างยกมา', value: r.bills + ' รายการ' },
    ])
    + (r.opening ? '<div class="reco"><div><span>ใบสำคัญยอดยกมา</span><b>' + esc(r.opening.entry.no) + '</b></div>'
        + '<div><span>จำนวนบัญชี</span><b>' + r.opening.accounts + '</b></div>'
        + (r.opening.created ? '<div><span>บัญชีที่สร้างใหม่ตามผังเดิม</span><b>'
            + r.opening.created + '</b></div>' : '')
        + '<div class="gt"><span>ยอดรวมด้านเดบิต</span><b>' + fmt(r.opening.total) + '</b></div></div>' : '')
    + (r.opening && r.opening.pnlClosed
        ? '<div class="note">งบทดลองนี้เป็นยอดปีก่อนที่ยังมีบัญชีรายได้และค่าใช้จ่าย ระบบปิดกำไร (ขาดทุน) '
          + '<b>' + fmt(r.opening.pnlClosed.profit) + ' บาท</b> จาก ' + r.opening.pnlClosed.accounts + ' บัญชี '
          + 'เข้ากำไรสะสม (' + esc(r.opening.pnlClosed.into) + ') ให้แล้ว งบกำไรขาดทุนปีนี้จึงเริ่มจากศูนย์</div>'
        : '')
    + (r.opening && r.opening.defaults && r.opening.defaults.length
        ? '<div class="note">เอกสารที่ออกหลังจากนี้จะลงบัญชีเดิมของบริษัทต่อจากยอดยกมา: '
          + esc(r.opening.defaults.map((d) => subTypeLabel(d.sub) + ' → ' + d.code + ' ' + acc(d.code).name).join(' · ')) + '</div>'
        : '')
    + (r.opening && r.opening.acknowledged && r.opening.acknowledged.length
        ? '<div class="note warn">นำเข้าโดยยืนยันข้อที่ต้องตรวจ ' + r.opening.acknowledged.length + ' ข้อ (บันทึกในประวัติการแก้ไขแล้ว): '
          + esc(r.opening.acknowledged.join(' · ')) + '</div>'
        : '')
    + '<div class="sub-h">ตรวจยอดคุมหลังนำเข้า</div>'
    + '<ul class="checks">' + r.checks.map((c) =>
        '<li><span class="dot ' + (c.ok ? 'good' : 'bad') + '"></span>' + esc(c.label)
        + (c.why ? '<span class="why-note">' + esc(c.why) + '</span>' : '')
        + '<span class="grow"></span><span class="' + (c.ok ? 'dim' : 'neg') + '">'
        + (c.ok ? 'ตรงกัน' : 'ต่าง ' + fmt(c.control - c.sub)) + '</span></li>').join('') + '</ul>'
    + ((r.coverage && r.coverage.length)
        ? '<div class="sub-h">ความครบถ้วนของแต่ละชุดข้อมูลที่ดึงมา</div>'
          + tbl({
              cols:[{t:'ชุดข้อมูล'},{t:'อ่านได้',a:'r'},{t:'ยกมาเป็นยอดค้าง',a:'r'},
                {t:'ปิดแล้วไม่ยกมา',a:'r'},{t:'ซ้ำ',a:'r'},{t:'แปลงไม่ได้',a:'r'},{t:'หมายเหตุ'}],
              rows: r.coverage.map((c) => [c.source, {c:String(c.rows)}, {c:String(c.open)},
                {c:String(c.closed)}, {c:String(c.duplicate)},
                c.error ? {st:['late', String(c.error)]} : {c:'0'},
                {dim: c.note || ''}]),
            })
          + '<div class="note">แถวที่ "ปิดแล้วไม่ยกมา" คือเอกสารที่ชำระครบก่อนวันตัดยอด '
          + 'ยอดของมันรวมอยู่ในงบทดลองแล้ว จึงไม่ต้องยกมาเป็นรายใบซ้ำอีก</div>'
        : '')
    + (r.warnings.length
        ? '<div class="sub-h">ข้อสังเกตจากตัวดึงข้อมูล (' + r.warnings.length + ')</div>'
          + tbl({ cols:[{t:'เอกสาร'},{t:'เรื่อง'}],
                  rows: r.warnings.slice(0, 50).map((w) => [{mono:w.doc || '—'}, w.message || String(w)]) })
        : ''),
    foot: r.allPassed
      ? 'ยอดคุมผ่านครบทุกข้อ ข้อมูลที่ย้ายมาสอดคล้องกันทั้งบัญชีคุมและบัญชีย่อย'
      : (r.checks.some((c) => !c.ok && c.why)
          ? 'ข้อที่ยังไม่ตรงพร้อมคำอธิบายข้างบน เป็นเรื่องที่คาดไว้เมื่อยกมาแต่ยอดรวม '
            + 'ระบบจะไม่ยอมให้ปิดงวดจนกว่าจะนำเอกสารค้างเข้ามาครบ'
          : 'มียอดคุมที่ยังไม่ตรง — แปลว่าย้ายมาไม่ครบ ตรวจรายการข้างต้นก่อนใช้งานจริง'),
  });
}
