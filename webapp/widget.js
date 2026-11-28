/* ตัวเลขสรุปสำหรับวิดเจ็ตบนหน้าจอโฮม iPhone (แอป Scriptable) — คำนวณบนเซิร์ฟเวอร์
   ใช้เครื่องบัญชีชุดเดียวกับหน้าเว็บ (ไฟล์ใน src ที่ไม่ใช่หน้าจอ ลำดับเดียวกับ build.js) ตัวเลขจึงตรงกับหน้าเว็บทุกบาท
   วิดเจ็ตอ่านอย่างเดียว ใช้กุญแจวิดเจ็ตที่เจ้าของสร้างจากหน้าตั้งค่า ไม่ใช้รหัสผ่าน */
const fs = require('fs');
const path = require('path');
const { ORDER } = require('./build.js');

const files = ORDER.filter((f) => !/^ui-|^sync\.js$/.test(f));
/* TODAY ประกาศในไฟล์หน้าจอ (ui-core.js) — เครื่องบัญชีบางฟังก์ชันอ้างถึง จึงประกาศให้ที่นี่แทน */
const src = 'let TODAY = "";\n' + files.map((f) => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8')).join('\n');
const E = new Function(src + `
return { setToday: (d) => { TODAY = d; }, DB, loadState, incomeStatement, balBySub, CASH_SUB, aging, adsCompare,
  invOutstanding, billOutstanding, addDays };`)();

/** วันที่วันนี้ตามเวลาไทย */
const bangkokToday = (now) => new Date((now || Date.now()) + 7 * 3600 * 1000).toISOString().slice(0, 10);
/** บริษัทข้อมูลตัวอย่างเดินถึงวันที่นี้ (เหมือนหน้าเว็บ) */
const DEMO_TODAY = '2026-07-31';
/** วันแรกที่ต้องดึงค่าแอดมาคำนวณ — ต้นเดือน หรือ 6 วันก่อน แล้วแต่อันไหนเก่ากว่า */
function adsFrom(data, now) {
  const today = data && data.isDemo === true ? DEMO_TODAY : bangkokToday(now);
  const monthStart = today.slice(0, 8) + '01';
  const week = E.addDays(today, -6);
  return { today, from: week < monthStart ? week : monthStart };
}

/** เงินในเครื่องบัญชีเป็นจำนวนเต็มสเกล 10000 — ส่งออกเป็นบาท ทศนิยม 2 ตำแหน่ง */
const baht = (v) => Math.round((v || 0) / 100) / 100;

/**
 * สรุปตัวเลขของสมุดเล่มหนึ่ง
 * data = สมุดบัญชีที่เก็บบนเซิร์ฟเวอร์ · ads = ค่าแอด [{date, shop, amount}] ช่วง adsFrom().from ถึงวันนี้
 */
function summarize(data, ads, now) {
  E.loadState(data);
  const DB = E.DB;
  const { today } = adsFrom(DB, now);
  E.setToday(today);
  const monthStart = today.slice(0, 8) + '01';

  const month = E.adsCompare(monthStart, today, ads || []);
  const week = E.adsCompare(E.addDays(today, -6), today, ads || []);
  const tRow = month.rows[month.rows.length - 1] || { sales: 0, ad: 0, gross: 0, net: 0 };
  const pl = E.incomeStatement(monthStart, today);

  const ar = E.aging('ar', today);
  const ap = E.aging('ap', today);
  const overdue = ar.totals.b30 + ar.totals.b60 + ar.totals.b90 + ar.totals.over;
  const live = (d) => d.status !== 'void' && d.status !== 'draft';
  const overdueInv = DB.docs.invoice.filter((d) => live(d) && E.invOutstanding(d) > 0 && d.due < today);
  const in7 = E.addDays(today, 7);
  const dueBills = DB.docs.bill.filter((b) => live(b) && E.billOutstanding(b) > 0 && b.due <= in7);

  return {
    company: (DB.company && DB.company.name) || '',
    demo: DB.isDemo === true,
    asOf: today,
    today: { sales: baht(tRow.sales), ad: baht(tRow.ad), gross: baht(tRow.gross), net: baht(tRow.net) },
    month: {
      sales: baht(month.totals.sales), gross: baht(month.totals.gross), ad: baht(month.totals.ad),
      net: baht(month.totals.net), roas: month.totals.roas === null ? null : Math.round(month.totals.roas * 100) / 100,
      profit: baht(pl.net),                    // กำไรสุทธิตามบัญชี (หักค่าใช้จ่ายทุกหมวด) ต้นเดือนถึงวันนี้
    },
    cash: baht(E.balBySub(E.CASH_SUB, today)),
    ar: { total: baht(ar.totals.total), overdue: baht(overdue), overdueCount: overdueInv.length },
    ap: { total: baht(ap.totals.total), due7: baht(dueBills.reduce((s, b) => s + E.billOutstanding(b), 0)), due7Count: dueBills.length },
    last7: week.rows.map((r) => ({ date: r.date, sales: baht(r.sales), ad: baht(r.ad) })),
    generatedAt: new Date(now || Date.now()).toISOString(),
  };
}

module.exports = { summarize, adsFrom, bangkokToday };
