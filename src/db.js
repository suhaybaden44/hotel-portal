const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');

function createDatabase(config) {
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  fs.mkdirSync(config.uploadDir, { recursive: true });

  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      hotel_name TEXT NOT NULL DEFAULT 'Aurelia Grand Hotel',
      tagline TEXT NOT NULL DEFAULT 'Curated Dining & Seamless Connectivity',
      currency TEXT NOT NULL DEFAULT '$',
      ordering_enabled INTEGER NOT NULL DEFAULT 1,
      wifi_default_policy_id INTEGER DEFAULT 1,
      mikrotik_mode TEXT NOT NULL DEFAULT 'simulation',
      mikrotik_url TEXT NOT NULL DEFAULT 'http://192.168.88.1',
      mikrotik_user TEXT NOT NULL DEFAULT 'portal-api',
      mikrotik_pass TEXT NOT NULL DEFAULT '',
      mikrotik_hotspot TEXT NOT NULL DEFAULT 'hotspot1',
      walled_garden_hosts TEXT NOT NULL DEFAULT 'menu.hotel.local,wifi.hotel.local,192.168.88.10',
      integration_webhook_url TEXT NOT NULL DEFAULT '',
      integration_api_key TEXT NOT NULL DEFAULT '',
      hotspot_ssid TEXT NOT NULL DEFAULT 'Aurelia-Guest-WiFi',
      hotspot_password TEXT NOT NULL DEFAULT '',
      auto_wifi_on_scan INTEGER NOT NULL DEFAULT 1,
      auto_wifi_policy_id INTEGER DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price_cents INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL DEFAULT '',
      dietary_tags TEXT NOT NULL DEFAULT '',
      prep_time_min INTEGER NOT NULL DEFAULT 15,
      available INTEGER NOT NULL DEFAULT 1,
      featured INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS zones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      zone_type TEXT NOT NULL DEFAULT 'table',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_ref TEXT NOT NULL UNIQUE,
      zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
      zone_code TEXT NOT NULL DEFAULT 'general',
      zone_name TEXT NOT NULL DEFAULT 'Walk-in Guest',
      guest_name TEXT NOT NULL DEFAULT '',
      guest_note TEXT NOT NULL DEFAULT '',
      items_json TEXT NOT NULL,
      total_cents INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wifi_policies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      duration_minutes INTEGER NOT NULL DEFAULT 1440,
      down_kbps INTEGER NOT NULL DEFAULT 15000,
      up_kbps INTEGER NOT NULL DEFAULT 5000,
      data_limit_mb INTEGER NOT NULL DEFAULT 0,
      max_devices INTEGER NOT NULL DEFAULT 2,
      auth_mode TEXT NOT NULL DEFAULT 'registration',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS wifi_vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      policy_id INTEGER NOT NULL REFERENCES wifi_policies(id) ON DELETE CASCADE,
      room_number TEXT NOT NULL DEFAULT '',
      guest_lastname TEXT NOT NULL DEFAULT '',
      max_uses INTEGER NOT NULL DEFAULT 1,
      uses_count INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wifi_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_token TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      room_number TEXT NOT NULL DEFAULT '',
      auth_method TEXT NOT NULL,
      voucher_code TEXT NOT NULL DEFAULT '',
      mac_address TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      policy_id INTEGER NOT NULL REFERENCES wifi_policies(id),
      router_username TEXT NOT NULL DEFAULT '',
      router_mode TEXT NOT NULL DEFAULT 'simulation',
      status TEXT NOT NULL DEFAULT 'active',
      bytes_used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analytics_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      zone_code TEXT NOT NULL DEFAULT '',
      item_id INTEGER,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_menu_items_cat ON menu_items(category_id, available, sort_order);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_wifi_sessions_mac ON wifi_sessions(mac_address, status);
    CREATE INDEX IF NOT EXISTS idx_analytics_type ON analytics_events(event_type, created_at);
  `);

  // Safe migration for existing databases created before bytes_used / hotspot_ssid existed
  const cols = db.prepare('PRAGMA table_info(wifi_sessions)').all().map((c) => c.name);
  if (!cols.includes('bytes_used')) {
    db.exec('ALTER TABLE wifi_sessions ADD COLUMN bytes_used INTEGER NOT NULL DEFAULT 0;');
  }
  const setCols = db.prepare('PRAGMA table_info(settings)').all().map((c) => c.name);
  if (!setCols.includes('hotspot_ssid')) {
    db.exec("ALTER TABLE settings ADD COLUMN hotspot_ssid TEXT NOT NULL DEFAULT 'Aurelia-Guest-WiFi';");
  }
  if (!setCols.includes('hotspot_password')) {
    db.exec("ALTER TABLE settings ADD COLUMN hotspot_password TEXT NOT NULL DEFAULT '';");
  }
  if (!setCols.includes('auto_wifi_on_scan')) {
    db.exec('ALTER TABLE settings ADD COLUMN auto_wifi_on_scan INTEGER NOT NULL DEFAULT 1;');
  }
  if (!setCols.includes('auto_wifi_policy_id')) {
    db.exec('ALTER TABLE settings ADD COLUMN auto_wifi_policy_id INTEGER DEFAULT 1;');
  }

  seedInitialData(db, config);
  return createRepository(db);
}

function seedInitialData(db, config) {
  const settingsRow = db.prepare('SELECT id FROM settings WHERE id = 1').get();
  if (!settingsRow) {
    db.prepare(`
      INSERT INTO settings (
        id, hotel_name, tagline, currency, ordering_enabled,
        mikrotik_mode, mikrotik_url, mikrotik_user, mikrotik_pass,
        mikrotik_hotspot, walled_garden_hosts, integration_api_key
      ) VALUES (1, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'Aurelia Grand Hotel',
      'Artisanal Dining & Seamless Wi-Fi',
      '$',
      config.mikrotik.mode,
      config.mikrotik.routerUrl,
      config.mikrotik.apiUser,
      config.mikrotik.apiPass,
      config.mikrotik.hotspotServer,
      config.mikrotik.walledGardenHosts.join(','),
      'pms_' + crypto.randomBytes(12).toString('hex')
    );
  }

  const adminRow = db.prepare('SELECT id FROM admin_users LIMIT 1').get();
  if (!adminRow) {
    db.prepare('INSERT INTO admin_users (username, password_hash) VALUES (?, ?)').run(
      config.defaultAdminUser,
      hashPassword(config.defaultAdminPass)
    );
  }

  const catCount = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
  if (catCount === 0) {
    const insertCat = db.prepare('INSERT INTO categories (name, description, sort_order, active) VALUES (?, ?, ?, 1)');
    const c1 = insertCat.run('Breakfast & Bakery', 'Served fresh until 11:30 AM', 1).lastInsertRowid;
    const c2 = insertCat.run('All-Day Signatures', 'Refined plates crafted from local produce', 2).lastInsertRowid;
    const c3 = insertCat.run('Wood-Fired & Bowls', 'Crisp flatbreads and vibrant harvest bowls', 3).lastInsertRowid;
    const c4 = insertCat.run('Desserts', 'Patisserie selections made daily', 4).lastInsertRowid;
    const c5 = insertCat.run('Coffee, Tea & Drinks', 'Single-origin espresso & botanical refreshments', 5).lastInsertRowid;

    const insertItem = db.prepare(`
      INSERT INTO menu_items (category_id, name, description, price_cents, image_url, dietary_tags, prep_time_min, available, featured, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const items = [
      [c1, 'Truffle Brioche Eggs', 'Soft-scrambled organic eggs, black truffle butter, chives on toasted brioche.', 1850, '/assets/food/breakfast.svg', 'Vegetarian', 12, 1, 1],
      [c1, 'Artisan Croissant Basket', 'Warm French butter croissant, pain au chocolat, wild berry preserve.', 1300, '/assets/food/pastry.svg', 'Vegetarian', 6, 1, 2],
      [c1, 'Avocado & Poached Egg Tartine', 'Sourdough toast, smashed Hass avocado, dukkah spice, lemon oil.', 1600, '/assets/food/breakfast.svg', 'Vegetarian', 10, 1, 3],
      [c2, 'Herb-Crusted Sea Bass', 'Pan-seared Mediterranean sea bass, charred fennel, saffron beurre blanc.', 3400, '/assets/food/seafood.svg', 'Gluten-Free', 20, 1, 1],
      [c2, 'Wagyu Club Sandwich', 'Shaved wagyu roast beef, aged gruyere, smoked aioli, pommes frites.', 2600, '/assets/food/burger.svg', 'Chef Pick', 15, 1, 2],
      [c2, 'Wild Mushroom Risotto', 'Carnaroli rice, porcini reduction, aged Parmigiano, cold-pressed herb oil.', 2400, '/assets/food/pasta.svg', 'Vegetarian,Gluten-Free', 18, 1, 3],
      [c3, 'Burrata & Fig Flatbread', 'San Marzano tomatoes, creamy pugliese burrata, roasted figs, basil.', 2100, '/assets/food/pizza.svg', 'Vegetarian', 14, 1, 1],
      [c3, 'Mediterranean Mezze Bowl', 'Warm falafel, whipped tahini hummus, pickled turnip, quinoa, flatbread.', 1950, '/assets/food/salad.svg', 'Vegan', 12, 1, 2],
      [c4, 'Valrhona Chocolate Tart', '70% dark chocolate ganache, salted caramel crisp, espresso mascarpone.', 1400, '/assets/food/dessert.svg', 'Vegetarian', 5, 1, 1],
      [c4, 'Pistachio Rose Panna Cotta', 'Silky vanilla bean cream, roasted Bronte pistachio crumble.', 1250, '/assets/food/dessert.svg', 'Gluten-Free', 5, 1, 2],
      [c5, 'Single-Origin Flat White', 'Double ristretto Ethiopian heirloom beans with velvety microfoam.', 650, '/assets/food/coffee.svg', 'Hot / Iced', 4, 1, 1],
      [c5, 'Yuzu & Mint Cooler', 'Sparkling Japanese yuzu citrus, crushed garden mint, agave.', 850, '/assets/food/drink.svg', 'Non-Alcoholic', 4, 1, 2],
      [c5, 'Hibiscus Iced Infusion', 'Cold-brewed organic hibiscus petals, blood orange, ginger.', 750, '/assets/food/drink.svg', 'Vegan,Zero Sugar', 3, 1, 3]
    ];
    for (const row of items) insertItem.run(...row);
  }

  const zoneCount = db.prepare('SELECT COUNT(*) AS c FROM zones').get().c;
  if (zoneCount === 0) {
    const insertZone = db.prepare('INSERT INTO zones (code, name, zone_type, active) VALUES (?, ?, ?, 1)');
    insertZone.run('table-01', 'Terrace Table 01', 'table');
    insertZone.run('table-04', 'Dining Room Table 04', 'table');
    insertZone.run('pool-cabana-2', 'Poolside Cabana 02', 'area');
    insertZone.run('lobby-lounge', 'Grand Lobby Lounge', 'area');
    insertZone.run('rooftop-bar', 'Skyline Rooftop Bar', 'area');
    insertZone.run('suite-301', 'Executive Suite 301', 'room');
  }

  const policyCount = db.prepare('SELECT COUNT(*) AS c FROM wifi_policies').get().c;
  if (policyCount === 0) {
    const insertPolicy = db.prepare(`
      INSERT INTO wifi_policies (name, description, duration_minutes, down_kbps, up_kbps, data_limit_mb, max_devices, auth_mode, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const p1 = insertPolicy.run('Complimentary Lobby & Dining', 'Fast browsing & messaging for all hotel guests', 240, 15000, 5000, 500, 2, 'registration').lastInsertRowid;
    const p2 = insertPolicy.run('In-House Guest 24h', 'High-speed streaming & video calls with Room Pass', 1440, 50000, 20000, 5000, 4, 'room').lastInsertRowid;
    const p3 = insertPolicy.run('VIP & Executive Priority', 'Uncapped low-latency bandwidth via access voucher', 4320, 150000, 50000, 0, 6, 'voucher').lastInsertRowid;
    const p4 = insertPolicy.run('Hotspot Test Cap (5 MB · 2 Mbps)', 'Demo policy for testing real speed & MB cap enforcement', 120, 2000, 1000, 5, 1, 'voucher').lastInsertRowid;

    db.prepare('UPDATE settings SET wifi_default_policy_id = ? WHERE id = 1').run(p1);

    const insertVoucher = db.prepare(`
      INSERT INTO wifi_vouchers (code, policy_id, room_number, guest_lastname, max_uses, active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    insertVoucher.run('VIP-2026', p3, '', '', 25);
    insertVoucher.run('CONF-8840', p2, '', '', 50);
    insertVoucher.run('TEST-5MB', p4, '', '', 100);
    insertVoucher.run('ROOM-301', p2, '301', 'Alvarez', 5);
    insertVoucher.run('ROOM-405', p2, '405', 'Keller', 5);
  } else if (!db.prepare("SELECT id FROM wifi_vouchers WHERE code = 'TEST-5MB'").get()) {
    const p4 = db.prepare(`
      INSERT INTO wifi_policies (name, description, duration_minutes, down_kbps, up_kbps, data_limit_mb, max_devices, auth_mode, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run('Hotspot Test Cap (5 MB · 2 Mbps)', 'Demo policy for testing real speed & MB cap enforcement', 120, 2000, 1000, 5, 1, 'voucher').lastInsertRowid;
    db.prepare(`
      INSERT INTO wifi_vouchers (code, policy_id, room_number, guest_lastname, max_uses, active)
      VALUES ('TEST-5MB', ?, '', '', 100, 1)
    `).run(p4);
  }

  const eventCount = db.prepare('SELECT COUNT(*) AS c FROM analytics_events').get().c;
  if (eventCount === 0) {
    const insEv = db.prepare('INSERT INTO analytics_events (event_type, zone_code, item_id, meta_json, created_at) VALUES (?, ?, ?, ?, ?)');
    insEv.run('qr_scan', 'pool-cabana-2', null, '{"source":"qr"}', new Date(Date.now() - 3600e3 * 3).toISOString());
    insEv.run('menu_view', 'pool-cabana-2', null, '{}', new Date(Date.now() - 3600e3 * 3).toISOString());
    insEv.run('qr_scan', 'table-01', null, '{"source":"qr"}', new Date(Date.now() - 3600e3 * 2).toISOString());
    insEv.run('menu_view', 'lobby-lounge', null, '{}', new Date(Date.now() - 3600e3 * 1).toISOString());
    insEv.run('wifi_portal_view', 'lobby-lounge', null, '{}', new Date(Date.now() - 1800e3).toISOString());
  }
}

function createRepository(db) {
  return {
    db,

    getSettings() {
      return db.prepare('SELECT * FROM settings WHERE id = 1').get();
    },

    updateSettings(patch) {
      const current = this.getSettings();
      const next = {
        hotel_name: patch.hotel_name ?? current.hotel_name,
        tagline: patch.tagline ?? current.tagline,
        currency: patch.currency ?? current.currency,
        ordering_enabled: patch.ordering_enabled !== undefined ? (patch.ordering_enabled ? 1 : 0) : current.ordering_enabled,
        wifi_default_policy_id: patch.wifi_default_policy_id !== undefined ? Number(patch.wifi_default_policy_id) : current.wifi_default_policy_id,
        mikrotik_mode: patch.mikrotik_mode ?? current.mikrotik_mode,
        mikrotik_url: patch.mikrotik_url ?? current.mikrotik_url,
        mikrotik_user: patch.mikrotik_user ?? current.mikrotik_user,
        mikrotik_pass: patch.mikrotik_pass !== undefined ? patch.mikrotik_pass : current.mikrotik_pass,
        mikrotik_hotspot: patch.mikrotik_hotspot ?? current.mikrotik_hotspot,
        walled_garden_hosts: patch.walled_garden_hosts ?? current.walled_garden_hosts,
        integration_webhook_url: patch.integration_webhook_url ?? current.integration_webhook_url,
        integration_api_key: patch.integration_api_key ?? current.integration_api_key,
        hotspot_ssid: patch.hotspot_ssid ?? current.hotspot_ssid,
        hotspot_password: patch.hotspot_password ?? current.hotspot_password,
        auto_wifi_on_scan: patch.auto_wifi_on_scan !== undefined ? (patch.auto_wifi_on_scan ? 1 : 0) : current.auto_wifi_on_scan,
        auto_wifi_policy_id: patch.auto_wifi_policy_id !== undefined ? Number(patch.auto_wifi_policy_id) : current.auto_wifi_policy_id
      };
      db.prepare(`
        UPDATE settings SET
          hotel_name = ?, tagline = ?, currency = ?, ordering_enabled = ?,
          wifi_default_policy_id = ?, mikrotik_mode = ?, mikrotik_url = ?,
          mikrotik_user = ?, mikrotik_pass = ?, mikrotik_hotspot = ?,
          walled_garden_hosts = ?, integration_webhook_url = ?, integration_api_key = ?,
          hotspot_ssid = ?, hotspot_password = ?, auto_wifi_on_scan = ?, auto_wifi_policy_id = ?,
          updated_at = datetime('now')
        WHERE id = 1
      `).run(
        next.hotel_name, next.tagline, next.currency, next.ordering_enabled,
        next.wifi_default_policy_id, next.mikrotik_mode, next.mikrotik_url,
        next.mikrotik_user, next.mikrotik_pass, next.mikrotik_hotspot,
        next.walled_garden_hosts, next.integration_webhook_url, next.integration_api_key,
        next.hotspot_ssid, next.hotspot_password, next.auto_wifi_on_scan, next.auto_wifi_policy_id
      );
      return this.getSettings();
    },

    getAdminByUsername(username) {
      return db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username);
    },

    updateAdminPassword(username, newPassword) {
      db.prepare('UPDATE admin_users SET password_hash = ? WHERE username = ?').run(hashPassword(newPassword), username);
    },

    listCategories(onlyActive = false) {
      if (onlyActive) {
        return db.prepare('SELECT * FROM categories WHERE active = 1 ORDER BY sort_order ASC, id ASC').all();
      }
      return db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, id ASC').all();
    },

    createCategory({ name, description = '', sort_order = 0, active = 1 }) {
      const res = db.prepare('INSERT INTO categories (name, description, sort_order, active) VALUES (?, ?, ?, ?)').run(
        String(name).trim(),
        String(description || '').trim(),
        Number(sort_order) || 0,
        active ? 1 : 0
      );
      return db.prepare('SELECT * FROM categories WHERE id = ?').get(res.lastInsertRowid);
    },

    updateCategory(id, patch) {
      const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
      if (!existing) return null;
      db.prepare('UPDATE categories SET name = ?, description = ?, sort_order = ?, active = ? WHERE id = ?').run(
        patch.name !== undefined ? String(patch.name).trim() : existing.name,
        patch.description !== undefined ? String(patch.description).trim() : existing.description,
        patch.sort_order !== undefined ? Number(patch.sort_order) : existing.sort_order,
        patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active,
        id
      );
      return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    },

    deleteCategory(id) {
      const res = db.prepare('DELETE FROM categories WHERE id = ?').run(id);
      return res.changes > 0;
    },

    listMenuItems(onlyAvailable = false) {
      if (onlyAvailable) {
        return db.prepare(`
          SELECT m.*, c.name AS category_name
          FROM menu_items m
          JOIN categories c ON c.id = m.category_id
          WHERE c.active = 1 AND m.available = 1
          ORDER BY c.sort_order ASC, m.sort_order ASC, m.id ASC
        `).all();
      }
      return db.prepare(`
        SELECT m.*, c.name AS category_name
        FROM menu_items m
        JOIN categories c ON c.id = m.category_id
        ORDER BY c.sort_order ASC, m.sort_order ASC, m.id ASC
      `).all();
    },

    getMenuItem(id) {
      return db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
    },

    createMenuItem(input) {
      const res = db.prepare(`
        INSERT INTO menu_items (
          category_id, name, description, price_cents, image_url,
          dietary_tags, prep_time_min, available, featured, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        Number(input.category_id),
        String(input.name).trim(),
        String(input.description || '').trim(),
        Math.max(0, Math.round(Number(input.price_cents) || 0)),
        String(input.image_url || '/assets/food/breakfast.svg').trim(),
        String(input.dietary_tags || '').trim(),
        Math.max(1, Number(input.prep_time_min) || 15),
        input.available !== undefined ? (input.available ? 1 : 0) : 1,
        input.featured ? 1 : 0,
        Number(input.sort_order) || 0
      );
      return this.getMenuItem(res.lastInsertRowid);
    },

    updateMenuItem(id, patch) {
      const existing = this.getMenuItem(id);
      if (!existing) return null;
      db.prepare(`
        UPDATE menu_items SET
          category_id = ?, name = ?, description = ?, price_cents = ?,
          image_url = ?, dietary_tags = ?, prep_time_min = ?,
          available = ?, featured = ?, sort_order = ?
        WHERE id = ?
      `).run(
        patch.category_id !== undefined ? Number(patch.category_id) : existing.category_id,
        patch.name !== undefined ? String(patch.name).trim() : existing.name,
        patch.description !== undefined ? String(patch.description).trim() : existing.description,
        patch.price_cents !== undefined ? Math.max(0, Math.round(Number(patch.price_cents))) : existing.price_cents,
        patch.image_url !== undefined ? String(patch.image_url).trim() : existing.image_url,
        patch.dietary_tags !== undefined ? String(patch.dietary_tags).trim() : existing.dietary_tags,
        patch.prep_time_min !== undefined ? Math.max(1, Number(patch.prep_time_min)) : existing.prep_time_min,
        patch.available !== undefined ? (patch.available ? 1 : 0) : existing.available,
        patch.featured !== undefined ? (patch.featured ? 1 : 0) : existing.featured,
        patch.sort_order !== undefined ? Number(patch.sort_order) : existing.sort_order,
        id
      );
      return this.getMenuItem(id);
    },

    deleteMenuItem(id) {
      return db.prepare('DELETE FROM menu_items WHERE id = ?').run(id).changes > 0;
    },

    listZones() {
      return db.prepare('SELECT * FROM zones ORDER BY zone_type ASC, name ASC').all();
    },

    getZoneByCode(code) {
      if (!code) return null;
      return db.prepare('SELECT * FROM zones WHERE code = ? AND active = 1').get(String(code).toLowerCase());
    },

    createZone({ code, name, zone_type = 'table' }) {
      const cleanCode = String(code || name)
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-|-$/g, '');
      const res = db.prepare('INSERT INTO zones (code, name, zone_type, active) VALUES (?, ?, ?, 1)').run(
        cleanCode,
        String(name).trim(),
        ['table', 'room', 'area'].includes(zone_type) ? zone_type : 'table'
      );
      return db.prepare('SELECT * FROM zones WHERE id = ?').get(res.lastInsertRowid);
    },

    deleteZone(id) {
      return db.prepare('DELETE FROM zones WHERE id = ?').run(id).changes > 0;
    },

    createOrder({ zoneCode, guestName = '', guestNote = '', items }) {
      const zone = this.getZoneByCode(zoneCode);
      const cleanItems = [];
      let totalCents = 0;

      for (const reqItem of items) {
        const dbItem = this.getMenuItem(Number(reqItem.id));
        if (!dbItem || !dbItem.available) continue;
        const qty = Math.min(50, Math.max(1, Math.round(Number(reqItem.qty) || 1)));
        const lineTotal = dbItem.price_cents * qty;
        totalCents += lineTotal;
        cleanItems.push({
          id: dbItem.id,
          name: dbItem.name,
          qty,
          unit_price_cents: dbItem.price_cents,
          line_total_cents: lineTotal
        });
      }

      if (cleanItems.length === 0) {
        throw Object.assign(new Error('No valid available menu items in order'), { statusCode: 400 });
      }

      const orderRef = 'ORD-' + crypto.randomBytes(3).toString('hex').toUpperCase();
      const res = db.prepare(`
        INSERT INTO orders (order_ref, zone_id, zone_code, zone_name, guest_name, guest_note, items_json, total_cents, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
      `).run(
        orderRef,
        zone ? zone.id : null,
        zone ? zone.code : (zoneCode || 'general'),
        zone ? zone.name : (zoneCode || 'Walk-in Guest'),
        String(guestName || '').trim().slice(0, 80),
        String(guestNote || '').trim().slice(0, 240),
        JSON.stringify(cleanItems),
        totalCents
      );

      this.trackEvent('order_submit', zone ? zone.code : (zoneCode || ''), null, { order_ref: orderRef, total_cents: totalCents });
      return db.prepare('SELECT * FROM orders WHERE id = ?').get(res.lastInsertRowid);
    },

    listOrders(limit = 50) {
      return db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT ?').all(limit).map((o) => ({
        ...o,
        items: JSON.parse(o.items_json)
      }));
    },

    updateOrderStatus(id, status) {
      const allowed = ['pending', 'preparing', 'ready', 'delivered', 'cancelled'];
      if (!allowed.includes(status)) return null;
      db.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, id);
      const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      return row ? { ...row, items: JSON.parse(row.items_json) } : null;
    },

    listWifiPolicies() {
      return db.prepare('SELECT * FROM wifi_policies ORDER BY id ASC').all();
    },

    getWifiPolicy(id) {
      return db.prepare('SELECT * FROM wifi_policies WHERE id = ?').get(id);
    },

    createWifiPolicy(input) {
      const res = db.prepare(`
        INSERT INTO wifi_policies (name, description, duration_minutes, down_kbps, up_kbps, data_limit_mb, max_devices, auth_mode, active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
      `).run(
        String(input.name).trim(),
        String(input.description || '').trim(),
        Math.max(15, Number(input.duration_minutes) || 240),
        Math.max(512, Number(input.down_kbps) || 15000),
        Math.max(256, Number(input.up_kbps) || 5000),
        Math.max(0, Number(input.data_limit_mb) || 0),
        Math.max(1, Number(input.max_devices) || 2),
        input.auth_mode || 'voucher'
      );
      return this.getWifiPolicy(res.lastInsertRowid);
    },

    updateWifiPolicy(id, patch) {
      const cur = this.getWifiPolicy(id);
      if (!cur) return null;
      db.prepare(`
        UPDATE wifi_policies SET
          name = ?, description = ?, duration_minutes = ?, down_kbps = ?,
          up_kbps = ?, data_limit_mb = ?, max_devices = ?, auth_mode = ?, active = ?
        WHERE id = ?
      `).run(
        patch.name ?? cur.name,
        patch.description ?? cur.description,
        patch.duration_minutes !== undefined ? Number(patch.duration_minutes) : cur.duration_minutes,
        patch.down_kbps !== undefined ? Number(patch.down_kbps) : cur.down_kbps,
        patch.up_kbps !== undefined ? Number(patch.up_kbps) : cur.up_kbps,
        patch.data_limit_mb !== undefined ? Number(patch.data_limit_mb) : cur.data_limit_mb,
        patch.max_devices !== undefined ? Number(patch.max_devices) : cur.max_devices,
        patch.auth_mode ?? cur.auth_mode,
        patch.active !== undefined ? (patch.active ? 1 : 0) : cur.active,
        id
      );
      return this.getWifiPolicy(id);
    },

    listVouchers() {
      return db.prepare(`
        SELECT v.*, p.name AS policy_name
        FROM wifi_vouchers v
        JOIN wifi_policies p ON p.id = v.policy_id
        ORDER BY v.id DESC
      `).all();
    },

    createVoucher({ code, policy_id, room_number = '', guest_lastname = '', max_uses = 1 }) {
      const cleanCode = (code || ('HTL-' + crypto.randomBytes(3).toString('hex'))).toUpperCase().trim();
      const res = db.prepare(`
        INSERT INTO wifi_vouchers (code, policy_id, room_number, guest_lastname, max_uses, active)
        VALUES (?, ?, ?, ?, ?, 1)
      `).run(
        cleanCode,
        Number(policy_id),
        String(room_number || '').trim(),
        String(guest_lastname || '').trim(),
        Math.max(1, Number(max_uses) || 1)
      );
      return db.prepare('SELECT * FROM wifi_vouchers WHERE id = ?').get(res.lastInsertRowid);
    },

    deleteVoucher(id) {
      return db.prepare('DELETE FROM wifi_vouchers WHERE id = ?').run(id).changes > 0;
    },

    findVoucher(code) {
      return db.prepare('SELECT * FROM wifi_vouchers WHERE UPPER(code) = UPPER(?) AND active = 1').get(String(code || '').trim());
    },

    findRoomPass(roomNumber, guestLastname) {
      return db.prepare(`
        SELECT * FROM wifi_vouchers
        WHERE active = 1 AND room_number != ''
          AND LOWER(room_number) = LOWER(?)
          AND LOWER(guest_lastname) = LOWER(?)
      `).get(String(roomNumber || '').trim(), String(guestLastname || '').trim());
    },

    consumeVoucher(id) {
      db.prepare('UPDATE wifi_vouchers SET uses_count = uses_count + 1 WHERE id = ?').run(id);
    },

    createWifiSession(input) {
      const token = crypto.randomBytes(16).toString('hex');
      const expiresAt = new Date(Date.now() + input.duration_minutes * 60 * 1000).toISOString();
      const res = db.prepare(`
        INSERT INTO wifi_sessions (
          session_token, full_name, contact, room_number, auth_method,
          voucher_code, mac_address, ip_address, policy_id,
          router_username, router_mode, status, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
      `).run(
        token,
        input.full_name || '',
        input.contact || '',
        input.room_number || '',
        input.auth_method,
        input.voucher_code || '',
        input.mac_address || '',
        input.ip_address || '',
        input.policy_id,
        input.router_username || '',
        input.router_mode || 'simulation',
        expiresAt
      );
      return this.getWifiSessionById(res.lastInsertRowid);
    },

    getWifiSessionById(id) {
      return db.prepare(`
        SELECT s.*, p.name AS policy_name, p.down_kbps, p.up_kbps, p.duration_minutes, p.data_limit_mb
        FROM wifi_sessions s
        JOIN wifi_policies p ON p.id = s.policy_id
        WHERE s.id = ?
      `).get(id);
    },

    getWifiSessionByToken(token) {
      if (!token) return null;
      return db.prepare(`
        SELECT s.*, p.name AS policy_name, p.down_kbps, p.up_kbps, p.duration_minutes, p.data_limit_mb
        FROM wifi_sessions s
        JOIN wifi_policies p ON p.id = s.policy_id
        WHERE s.session_token = ? AND s.status = 'active' AND s.expires_at > ?
      `).get(token, new Date().toISOString());
    },

    getLatestSessionByTokenOrIp({ token = '', ip = '' }) {
      const cleanIp = String(ip || '').replace(/^::ffff:/, '');
      if (token) {
        const byTok = db.prepare(`
          SELECT s.*, p.name AS policy_name, p.down_kbps, p.up_kbps, p.duration_minutes, p.data_limit_mb
          FROM wifi_sessions s
          JOIN wifi_policies p ON p.id = s.policy_id
          WHERE s.session_token = ?
          ORDER BY s.id DESC LIMIT 1
        `).get(token);
        if (byTok) return byTok;
      }
      if (cleanIp) {
        return db.prepare(`
          SELECT s.*, p.name AS policy_name, p.down_kbps, p.up_kbps, p.duration_minutes, p.data_limit_mb
          FROM wifi_sessions s
          JOIN wifi_policies p ON p.id = s.policy_id
          WHERE REPLACE(s.ip_address, '::ffff:', '') = ?
          ORDER BY s.id DESC LIMIT 1
        `).get(cleanIp);
      }
      return null;
    },

    recordSessionBytes(sessionId, deltaBytes) {
      const delta = Math.max(0, Math.round(Number(deltaBytes) || 0));
      if (delta > 0) {
        db.prepare('UPDATE wifi_sessions SET bytes_used = bytes_used + ? WHERE id = ?').run(delta, sessionId);
      }
      const sess = this.getWifiSessionById(sessionId);
      if (!sess) return null;
      if (sess.status === 'active' && sess.data_limit_mb > 0) {
        const limitBytes = sess.data_limit_mb * 1024 * 1024;
        if (sess.bytes_used >= limitBytes) {
          db.prepare("UPDATE wifi_sessions SET status = 'quota_exceeded' WHERE id = ?").run(sessionId);
          return this.getWifiSessionById(sessionId);
        }
      }
      return sess;
    },

    listWifiSessions(limit = 50) {
      return db.prepare(`
        SELECT s.*, p.name AS policy_name, p.down_kbps, p.up_kbps, p.data_limit_mb
        FROM wifi_sessions s
        JOIN wifi_policies p ON p.id = s.policy_id
        ORDER BY s.id DESC LIMIT ?
      `).all(limit);
    },

    revokeWifiSession(id) {
      db.prepare("UPDATE wifi_sessions SET status = 'revoked' WHERE id = ?").run(id);
      return this.getWifiSessionById(id);
    },

    resetWifiSessionQuota(id) {
      db.prepare("UPDATE wifi_sessions SET bytes_used = 0, status = 'active' WHERE id = ?").run(id);
      return this.getWifiSessionById(id);
    },

    deleteWifiPolicy(id) {
      return db.prepare('DELETE FROM wifi_policies WHERE id = ?').run(id).changes > 0;
    },

    trackEvent(eventType, zoneCode = '', itemId = null, meta = {}) {
      db.prepare('INSERT INTO analytics_events (event_type, zone_code, item_id, meta_json) VALUES (?, ?, ?, ?)').run(
        eventType,
        String(zoneCode || ''),
        itemId ? Number(itemId) : null,
        JSON.stringify(meta)
      );
    },

    getStats() {
      const counts = db.prepare(`
        SELECT
          (SELECT COUNT(*) FROM menu_items WHERE available = 1) AS active_items,
          (SELECT COUNT(*) FROM menu_items) AS total_items,
          (SELECT COUNT(*) FROM categories WHERE active = 1) AS active_categories,
          (SELECT COUNT(*) FROM zones WHERE active = 1) AS active_zones,
          (SELECT COUNT(*) FROM orders) AS total_orders,
          (SELECT COUNT(*) FROM orders WHERE status IN ('pending','preparing')) AS open_orders,
          (SELECT COALESCE(SUM(total_cents), 0) FROM orders WHERE status != 'cancelled') AS total_revenue_cents,
          (SELECT COUNT(*) FROM wifi_sessions WHERE status = 'active' AND expires_at > ?) AS active_wifi_sessions,
          (SELECT COUNT(*) FROM wifi_sessions) AS total_wifi_sessions,
          (SELECT COUNT(*) FROM analytics_events WHERE event_type = 'menu_view') AS menu_views,
          (SELECT COUNT(*) FROM analytics_events WHERE event_type = 'qr_scan') AS qr_scans,
          (SELECT COUNT(*) FROM analytics_events WHERE event_type = 'wifi_portal_view') AS wifi_portal_views
      `).get(new Date().toISOString());

      const topZones = db.prepare(`
        SELECT zone_code, COUNT(*) AS hits
        FROM analytics_events
        WHERE zone_code != ''
        GROUP BY zone_code
        ORDER BY hits DESC
        LIMIT 6
      `).all();

      return { ...counts, top_zones: topZones };
    }
  };
}

module.exports = { createDatabase };
