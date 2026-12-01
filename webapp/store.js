/* =====================================================================
   ที่เก็บข้อมูลฝั่งเซิร์ฟเวอร์ — เก็บสมุดบัญชีทั้งเล่มเป็น JSON หนึ่งแถว
   เหมาะกับขนาดกิจการเดียว (ข้อมูล 7 เดือนราว 0.5 MB) และทำให้ทุกเครื่อง
   ที่เปิดเว็บเห็นข้อมูลชุดเดียวกัน ต่างจากการเก็บในเบราว์เซอร์
   ===================================================================== */
const { Client } = require('pg');

const DEFAULT_BOOK = process.env.BOOK_KEY || 'default';
/* รหัสสมุดต้องปลอดภัยพอที่จะใช้เป็นคีย์ ไม่ให้ใส่อะไรก็ได้เข้ามา */
const validBook = (b) => /^[A-Za-z0-9_-]{1,64}$/.test(String(b || ''));
const MAX_BYTES = Number(process.env.MAX_STATE_BYTES || 8 * 1024 * 1024);

let pool = null;

function connectionString() {
  return process.env.DATABASE_URL || process.env.APP_DATABASE_URL || '';
}
const enabled = () => Boolean(connectionString());

async function withClient(fn) {
  const url = connectionString();
  const ssl = /sslmode=require/.test(url) || process.env.DATABASE_SSL === 'require'
    ? { rejectUnauthorized: false } : undefined;
  const c = new Client({ connectionString: url, ssl, application_name: 'financii-webapp' });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

async function init() {
  if (!enabled()) return false;
  await withClient(async function (c) {
    /* ★ เปลี่ยนชื่อระบบเป็น Financii — ย้ายตารางเดิมมาใช้ชื่อใหม่ก่อนสร้างใหม่
       ทำแบบนี้เพื่อไม่ให้ข้อมูลที่บันทึกไว้แล้วกลายเป็นตารางกำพร้า */
    await c.query(`
      DO $rb$
      BEGIN
        IF to_regclass('public.duly_state') IS NOT NULL
           AND to_regclass('public.financii_state') IS NULL THEN
          ALTER TABLE duly_state RENAME TO financii_state;
        END IF;
        IF to_regclass('public.duly_state_history') IS NOT NULL
           AND to_regclass('public.financii_state_history') IS NULL THEN
          ALTER TABLE duly_state_history RENAME TO financii_state_history;
        END IF;
      END $rb$`);
    await c.query(`
      CREATE TABLE IF NOT EXISTS financii_state (
        book        text PRIMARY KEY,
        version     bigint NOT NULL DEFAULT 0,
        data        jsonb  NOT NULL,
        updated_at  timestamptz NOT NULL DEFAULT now()
      )`);
    /* ชื่อกิจการแยกออกมาเป็นคอลัมน์ เพื่อให้แสดงรายชื่อบริษัทได้
       โดยไม่ต้องดึงข้อมูลทั้งเล่มของทุกบริษัทมาอ่าน */
    await c.query('ALTER TABLE financii_state ADD COLUMN IF NOT EXISTS company_name text');
    await c.query('ALTER TABLE financii_state ADD COLUMN IF NOT EXISTS company_tax_id text');
    await c.query('ALTER TABLE financii_state ADD COLUMN IF NOT EXISTS entry_count integer NOT NULL DEFAULT 0');
    /* เก็บฉบับก่อนหน้าไว้ให้ย้อนดูได้ ข้อมูลบัญชีหายไม่ได้ */
    /* ถังขยะ — บริษัทที่ลบไม่หายไปทันที กู้คืนได้จนกว่าจะสั่งลบถาวร
       พ.ร.บ.การบัญชีให้เก็บบัญชีไว้ 5 ปี ลบผิดเล่มแล้วหายเลยไม่ได้ */
    await c.query(`
      CREATE TABLE IF NOT EXISTS financii_trash (
        id             bigserial PRIMARY KEY,
        book           text NOT NULL,
        version        bigint NOT NULL DEFAULT 0,
        data           jsonb NOT NULL,
        company_name   text,
        company_tax_id text,
        entry_count    integer NOT NULL DEFAULT 0,
        reason         text,
        deleted_at     timestamptz NOT NULL DEFAULT now()
      )`);
    await c.query(`
      CREATE TABLE IF NOT EXISTS financii_state_history (
        book        text NOT NULL,
        version     bigint NOT NULL,
        data        jsonb NOT NULL,
        saved_at    timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (book, version)
      )`);
    /* รหัสผ่านที่ตั้งจากในแอป (รหัสทีมบัญชี) — เก็บเฉพาะค่าแฮช scrypt + salt ไม่เก็บรหัสจริง */
    await c.query(`
      CREATE TABLE IF NOT EXISTS financii_auth (
        key         text PRIMARY KEY,
        hash        text NOT NULL,
        salt        text NOT NULL,
        updated_at  timestamptz NOT NULL DEFAULT now()
      )`);
    /* ค่าแอดรายวัน (ข้อมูลของเจ้าของ) — แยกจากสมุดบัญชี ผู้ที่เข้าด้วยรหัสร่วมจึงไม่ได้รับข้อมูลนี้เลย
       หนึ่งแถว = ร้าน/บัญชีโฆษณาหนึ่งร้าน หนึ่งวัน (วันตามเวลาไทย) ส่งซ้ำวันเดิม = แทนที่ */
    await c.query(`
      CREATE TABLE IF NOT EXISTS financii_ad_spend (
        book        text NOT NULL,
        shop        text NOT NULL,
        day         date NOT NULL,
        amount      numeric(16,2) NOT NULL,
        source      text NOT NULL DEFAULT 'manual',
        updated_at  timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (book, shop, day)
      )`);
    /* ยอดขายรายวันที่ SellerHub ส่งมา (ข้อมูลของเจ้าของ เหมือนค่าแอด) — ตัวเลขของร้านตามที่ TikTok รายงาน ไม่ใช่รายการบัญชี
       จึงไม่อยู่ในสมุดบัญชี และไม่ส่งให้รหัสร่วม · หนึ่งแถว = ร้านหนึ่งร้าน หนึ่งวัน (เวลาไทย) ส่งซ้ำ = แทนที่
       gmv       ยอดขายตาม TikTok (รวมออร์เดอร์ที่ยกเลิกหลังจ่ายเงิน)
       orders    จำนวนออร์เดอร์ในยอดขายนั้น
       received  เงินที่ร้านได้รับหลังหักค่าธรรมเนียมแพลตฟอร์ม (ออร์เดอร์ที่ยังไม่ปิดยอดเป็นยอดประมาณ)
       cogs      ต้นทุนสินค้าตามที่ตั้งไว้ใน SellerHub
       pending   ออร์เดอร์ที่ TikTok ยังไม่ส่งค่าธรรมเนียมมา — อยู่ในยอดขาย แต่ยังไม่อยู่ในเงินที่ได้รับ */
    await c.query(`
      CREATE TABLE IF NOT EXISTS financii_shop_sales (
        book        text NOT NULL,
        shop        text NOT NULL,
        day         date NOT NULL,
        gmv         numeric(16,2) NOT NULL,
        orders      integer NOT NULL DEFAULT 0,
        received    numeric(16,2) NOT NULL DEFAULT 0,
        cogs        numeric(16,2) NOT NULL DEFAULT 0,
        pending     integer NOT NULL DEFAULT 0,
        source      text NOT NULL DEFAULT 'sellerhub',
        updated_at  timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (book, shop, day)
      )`);
    /* รายละเอียดของวันเดียวกัน (เพิ่มทีหลัง): ค่าธรรมเนียมแยกหมวด [{ key, name, amount }] ยอดที่ถูกหัก ·
       ส่วนลดผู้ขาย · ยกเลิกหลังจ่ายเงิน (จำนวน ยอด) · คืนสินค้า/คืนเงินที่เปิดในวันนั้น (จำนวน ยอด) */
    for (const col of ["fees jsonb NOT NULL DEFAULT '[]'::jsonb", 'fee_total numeric(16,2) NOT NULL DEFAULT 0',
      'seller_discount numeric(16,2) NOT NULL DEFAULT 0', 'cancelled_orders integer NOT NULL DEFAULT 0',
      'cancelled_gmv numeric(16,2) NOT NULL DEFAULT 0', 'returns integer NOT NULL DEFAULT 0',
      'refund numeric(16,2) NOT NULL DEFAULT 0',
      /* shop = ร้านค้า (ยอดขายของร้าน) · affiliate = ช่องนายหน้า (gmv = ยอดขายที่ช่องขายได้ received = ค่าคอม) */
      "kind text NOT NULL DEFAULT 'shop'"]) {
      await c.query('ALTER TABLE financii_shop_sales ADD COLUMN IF NOT EXISTS ' + col);
    }
    /* ค่าแอดรายช่องรายวันจาก AffiliateHub (ข้อมูลของเจ้าของ) — หนึ่งแถว = วัน ฝั่ง ช่อง
       side   brand (ของร้าน) · affiliate (นายหน้า) · client (ของลูกค้า)
       name   ชื่อบัญชี TikTok หรือช่อง · Product GMV Max · แคมเปญที่ไม่รู้ช่องใช้ชื่อแคมเปญ
       known  false = AffiliateHub ไม่รู้ว่าเป็นช่องไหน (แคมเปญที่ลบไปแล้ว) — นับเป็นนายหน้าไว้ก่อน
       AffiliateHub เก็บค่าแอดไว้ 45 วัน — ที่นี่เก็บสะสมไว้ ดูย้อนหลังได้นานกว่า */
    await c.query(`
      CREATE TABLE IF NOT EXISTS financii_ad_channels (
        book        text NOT NULL,
        day         date NOT NULL,
        side        text NOT NULL,
        name        text NOT NULL,
        amount      numeric(16,2) NOT NULL,
        known       boolean NOT NULL DEFAULT true,
        source      text NOT NULL DEFAULT 'affiliatehub',
        updated_at  timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (book, day, side, name)
      )`);
    /* ค่าตั้งของเซิร์ฟเวอร์ที่เจ้าของตั้งจากในแอป — เช่น feed_book: บริษัทที่รับข้อมูลจาก SellerHub และ AffiliateHub */
    await c.query(`
      CREATE TABLE IF NOT EXISTS financii_settings (
        key         text PRIMARY KEY,
        value       text NOT NULL,
        updated_at  timestamptz NOT NULL DEFAULT now()
      )`);
    /* ยอดขายรายสินค้ารายวันจาก SellerHub (ข้อมูลของเจ้าของ) — หนึ่งแถว = ร้าน วัน SKU
       cogs null = ยังไม่ได้ใส่ต้นทุนสินค้านี้ใน SellerHub (ไม่ใช่ต้นทุนศูนย์) */
    await c.query(`
      CREATE TABLE IF NOT EXISTS financii_shop_products (
        book        text NOT NULL,
        shop        text NOT NULL,
        day         date NOT NULL,
        sku         text NOT NULL,
        name        text NOT NULL DEFAULT '',
        qty         integer NOT NULL DEFAULT 0,
        sales       numeric(16,2) NOT NULL DEFAULT 0,
        received    numeric(16,2) NOT NULL DEFAULT 0,
        fee         numeric(16,2) NOT NULL DEFAULT 0,
        cogs        numeric(16,2),
        source      text NOT NULL DEFAULT 'sellerhub',
        updated_at  timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (book, shop, day, sku)
      )`);
  });
  return true;
}

async function read(book) {
  const key = book || DEFAULT_BOOK;
  return withClient(async function (c) {
    const r = await c.query('SELECT version, data, updated_at FROM financii_state WHERE book = $1', [key]);
    if (!r.rows.length) return { book: key, version: 0, data: null, updatedAt: null };
    return { book: key, version: Number(r.rows[0].version), data: r.rows[0].data, updatedAt: r.rows[0].updated_at };
  });
}

/** รายชื่อสมุดบัญชีทั้งหมด — อ่านแค่ข้อมูลสรุป ไม่ดึงเนื้อข้อมูลของแต่ละบริษัท */
async function listBooks() {
  return withClient(async function (c) {
    const r = await c.query(`
      SELECT book, company_name, company_tax_id, version, entry_count, updated_at
        FROM financii_state ORDER BY company_name NULLS LAST, book`);
    return r.rows.map((x) => ({
      book: x.book, name: x.company_name || x.book, taxId: x.company_tax_id || null,
      version: Number(x.version), entries: Number(x.entry_count || 0), updatedAt: x.updated_at,
    }));
  });
}

const fail = (code, msg) => Object.assign(new Error(msg), { code });

/** ลบบริษัท — ย้ายทั้งเล่มไปถังขยะในรายการเดียวกัน (ไม่มีจังหวะที่ข้อมูลหายระหว่างทาง)
    ต้องพิมพ์ชื่อบริษัทมาให้ตรงกับที่เก็บไว้ กันการลบผิดเล่มจากการกดพลาด */
async function removeBook(book, opts) {
  const o = opts || {};
  if (!validBook(book)) throw fail('BAD_BOOK', 'รหัสสมุดไม่ถูกต้อง');
  return withClient(async function (c) {
    await c.query('BEGIN');
    try {
      const r = await c.query(`SELECT version, data, company_name, company_tax_id, entry_count
                                 FROM financii_state WHERE book = $1 FOR UPDATE`, [book]);
      if (!r.rows.length) throw fail('NOT_FOUND', 'ไม่พบสมุดนี้');
      const row = r.rows[0];
      const name = String(row.company_name || book).trim();
      if (String(o.confirmName || '').trim() !== name) {
        throw fail('CONFIRM_MISMATCH', 'ชื่อบริษัทที่พิมพ์ยืนยันไม่ตรงกับ "' + name + '"');
      }
      const t = await c.query(`
        INSERT INTO financii_trash (book, version, data, company_name, company_tax_id, entry_count, reason)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, deleted_at`,
        [book, row.version, row.data, row.company_name, row.company_tax_id, row.entry_count, o.reason || null]);
      await c.query('DELETE FROM financii_state WHERE book = $1', [book]);
      await c.query('COMMIT');
      return { trashId: Number(t.rows[0].id), deletedAt: t.rows[0].deleted_at };
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (_) { /* ปิดไปแล้ว */ }
      throw e;
    }
  });
}

async function listTrash() {
  return withClient(async function (c) {
    const r = await c.query(`SELECT id, book, company_name, company_tax_id, entry_count, reason, deleted_at
                               FROM financii_trash ORDER BY deleted_at DESC`);
    return r.rows.map((x) => ({ id: Number(x.id), book: x.book, name: x.company_name || x.book,
      taxId: x.company_tax_id || null, entries: Number(x.entry_count || 0), reason: x.reason, deletedAt: x.deleted_at }));
  });
}

/** กู้คืน — ใช้รหัสสมุดเดิมถ้ายังว่าง ไม่งั้นตั้งรหัสใหม่ ไม่ทับบริษัทที่มีอยู่ */
async function restoreTrash(id) {
  return withClient(async function (c) {
    await c.query('BEGIN');
    try {
      const r = await c.query('SELECT * FROM financii_trash WHERE id = $1 FOR UPDATE', [id]);
      if (!r.rows.length) throw fail('NOT_FOUND', 'ไม่พบรายการนี้ในถังขยะ');
      const t = r.rows[0];
      let key = t.book;
      const taken = async (k) => (await c.query('SELECT 1 FROM financii_state WHERE book = $1', [k])).rows.length > 0;
      if (await taken(key)) key = (t.book + '-r' + t.id).slice(0, 64);
      for (let n = 2; await taken(key); n++) key = (t.book + '-r' + t.id + '-' + n).slice(0, 64);
      await c.query(`
        INSERT INTO financii_state (book, version, data, updated_at, company_name, company_tax_id, entry_count)
        VALUES ($1, $2, $3, now(), $4, $5, $6)`,
        [key, t.version, t.data, t.company_name, t.company_tax_id, t.entry_count]);
      await c.query('DELETE FROM financii_trash WHERE id = $1', [id]);
      await c.query('COMMIT');
      return { book: key };
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (_) { /* ปิดไปแล้ว */ }
      throw e;
    }
  });
}

/** ลบถาวร — ต้องพิมพ์ชื่อยืนยันอีกครั้ง ประวัติย้อนหลังลบด้วยถ้าไม่มีบริษัทอื่นใช้รหัสเดียวกัน */
async function purgeTrash(id, confirmName) {
  return withClient(async function (c) {
    await c.query('BEGIN');
    try {
      const r = await c.query('SELECT book, company_name FROM financii_trash WHERE id = $1 FOR UPDATE', [id]);
      if (!r.rows.length) throw fail('NOT_FOUND', 'ไม่พบรายการนี้ในถังขยะ');
      const name = String(r.rows[0].company_name || r.rows[0].book).trim();
      if (String(confirmName || '').trim() !== name) {
        throw fail('CONFIRM_MISMATCH', 'ชื่อบริษัทที่พิมพ์ยืนยันไม่ตรงกับ "' + name + '"');
      }
      await c.query('DELETE FROM financii_trash WHERE id = $1', [id]);
      const live = await c.query('SELECT 1 FROM financii_state WHERE book = $1', [r.rows[0].book]);
      const other = await c.query('SELECT 1 FROM financii_trash WHERE book = $1', [r.rows[0].book]);
      if (!live.rows.length && !other.rows.length) {
        await c.query('DELETE FROM financii_state_history WHERE book = $1', [r.rows[0].book]);
      }
      await c.query('COMMIT');
      return true;
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (_) { /* ปิดไปแล้ว */ }
      throw e;
    }
  });
}

/**
 * เขียนทับได้เฉพาะเมื่อรุ่นที่ผู้เรียกถืออยู่ตรงกับรุ่นบนเซิร์ฟเวอร์
 * ถ้าไม่ตรงแปลว่ามีอีกเครื่องบันทึกแทรกเข้ามา ต้องไม่ทับทิ้งเงียบ ๆ
 */
async function write(book, expectedVersion, data) {
  const key = book || DEFAULT_BOOK;
  if (!validBook(key)) { const e = new Error('รหัสสมุดไม่ถูกต้อง'); e.code = 'BAD_BOOK'; throw e; }
  const size = Buffer.byteLength(JSON.stringify(data));
  if (size > MAX_BYTES) {
    const err = new Error('ข้อมูลใหญ่เกินที่รับได้ (' + (size / 1048576).toFixed(1) + ' MB)');
    err.code = 'TOO_LARGE';
    throw err;
  }
  return withClient(async function (c) {
    await c.query('BEGIN');
    try {
      const cur = await c.query('SELECT version FROM financii_state WHERE book = $1 FOR UPDATE', [key]);
      const at = cur.rows.length ? Number(cur.rows[0].version) : 0;
      if (Number(expectedVersion) !== at) {
        await c.query('ROLLBACK');
        const err = new Error('มีการบันทึกจากอีกเครื่องแทรกเข้ามา');
        err.code = 'VERSION_CONFLICT';
        err.serverVersion = at;
        throw err;
      }
      const next = at + 1;
      const name = data && data.company ? String(data.company.name || '') : null;
      const taxId = data && data.company ? String(data.company.taxId || '') : null;
      const entries = data && Array.isArray(data.entries) ? data.entries.length : 0;
      await c.query(`
        INSERT INTO financii_state (book, version, data, updated_at, company_name, company_tax_id, entry_count)
        VALUES ($1, $2, $3, now(), $4, $5, $6)
        ON CONFLICT (book) DO UPDATE
          SET version = EXCLUDED.version, data = EXCLUDED.data, updated_at = now(),
              company_name = EXCLUDED.company_name, company_tax_id = EXCLUDED.company_tax_id,
              entry_count = EXCLUDED.entry_count`,
        [key, next, data, name, taxId, entries]);
      await c.query(
        'INSERT INTO financii_state_history (book, version, data) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [key, next, data]);
      /* เก็บย้อนหลัง 50 ฉบับพอ ไม่ให้ฐานข้อมูลบวมโดยไม่มีที่สิ้นสุด */
      await c.query(`
        DELETE FROM financii_state_history
         WHERE book = $1 AND version <= $2 - 50`, [key, next]);
      await c.query('COMMIT');
      return { version: next };
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (_) { /* ปิดไปแล้ว */ }
      throw e;
    }
  });
}

/* ---------- รหัสผ่านที่ตั้งจากในแอป ---------- */
async function authGet(key) {
  return withClient(async function (c) {
    const r = await c.query('SELECT hash, salt, updated_at FROM financii_auth WHERE key = $1', [key]);
    return r.rows.length ? { hash: r.rows[0].hash, salt: r.rows[0].salt, updatedAt: r.rows[0].updated_at } : null;
  });
}
async function authSet(key, hash, salt) {
  return withClient((c) => c.query(`
    INSERT INTO financii_auth (key, hash, salt, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (key) DO UPDATE SET hash = EXCLUDED.hash, salt = EXCLUDED.salt, updated_at = now()`, [key, hash, salt]));
}

async function authDel(key) {
  return withClient((c) => c.query('DELETE FROM financii_auth WHERE key = $1', [key]));
}

/* ---------- ค่าแอดรายวัน ---------- */
const MAX_AD_ITEMS = 2000;
/** ตรวจรายการก่อนเขียน — ผิดแถวเดียวไม่รับทั้งชุด บอกแถวที่ผิด · amount null = ลบวันนั้น (เฉพาะที่อนุญาต) */
function cleanAdItems(items, allowDelete) {
  if (!Array.isArray(items) || !items.length) throw fail('BAD_BODY', 'ต้องส่ง items เป็นรายการอย่างน้อย 1 แถว');
  if (items.length > MAX_AD_ITEMS) throw fail('TOO_MANY', 'ส่งได้ครั้งละไม่เกิน ' + MAX_AD_ITEMS + ' แถว');
  return items.map(function (x, i) {
    const row = 'แถวที่ ' + (i + 1) + ': ';
    const day = String((x && (x.date || x.day)) || '');
    const d = new Date(day + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(d) || d.toISOString().slice(0, 10) !== day) {
      throw fail('BAD_DATE', row + 'วันที่ต้องเป็น YYYY-MM-DD');
    }
    const shop = String((x && x.shop) || '').trim().slice(0, 80) || 'ไม่ระบุร้าน';
    const raw = x ? x.amount : undefined;
    if (raw === null && allowDelete) return { day, shop, amount: null };
    const n = typeof raw === 'number' ? raw : Number(String(raw === undefined ? '' : raw).replace(/,/g, '').trim());
    if (raw === undefined || raw === '' || !isFinite(n) || n < 0 || n > 9999999999) {
      throw fail('BAD_AMOUNT', row + 'ยอดค่าแอดต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
    }
    return { day, shop, amount: Math.round(n * 100) / 100 };
  });
}
/** ค่าแอดของสมุดเล่มหนึ่ง ช่วงวันที่ที่ขอ (รวมทั้งสองวัน) */
async function adsList(book, from, to) {
  return withClient(async function (c) {
    const r = await c.query(`
      SELECT shop, to_char(day, 'YYYY-MM-DD') AS day, amount::text AS amount, source, updated_at
        FROM financii_ad_spend
       WHERE book = $1 AND ($2::date IS NULL OR day >= $2::date) AND ($3::date IS NULL OR day <= $3::date)
       ORDER BY day, shop`, [book, from || null, to || null]);
    return r.rows.map((x) => ({ date: x.day, shop: x.shop, amount: x.amount, source: x.source, updatedAt: x.updated_at }));
  });
}
/** เขียนค่าแอดทีละหลายแถวในรายการเดียว — ส่งวันเดิมซ้ำ = แทนที่ยอดเดิม */
async function adsUpsert(book, items, source, allowDelete) {
  if (!validBook(book)) throw fail('BAD_BOOK', 'รหัสสมุดไม่ถูกต้อง');
  const rows = cleanAdItems(items, allowDelete);
  const src = String(source || 'manual').slice(0, 40);
  return withClient(async function (c) {
    await c.query('BEGIN');
    try {
      let saved = 0, deleted = 0;
      for (const x of rows) {
        if (x.amount === null) {
          const r = await c.query('DELETE FROM financii_ad_spend WHERE book = $1 AND shop = $2 AND day = $3', [book, x.shop, x.day]);
          deleted += r.rowCount;
          continue;
        }
        await c.query(`
          INSERT INTO financii_ad_spend (book, shop, day, amount, source, updated_at)
          VALUES ($1, $2, $3, $4, $5, now())
          ON CONFLICT (book, shop, day) DO UPDATE
            SET amount = EXCLUDED.amount, source = EXCLUDED.source, updated_at = now()`,
          [book, x.shop, x.day, x.amount.toFixed(2), src]);
        saved++;
      }
      await c.query('COMMIT');
      return { saved, deleted };
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (_) { /* ปิดไปแล้ว */ }
      throw e;
    }
  });
}

/* ---------- ยอดขายรายวันจาก SellerHub ---------- */
/** ตรวจรายการยอดขายก่อนเขียน — ผิดแถวเดียวไม่รับทั้งชุด บอกแถวและช่องที่ผิด (ระบบอื่นลบแถวไม่ได้) */
function cleanSalesItems(items) {
  if (!Array.isArray(items) || !items.length) throw fail('BAD_BODY', 'ต้องส่ง items เป็นรายการอย่างน้อย 1 แถว');
  if (items.length > MAX_AD_ITEMS) throw fail('TOO_MANY', 'ส่งได้ครั้งละไม่เกิน ' + MAX_AD_ITEMS + ' แถว');
  return items.map(function (x, i) {
    const row = 'แถวที่ ' + (i + 1) + ': ';
    const day = String((x && (x.date || x.day)) || '');
    const d = new Date(day + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(d) || d.toISOString().slice(0, 10) !== day) {
      throw fail('BAD_DATE', row + 'วันที่ต้องเป็น YYYY-MM-DD');
    }
    const shop = String((x && x.shop) || '').trim().slice(0, 80) || 'ไม่ระบุร้าน';
    /* ยอดเงิน: gmv และ cogs ติดลบไม่ได้ · received ติดลบได้ (วันที่ค่าธรรมเนียมและเงินคืนมากกว่ายอดที่ได้รับ) */
    const money = function (k, label, neg, need) {
      const raw = x ? x[k] : undefined;
      if ((raw === undefined || raw === null || raw === '') && !need) return 0;
      const n = typeof raw === 'number' ? raw : Number(String(raw === undefined || raw === null ? '' : raw).replace(/,/g, '').trim());
      if (raw === undefined || raw === null || raw === '' || !isFinite(n) || (!neg && n < 0) || Math.abs(n) > 9999999999) {
        throw fail('BAD_AMOUNT', row + label + ' ต้องเป็นตัวเลข' + (neg ? '' : 'ตั้งแต่ 0 ขึ้นไป'));
      }
      return Math.round(n * 100) / 100;
    };
    const count = function (k, label) {
      const raw = x ? x[k] : undefined;
      if (raw === undefined || raw === null || raw === '') return 0;
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 100000000) throw fail('BAD_COUNT', row + label + ' ต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป');
      return n;
    };
    const rawFees = x ? x.fees : undefined;
    if (rawFees !== undefined && rawFees !== null && (!Array.isArray(rawFees) || rawFees.length > 40)) {
      throw fail('BAD_FEES', row + 'ค่าธรรมเนียม (fees) ต้องเป็นรายการไม่เกิน 40 หมวด');
    }
    const fees = (rawFees || []).map(function (f, j) {
      const key = String((f && f.key) || '').trim().slice(0, 40);
      const n = Number(f && f.amount);
      if (!key || !isFinite(n) || Math.abs(n) > 9999999999) throw fail('BAD_FEES', row + 'ค่าธรรมเนียมหมวดที่ ' + (j + 1) + ' ต้องมี key และ amount เป็นตัวเลข');
      return { key, name: String((f && f.name) || key).trim().slice(0, 80), amount: Math.round(n * 100) / 100 };
    });
    const kind = x && x.kind !== undefined && x.kind !== null && x.kind !== '' ? String(x.kind) : 'shop';
    if (kind !== 'shop' && kind !== 'affiliate') throw fail('BAD_KIND', row + 'kind ต้องเป็น shop หรือ affiliate');
    return { day, shop, kind, gmv: money('gmv', 'ยอดขาย (gmv)', false, true), orders: count('orders', 'จำนวนออร์เดอร์ (orders)'),
      received: money('received', 'เงินที่ได้รับ (received)', true, false), cogs: money('cogs', 'ต้นทุนสินค้า (cogs)', false, false),
      pending: count('pending', 'ออร์เดอร์ที่รอค่าธรรมเนียม (pending)'),
      fees, fee_total: money('fee_total', 'ค่าธรรมเนียมรวม (fee_total)', true, false),
      seller_discount: money('seller_discount', 'ส่วนลดผู้ขาย (seller_discount)', true, false),
      cancelled_orders: count('cancelled_orders', 'ออร์เดอร์ที่ยกเลิก (cancelled_orders)'),
      cancelled_gmv: money('cancelled_gmv', 'ยอดที่ยกเลิก (cancelled_gmv)', false, false),
      returns: count('returns', 'รายการคืน (returns)'), refund: money('refund', 'ยอดคืนเงิน (refund)', false, false) };
  });
}
/** ยอดขายจาก SellerHub ของสมุดเล่มหนึ่ง ช่วงวันที่ที่ขอ (รวมทั้งสองวัน) */
async function salesList(book, from, to) {
  return withClient(async function (c) {
    const r = await c.query(`
      SELECT shop, to_char(day, 'YYYY-MM-DD') AS day, gmv::text AS gmv, orders, received::text AS received,
             cogs::text AS cogs, pending, source, updated_at, fees, fee_total::text AS fee_total,
             seller_discount::text AS seller_discount, cancelled_orders, cancelled_gmv::text AS cancelled_gmv,
             returns, refund::text AS refund, kind
        FROM financii_shop_sales
       WHERE book = $1 AND ($2::date IS NULL OR day >= $2::date) AND ($3::date IS NULL OR day <= $3::date)
       ORDER BY day, shop`, [book, from || null, to || null]);
    return r.rows.map((x) => ({ date: x.day, shop: x.shop, gmv: x.gmv, orders: Number(x.orders), received: x.received,
      cogs: x.cogs, pending: Number(x.pending), source: x.source, updatedAt: x.updated_at,
      fees: Array.isArray(x.fees) ? x.fees : [], fee_total: x.fee_total, seller_discount: x.seller_discount,
      cancelled_orders: Number(x.cancelled_orders), cancelled_gmv: x.cancelled_gmv, returns: Number(x.returns), refund: x.refund,
      kind: x.kind || 'shop' }));
  });
}
/** เขียนยอดขายทีละหลายแถวในรายการเดียว — ส่งวันเดิมของร้านเดิมซ้ำ = แทนที่ (เงินที่ได้รับเปลี่ยนตามที่ TikTok ปิดยอด) */
async function salesUpsert(book, items, source) {
  if (!validBook(book)) throw fail('BAD_BOOK', 'รหัสสมุดไม่ถูกต้อง');
  const rows = cleanSalesItems(items);
  const src = String(source || 'sellerhub').slice(0, 40);
  return withClient(async function (c) {
    await c.query('BEGIN');
    try {
      for (const x of rows) {
        await c.query(`
          INSERT INTO financii_shop_sales (book, shop, day, gmv, orders, received, cogs, pending, source, updated_at,
                                           fees, fee_total, seller_discount, cancelled_orders, cancelled_gmv, returns, refund, kind)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10, $11, $12, $13, $14, $15, $16, $17)
          ON CONFLICT (book, shop, day) DO UPDATE
            SET gmv = EXCLUDED.gmv, orders = EXCLUDED.orders, received = EXCLUDED.received, cogs = EXCLUDED.cogs,
                pending = EXCLUDED.pending, source = EXCLUDED.source, updated_at = now(),
                fees = EXCLUDED.fees, fee_total = EXCLUDED.fee_total, seller_discount = EXCLUDED.seller_discount,
                cancelled_orders = EXCLUDED.cancelled_orders, cancelled_gmv = EXCLUDED.cancelled_gmv,
                returns = EXCLUDED.returns, refund = EXCLUDED.refund, kind = EXCLUDED.kind`,
          [book, x.shop, x.day, x.gmv.toFixed(2), x.orders, x.received.toFixed(2), x.cogs.toFixed(2), x.pending, src,
            JSON.stringify(x.fees), x.fee_total.toFixed(2), x.seller_discount.toFixed(2), x.cancelled_orders,
            x.cancelled_gmv.toFixed(2), x.returns, x.refund.toFixed(2), x.kind]);
      }
      await c.query('COMMIT');
      return { saved: rows.length };
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (_) { /* ปิดไปแล้ว */ }
      throw e;
    }
  });
}

/* ---------- ยอดขายรายสินค้ารายวันจาก SellerHub ---------- */
const isDay = (day) => { const d = new Date(day + 'T00:00:00Z'); return /^\d{4}-\d{2}-\d{2}$/.test(day) && !isNaN(d) && d.toISOString().slice(0, 10) === day; };
/** ตรวจคำขอแทนที่ยอดขายรายสินค้า: ร้านหนึ่ง ช่วงวันหนึ่ง แทนที่ทั้งช่วง (ช่วงที่ไม่มีแถว = ล้างช่วงนั้น)
    แถวผิดแถวเดียวไม่รับทั้งชุด · ทุกแถวต้องเป็นร้านเดียวกันและอยู่ในช่วง */
function cleanProductBatch(body) {
  const b = body || {};
  const shop = String(b.shop || '').trim().slice(0, 80);
  const from = String(b.from || ''), to = String(b.to || '');
  if (!shop) throw fail('BAD_BODY', 'ต้องระบุร้าน (shop)');
  if (!isDay(from) || !isDay(to) || to < from) throw fail('BAD_DATE', 'ช่วงวันที่ (from, to) ต้องเป็น YYYY-MM-DD และ from ไม่หลัง to');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > 400) throw fail('BAD_DATE', 'ช่วงวันที่ยาวเกิน 400 วัน');
  const items = b.items === undefined ? [] : b.items;
  if (!Array.isArray(items)) throw fail('BAD_BODY', 'items ต้องเป็นรายการ');
  if (items.length > MAX_AD_ITEMS) throw fail('TOO_MANY', 'ส่งได้ครั้งละไม่เกิน ' + MAX_AD_ITEMS + ' แถว');
  const seen = new Set();
  const rows = items.map(function (x, i) {
    const row = 'แถวที่ ' + (i + 1) + ': ';
    const day = String((x && x.date) || '');
    if (!isDay(day) || day < from || day > to) throw fail('BAD_DATE', row + 'วันที่ต้องอยู่ในช่วง ' + from + ' ถึง ' + to);
    if (x.shop !== undefined && String(x.shop).trim().slice(0, 80) !== shop) throw fail('BAD_BODY', row + 'ร้านต้องเป็น ' + shop);
    const sku = String((x && x.sku) || '').trim().slice(0, 80);
    if (!sku) throw fail('BAD_BODY', row + 'ต้องมีรหัสสินค้า (sku)');
    if (seen.has(day + '|' + sku)) throw fail('BAD_BODY', row + 'สินค้า ' + sku + ' วันที่ ' + day + ' ซ้ำ');
    seen.add(day + '|' + sku);
    const num = function (k, label, neg, nullable) {
      const raw = x[k];
      if (raw === null && nullable) return null;
      if (raw === undefined || raw === null || raw === '') return 0;
      const n = Number(raw);
      if (!isFinite(n) || (!neg && n < 0) || Math.abs(n) > 9999999999) throw fail('BAD_AMOUNT', row + label + ' ต้องเป็นตัวเลข' + (neg ? '' : 'ตั้งแต่ 0 ขึ้นไป'));
      return Math.round(n * 100) / 100;
    };
    const qty = Number(x.qty === undefined || x.qty === null || x.qty === '' ? 0 : x.qty);
    if (!Number.isInteger(qty) || qty < 0 || qty > 100000000) throw fail('BAD_COUNT', row + 'จำนวนชิ้น (qty) ต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป');
    return { day, sku, name: String(x.name || sku).trim().slice(0, 160), qty,
      sales: num('sales', 'ยอดขาย (sales)', false), received: num('received', 'เงินที่ได้รับ (received)', true),
      fee: num('fee', 'ค่าธรรมเนียม (fee)', true), cogs: num('cogs', 'ต้นทุน (cogs)', false, true) };
  });
  return { shop, from, to, rows };
}
/** แทนที่ยอดขายรายสินค้าของร้านหนึ่งทั้งช่วงวัน ในรายการเดียว — ไม่มีจังหวะที่ช่วงนั้นว่างหรือซ้ำ */
async function productsReplace(book, body, source) {
  if (!validBook(book)) throw fail('BAD_BOOK', 'รหัสสมุดไม่ถูกต้อง');
  const p = cleanProductBatch(body);
  const src = String(source || 'sellerhub').slice(0, 40);
  return withClient(async function (c) {
    await c.query('BEGIN');
    try {
      const del = await c.query('DELETE FROM financii_shop_products WHERE book = $1 AND shop = $2 AND day >= $3 AND day <= $4',
        [book, p.shop, p.from, p.to]);
      for (const x of p.rows) {
        await c.query(`
          INSERT INTO financii_shop_products (book, shop, day, sku, name, qty, sales, received, fee, cogs, source, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())`,
          [book, p.shop, x.day, x.sku, x.name, x.qty, x.sales.toFixed(2), x.received.toFixed(2), x.fee.toFixed(2),
            x.cogs === null ? null : x.cogs.toFixed(2), src]);
      }
      await c.query('COMMIT');
      return { saved: p.rows.length, replaced: del.rowCount, shop: p.shop, from: p.from, to: p.to };
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (_) { /* ปิดไปแล้ว */ }
      throw e;
    }
  });
}
async function productsList(book, from, to) {
  return withClient(async function (c) {
    const r = await c.query(`
      SELECT shop, to_char(day, 'YYYY-MM-DD') AS day, sku, name, qty, sales::text AS sales, received::text AS received,
             fee::text AS fee, cogs::text AS cogs
        FROM financii_shop_products
       WHERE book = $1 AND ($2::date IS NULL OR day >= $2::date) AND ($3::date IS NULL OR day <= $3::date)
       ORDER BY day, shop, sku`, [book, from || null, to || null]);
    return r.rows.map((x) => ({ date: x.day, shop: x.shop, sku: x.sku, name: x.name, qty: Number(x.qty), sales: x.sales,
      received: x.received, fee: x.fee, cogs: x.cogs }));
  });
}

/* ---------- ค่าตั้งของเซิร์ฟเวอร์ ---------- */
async function settingGet(key) {
  return withClient(async function (c) {
    const r = await c.query('SELECT value FROM financii_settings WHERE key = $1', [key]);
    return r.rows.length ? r.rows[0].value : null;
  });
}
async function settingSet(key, value) {
  return withClient((c) => c.query(`
    INSERT INTO financii_settings (key, value, updated_at) VALUES ($1, $2, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, String(value)]));
}

/** ย้ายข้อมูลที่ระบบอื่นส่งมา (SellerHub · AffiliateHub · ระบบอื่น) จากบริษัทหนึ่งไปอีกบริษัท ในรายการเดียว
    ไม่แตะค่าแอดที่เจ้าของกรอกเอง · วันเดียวกันที่ปลายทางมีอยู่แล้ว ปลายทางชนะ (เป็นของที่เพิ่งส่งมา) */
const FED = ['sellerhub', 'affiliatehub', 'ingest'];
async function moveFed(fromBook, toBook) {
  if (!validBook(fromBook) || !validBook(toBook)) throw fail('BAD_BOOK', 'รหัสสมุดไม่ถูกต้อง');
  if (fromBook === toBook) return { ads: 0, sales: 0, products: 0 };
  const tables = [['financii_ad_spend', 'shop, day', 'ads'], ['financii_shop_sales', 'shop, day', 'sales'],
    ['financii_shop_products', 'shop, day, sku', 'products'], ['financii_ad_channels', 'day, side, name', 'channels']];
  return withClient(async function (c) {
    await c.query('BEGIN');
    try {
      const out = {};
      for (const [t, keys, name] of tables) {
        const same = keys.split(', ').map((k) => 'x.' + k + ' = ' + t + '.' + k).join(' AND ');
        const r = await c.query(`UPDATE ${t} SET book = $2 WHERE book = $1 AND source = ANY($3)
          AND NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.book = $2 AND ${same})`, [fromBook, toBook, FED]);
        await c.query(`DELETE FROM ${t} WHERE book = $1 AND source = ANY($2)`, [fromBook, FED]);
        out[name] = r.rowCount;
      }
      await c.query('COMMIT');
      return out;
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (_) { /* ปิดไปแล้ว */ }
      throw e;
    }
  });
}

/** ค่าแอดรายช่อง: แทนที่ทั้งวันของทุกวันที่ส่งมา (วันที่ไม่ได้ส่งมาไม่แตะ — AffiliateHub ลบค่าที่เก่ากว่า 45 วันไปแล้ว)
    rows = [{ date, side, name, amount, known }] */
async function channelsReplace(book, rows) {
  if (!validBook(book)) throw fail('BAD_BOOK', 'รหัสสมุดไม่ถูกต้อง');
  const SIDES = ['brand', 'affiliate', 'client'];
  const clean = (rows || []).filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && SIDES.indexOf(r.side) >= 0
    && String(r.name || '').trim() && isFinite(Number(r.amount)));
  const days = Array.from(new Set(clean.map((r) => r.date))).sort();
  if (!days.length) return { days: 0, rows: 0 };
  return withClient(async function (c) {
    await c.query('BEGIN');
    try {
      await c.query('DELETE FROM financii_ad_channels WHERE book = $1 AND day = ANY($2::date[])', [book, days]);
      for (const r of clean) {
        await c.query(`INSERT INTO financii_ad_channels (book, day, side, name, amount, known, source, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, 'affiliatehub', now())
          ON CONFLICT (book, day, side, name) DO UPDATE SET amount = financii_ad_channels.amount + EXCLUDED.amount`,
          [book, r.date, r.side, String(r.name).trim().slice(0, 200), (Math.round(Number(r.amount) * 100) / 100).toFixed(2), r.known !== false]);
      }
      await c.query('COMMIT');
      return { days: days.length, rows: clean.length };
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (_) { /* ปิดไปแล้ว */ }
      throw e;
    }
  });
}
/** ค่าแอดรายช่องรวมของช่วง [{ side, name, known, amount, days }] เรียงตามฝั่งแล้วยอดมากไปน้อย */
async function channelsList(book, from, to) {
  return withClient(async function (c) {
    const r = await c.query(`
      SELECT side, name, bool_and(known) AS known, sum(amount)::text AS amount, count(*) FILTER (WHERE amount > 0) AS days
        FROM financii_ad_channels
       WHERE book = $1 AND ($2::date IS NULL OR day >= $2::date) AND ($3::date IS NULL OR day <= $3::date)
       GROUP BY side, name
       ORDER BY CASE side WHEN 'affiliate' THEN 0 WHEN 'brand' THEN 1 ELSE 2 END, sum(amount) DESC, name`, [book, from || null, to || null]);
    return r.rows.map((x) => ({ side: x.side, name: x.name, known: x.known, amount: x.amount, days: Number(x.days) }));
  });
}

/** เดือนที่มีข้อมูลในส่วนของเจ้าของ (ค่าแอด ยอดขายร้าน ค่าคอมนายหน้า) — ให้หน้าเจ้าของพาไปเดือนที่มีข้อมูลได้
    [{ month: 'YYYY-MM', ads, gmv, commission, last: 'YYYY-MM-DD' }] เรียงจากเก่าไปใหม่ */
async function ownerMonths(book) {
  if (!validBook(book)) throw fail('BAD_BOOK', 'รหัสสมุดไม่ถูกต้อง');
  return withClient(async function (c) {
    const r = await c.query(`
      SELECT m, sum(ads)::text AS ads, sum(gmv)::text AS gmv, sum(commission)::text AS commission,
             to_char(max(last), 'YYYY-MM-DD') AS last FROM (
        SELECT to_char(day, 'YYYY-MM') AS m, sum(amount) AS ads, 0 AS gmv, 0 AS commission, max(day) AS last
          FROM financii_ad_spend WHERE book = $1 GROUP BY 1
        UNION ALL
        SELECT to_char(day, 'YYYY-MM'), 0, sum(CASE WHEN kind = 'affiliate' THEN 0 ELSE gmv END),
               sum(CASE WHEN kind = 'affiliate' THEN received ELSE 0 END), max(day)
          FROM financii_shop_sales WHERE book = $1 GROUP BY 1
      ) x GROUP BY m ORDER BY m`, [book]);
    const n = (v) => Math.round(Number(v || 0) * 100) / 100;
    return r.rows.map((x) => ({ month: x.m, ads: n(x.ads), gmv: n(x.gmv), commission: n(x.commission), last: x.last }));
  });
}

async function healthy() {
  if (!enabled()) return false;
  try { await withClient((c) => c.query('SELECT 1')); return true; }
  catch (e) { return false; }
}

module.exports = { enabled, init, read, write, healthy, listBooks, removeBook, listTrash, restoreTrash, purgeTrash,
  adsList, adsUpsert, cleanAdItems, salesList, salesUpsert, cleanSalesItems,
  productsReplace, productsList, cleanProductBatch, settingGet, settingSet, moveFed, ownerMonths, channelsReplace, channelsList, authGet, authSet, authDel, validBook, DEFAULT_BOOK, BOOK: DEFAULT_BOOK };
