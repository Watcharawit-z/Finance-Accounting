// Financii — วิดเจ็ตตัวเลขสำคัญบนหน้าจอโฮม iPhone (แอป Scriptable)
// สร้างจากหน้า ตั้งค่า > ข้อมูลกิจการ > วิดเจ็ต iPhone ในเว็บ Financii — กุญแจด้านล่างอ่านตัวเลขสรุปได้อย่างเดียว
// ถ้ากุญแจหลุด ให้กด "ปิดวิดเจ็ต" หรือ "สร้างสคริปต์ใหม่" ในหน้าเดิม กุญแจนี้จะใช้ไม่ได้ทันที
const SITE = "__SITE__";
const BOOK = "__BOOK__";
const KEY = "__KEY__";

const C = {
  top: new Color("#0b1c5c"), bottom: new Color("#050e36"),
  cell: new Color("#16287a", 0.55), text: new Color("#f5f7ff"), dim: new Color("#a9b7e8"),
  cyan: new Color("#3fd0ff"), blue: new Color("#3d7bff"), pos: new Color("#5fe0a5"), neg: new Color("#ff9090"), warn: new Color("#ffcf6e"),
};
/* ความกว้างช่องตัวเลข 3 ช่องต่อแถว ตามขนาดจอ (วิดเจ็ตกลาง/ใหญ่กว้างประมาณจอ − 66pt หักขอบ 28 และช่องว่าง 12) */
const SCREEN_W = (() => { try { const s = Device.screenSize(); return Math.min(s.width, s.height); } catch (e) { return 390; } })();
const CELL_W = Math.max(80, Math.floor((SCREEN_W - 66 - 28 - 12) / 3));
const CHART_W = CELL_W * 3 + 12;
const font = (weight, size) => (Font[weight + "RoundedSystemFont"] ? Font[weight + "RoundedSystemFont"](size) : Font.boldSystemFont(size));

/** จำนวนเงินแบบอ่านเร็ว: ล้านขึ้นไปย่อเป็น "2.82 ล้าน" ต่ำกว่านั้นเต็มจำนวนมีจุลภาค */
function money(n) {
  const v = Number(n) || 0;
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (a >= 1e6) return sign + (a / 1e6).toFixed(a >= 1e8 ? 0 : 2) + " ล้าน";
  return sign + Math.round(a).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
const hhmm = (d) => ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
const thDay = (iso) => { const p = String(iso).split("-"); return Number(p[2]) + "/" + Number(p[1]); };

/* ---------- ดึงข้อมูล (เก็บสำเนาล่าสุดไว้ในเครื่อง ใช้ตอนเน็ตหลุด) ---------- */
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "financii-widget-" + BOOK + ".json");
const logoPath = fm.joinPath(fm.documentsDirectory(), "financii-mark.png");

async function load() {
  try {
    const r = new Request(SITE + "/api/widget?book=" + encodeURIComponent(BOOK));
    r.headers = { Authorization: "Bearer " + KEY };
    r.timeoutInterval = 15;
    const body = await r.loadJSON();
    const code = r.response ? r.response.statusCode : 200;
    if (code === 401) return { error: "กุญแจวิดเจ็ตใช้ไม่ได้แล้ว", hint: "สร้างสคริปต์ใหม่ที่หน้าตั้งค่าในเว็บ" };
    if (code !== 200 || !body || !body.month) throw new Error("HTTP " + code);
    fm.writeString(cachePath, JSON.stringify(body));
    return { data: body, fresh: true };
  } catch (e) {
    if (fm.fileExists(cachePath)) return { data: JSON.parse(fm.readString(cachePath)), fresh: false };
    return { error: "เชื่อมต่อเว็บไม่ได้", hint: "ตรวจเน็ต แล้วรอวิดเจ็ตรีเฟรชเอง" };
  }
}
async function logo() {
  try {
    const img = await new Request(SITE + "/icons/mark-128.png").loadImage();
    fm.writeImage(logoPath, img);
    return img;
  } catch (e) {
    return fm.fileExists(logoPath) ? fm.readImage(logoPath) : null;
  }
}

/* ---------- ชิ้นส่วน ---------- */
function bg(w) {
  const g = new LinearGradient();
  g.colors = [C.top, C.bottom];
  g.locations = [0, 1];
  w.backgroundGradient = g;
}
function header(w, d, mark, compact) {
  const h = w.addStack();
  h.layoutHorizontally();
  h.centerAlignContent();
  if (mark) {
    const im = h.addImage(mark);
    im.imageSize = new Size(compact ? 16 : 18, compact ? 16 : 18);
    im.cornerRadius = 4;
    h.addSpacer(6);
  }
  const t = h.addText(compact ? "Financii" : (d.company || "Financii"));
  t.font = font("semibold", compact ? 12 : 13);
  t.textColor = C.text;
  t.lineLimit = 1;
  h.addSpacer();
  const s = h.addText((d.demo ? "ตัวอย่าง · " : "") + (d.stale ? "ออฟไลน์ " : "") + hhmm(new Date(d.generatedAt || Date.now())));
  s.font = font("medium", 10);
  s.textColor = d.stale ? C.warn : C.dim;
}
/** ช่องตัวเลขหนึ่งช่อง: ป้ายเล็ก + ตัวเลข (+ บรรทัดรอง) */
function cell(stack, label, value, color, sub, subColor, big) {
  const c = stack.addStack();
  c.layoutVertically();
  c.backgroundColor = C.cell;
  c.cornerRadius = 10;
  c.setPadding(5, 8, 5, 8);
  const l = c.addText(label);
  l.font = font("medium", 10);
  l.textColor = C.dim;
  l.lineLimit = 1;
  const v = c.addText(value);
  v.font = font("bold", big ? 20 : 15);
  v.textColor = color || C.text;
  v.lineLimit = 1;
  v.minimumScaleFactor = 0.6;
  if (sub) {
    const s = c.addText(sub);
    s.font = font("medium", 9);
    s.textColor = subColor || C.dim;
    s.lineLimit = 1;
    s.minimumScaleFactor = 0.7;
  }
  return c;
}
function row(w, cells) {
  const r = w.addStack();
  r.layoutHorizontally();
  r.spacing = 6;
  cells.forEach((x) => { const c = cell(r, x[0], x[1], x[2], x[3], x[4], x[5]); c.size = new Size(CELL_W, 0); });
  return r;
}
const tone = (n) => (n < 0 ? C.neg : n > 0 ? C.pos : C.text);
function section(w, title) {
  const t = w.addText(title);
  t.font = font("semibold", 11);
  t.textColor = C.cyan;
  w.addSpacer(2);
}
/** กราฟแท่งยอดขาย 7 วันล่าสุด */
function chart(days, width, height) {
  const dc = new DrawContext();
  dc.size = new Size(width, height);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const max = Math.max(1, ...days.map((x) => x.sales));
  const n = days.length || 1;
  const gap = 8;
  const bw = (width - gap * (n - 1)) / n;
  const labelH = 14;
  days.forEach((x, i) => {
    const h = Math.max(2, (height - labelH - 4) * (x.sales / max));
    const path = new Path();
    path.addRoundedRect(new Rect(i * (bw + gap), height - labelH - h, bw, h), 4, 4);
    dc.addPath(path);
    dc.setFillColor(i === n - 1 ? C.cyan : C.blue);
    dc.fillPath();
    dc.setFont(font("medium", 9));
    dc.setTextColor(C.dim);
    dc.setTextAlignedCenter();
    dc.drawTextInRect(thDay(x.date), new Rect(i * (bw + gap) - 4, height - labelH + 2, bw + 8, labelH));
  });
  return dc.getImage();
}
function errorWidget(w, res, mark) {
  header(w, { generatedAt: new Date().toISOString() }, mark, true);
  w.addSpacer();
  const t = w.addText(res.error);
  t.font = font("bold", 15);
  t.textColor = C.warn;
  const h = w.addText(res.hint);
  h.font = font("medium", 11);
  h.textColor = C.dim;
  w.addSpacer();
}

/* ---------- ขนาดต่าง ๆ ---------- */
function small(w, d, mark) {
  header(w, d, mark, true);
  w.addSpacer(8);
  const l = w.addText("ยอดขายวันนี้");
  l.font = font("medium", 11);
  l.textColor = C.dim;
  const v = w.addText(money(d.today.sales));
  v.font = font("bold", 24);
  v.textColor = C.text;
  v.minimumScaleFactor = 0.5;
  v.lineLimit = 1;
  w.addSpacer(6);
  [["เดือนนี้", money(d.month.sales), C.text], ["กำไรหลังแอด", money(d.month.net), tone(d.month.net)], ["เงินสด", money(d.cash), C.text]]
    .forEach((x) => {
      const r = w.addStack();
      r.layoutHorizontally();
      const a = r.addText(x[0]); a.font = font("medium", 11); a.textColor = C.dim;
      r.addSpacer();
      const b = r.addText(x[1]); b.font = font("semibold", 11); b.textColor = x[2]; b.lineLimit = 1; b.minimumScaleFactor = 0.6;
    });
  w.addSpacer();
}
function medium(w, d, mark) {
  header(w, d, mark, false);
  w.addSpacer(6);
  row(w, [
    ["ยอดขายวันนี้", money(d.today.sales), C.text, "ค่าแอด " + money(d.today.ad)],
    ["ยอดขายเดือนนี้", money(d.month.sales), C.text, "ค่าแอด " + money(d.month.ad)],
    ["กำไรหลังค่าแอด", money(d.month.net), tone(d.month.net), "ทั้งเดือน"],
  ]);
  w.addSpacer(6);
  row(w, [
    ["เงินสด/เงินฝาก", money(d.cash), C.text],
    ["เกินกำหนด " + d.ar.overdueCount + " ใบ", money(d.ar.overdue), d.ar.overdueCount ? C.warn : C.text],
    ["จ่ายใน 7 วัน " + d.ap.due7Count + " ราย", money(d.ap.due7), C.text],
  ]);
  w.addSpacer();
}
function large(w, d, mark) {
  header(w, d, mark, false);
  w.addSpacer(5);
  section(w, "วันนี้");
  row(w, [["ยอดขาย", money(d.today.sales), C.text], ["ค่าแอด", money(d.today.ad), C.text], ["กำไรหลังค่าแอด", money(d.today.net), tone(d.today.net)]]);
  w.addSpacer(5);
  section(w, "เดือนนี้");
  row(w, [
    ["ยอดขาย", money(d.month.sales), C.text, d.month.roas !== null && d.month.roas !== undefined ? "ROAS " + d.month.roas.toFixed(2) + " เท่า" : "ยังไม่มีค่าแอด"],
    ["กำไรหลังค่าแอด", money(d.month.net), tone(d.month.net), "ค่าแอด " + money(d.month.ad)],
    ["กำไรสุทธิ (บัญชี)", money(d.month.profit), tone(d.month.profit), "หักทุกค่าใช้จ่าย"],
  ]);
  w.addSpacer(5);
  section(w, "เงินเข้าออก");
  row(w, [
    ["เงินสด/เงินฝาก", money(d.cash), C.text],
    ["ลูกหนี้คงค้าง", money(d.ar.total), C.text, "เกินกำหนด " + d.ar.overdueCount + " ใบ", d.ar.overdueCount ? C.warn : C.dim],
    ["เจ้าหนี้คงค้าง", money(d.ap.total), C.text, "ครบใน 7 วัน " + money(d.ap.due7), d.ap.due7Count ? C.warn : C.dim],
  ]);
  w.addSpacer(5);
  section(w, "ยอดขาย 7 วันล่าสุด");
  const img = w.addImage(chart(d.last7 || [], CHART_W, 50));
  img.imageSize = new Size(CHART_W, 50);
  w.addSpacer();
}
function accessory(w, d) {
  const a = w.addText("Financii · " + hhmm(new Date(d.generatedAt || Date.now())));
  a.font = font("semibold", 11);
  const b = w.addText("ขายวันนี้ " + money(d.today.sales));
  b.font = font("bold", 13);
  b.minimumScaleFactor = 0.6;
  const c = w.addText("เดือนนี้ " + money(d.month.sales) + " · กำไร " + money(d.month.net));
  c.font = font("medium", 11);
  c.minimumScaleFactor = 0.6;
}

/* ---------- เริ่ม ---------- */
async function build(family) {
  const w = new ListWidget();
  w.url = SITE;                                    // แตะวิดเจ็ต = เปิดเว็บ Financii
  w.refreshAfterDate = new Date(Date.now() + 20 * 60 * 1000);
  const res = await load();
  if (String(family).indexOf("accessory") === 0) {
    if (res.data) accessory(w, res.data);
    else w.addText(res.error);
    return w;
  }
  bg(w);
  w.setPadding(12, 14, 10, 14);
  const mark = await logo();
  if (!res.data) { errorWidget(w, res, mark); return w; }
  const d = Object.assign({ stale: !res.fresh }, res.data);
  if (family === "small") small(w, d, mark);
  else if (family === "large" || family === "extraLarge") large(w, d, mark);
  else medium(w, d, mark);
  return w;
}

const family = config.widgetFamily || "medium";
const widget = await build(family);
if (config.runsInWidget) Script.setWidget(widget);
else if (family === "small") await widget.presentSmall();
else if (family === "large") await widget.presentLarge();
else await widget.presentMedium();
Script.complete();
