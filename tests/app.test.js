const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { createApp } = require('../server');
const { generateQrMatrix, generateQrSvg } = require('../src/qr');
const { computeMikrotikChapResponse, buildRouterOsSetupScript, buildMikrotikLoginHtml } = require('../src/captive-portal');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-portal-test-'));
}

async function startTestApp() {
  const tmpDir = makeTempDir();
  const app = createApp({
    port: 0,
    host: '127.0.0.1',
    dataDir: path.join(tmpDir, 'data'),
    uploadDir: path.join(tmpDir, 'uploads'),
    dbPath: path.join(tmpDir, 'data', 'test.db')
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    app,
    baseUrl,
    cleanup: async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

test('QR generator builds valid finder patterns and crisp SVG', () => {
  const url = 'http://192.168.88.10:3100/m/pool-cabana-2';
  const { size, matrix } = generateQrMatrix(url);
  assert.ok(size >= 25 && size % 4 === 1);
  // Check top-left 7x7 finder outer ring
  for (let i = 0; i < 7; i++) {
    assert.equal(matrix[0][i], 1);
    assert.equal(matrix[6][i], 1);
    assert.equal(matrix[i][0], 1);
    assert.equal(matrix[i][6], 1);
  }
  // Check top-left 3x3 finder center
  for (let r = 2; r <= 4; r++) {
    for (let c = 2; c <= 4; c++) {
      assert.equal(matrix[r][c], 1);
    }
  }
  const svg = generateQrSvg(url, { sizePx: 200 });
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('<path d="M'));
  assert.ok(svg.endsWith('</svg>'));
});

test('MikroTik CHAP MD5, RouterOS walled-garden script, and login.html redirect', () => {
  const chapHex = computeMikrotikChapResponse('\\x01', 'secret123', '\\xaa\\xbb');
  const expected = crypto.createHash('md5').update(Buffer.concat([Buffer.from([0x01]), Buffer.from('secret123'), Buffer.from([0xaa, 0xbb])])).digest('hex');
  assert.equal(chapHex, expected);

  const script = buildRouterOsSetupScript({
    hotel_name: 'Test Hotel',
    walled_garden_hosts: 'menu.hotel.local',
    mikrotik_hotspot: 'hotspot1',
    mikrotik_user: 'portal-api'
  }, 'http://192.168.88.10:3100');
  assert.ok(script.includes('/ip hotspot walled-garden'));
  assert.ok(script.includes('dst-address=192.168.88.10'));

  const loginHtml = buildMikrotikLoginHtml('http://192.168.88.10:3100');
  assert.ok(loginHtml.includes('$(mac)'));
  assert.ok(loginHtml.includes('$(chap-challenge)'));
  assert.ok(loginHtml.includes('http://192.168.88.10:3100/wifi'));
});

test('Guest Menu, Zone QR scan, Food Order, and Captive Wi-Fi end-to-end flow', async () => {
  const { baseUrl, cleanup } = await startTestApp();
  try {
    // 1. Captive OS check redirects unauthenticated guest to /wifi preserving MikroTik params
    const cnaRes = await fetch(`${baseUrl}/generate_204?mac=AA:BB:CC:11:22:33&ip=192.168.88.55`, { redirect: 'manual' });
    assert.equal(cnaRes.status, 302);
    assert.equal(cnaRes.headers.get('location'), '/wifi?mac=AA:BB:CC:11:22:33&ip=192.168.88.55');

    // 2. Menu loads fast via SSR with zone badge and Wi-Fi portal link (works without internet)
    const menuRes = await fetch(`${baseUrl}/m/pool-cabana-2`);
    assert.equal(menuRes.status, 200);
    const menuHtml = await menuRes.text();
    assert.ok(menuHtml.includes('Poolside Cabana 02'));
    assert.ok(menuHtml.includes('Truffle Brioche Eggs'));
    assert.ok(menuHtml.includes('Guest Wi-Fi Portal'));

    // 3. JSON Menu API & Food Ordering
    const apiMenu = await (await fetch(`${baseUrl}/api/menu`)).json();
    assert.ok(apiMenu.items.length >= 10);
    const firstItem = apiMenu.items[0];
    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        zone_code: 'pool-cabana-2',
        guest_name: 'Maya',
        guest_note: 'Extra napkins',
        items: [{ id: firstItem.id, qty: 2 }]
      })
    });
    assert.equal(orderRes.status, 201);
    const { order } = await orderRes.json();
    assert.equal(order.total_cents, firstItem.price_cents * 2);
    assert.equal(order.zone_code, 'pool-cabana-2');

    // 4. Wi-Fi Portal Page renders prominent menu CTA
    const wifiRes = await fetch(`${baseUrl}/wifi?mac=AA:BB:CC:11:22:33&ip=192.168.88.55`);
    assert.equal(wifiRes.status, 200);
    const wifiHtml = await wifiRes.text();
    assert.ok(wifiHtml.includes('Browse Digital Food &amp; Drinks Menu'));

    // 5. Wi-Fi Auth via Invalid Voucher returns 401
    const badVoucherRes = await fetch(`${baseUrl}/api/wifi/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_method: 'voucher', voucher_code: 'NOPE-999' })
    });
    assert.equal(badVoucherRes.status, 401);

    // 6. Wi-Fi Auth via Quick Registration succeeds and grants session cookie
    const authRes = await fetch(`${baseUrl}/api/wifi/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        auth_method: 'registration',
        full_name: 'Maya Lin',
        contact: 'maya@example.com',
        mac: 'AA:BB:CC:11:22:33',
        ip: '192.168.88.55'
      })
    });
    assert.equal(authRes.status, 200);
    const authData = await authRes.json();
    assert.equal(authData.session.status, 'active');
    const setCookie = authRes.headers.get('set-cookie');
    assert.ok(setCookie.includes('wifi_session='));

    // 7. Authenticated OS CNA check now returns 204
    const cnaAuthed = await fetch(`${baseUrl}/generate_204`, {
      redirect: 'manual',
      headers: { Cookie: setCookie.split(';')[0] }
    });
    assert.equal(cnaAuthed.status, 204);

    // 8. Room pass auth works for seeded guest Room 301 / Alvarez
    const roomAuth = await fetch(`${baseUrl}/api/wifi/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_method: 'room', room_number: '301', guest_lastname: 'Alvarez' })
    });
    assert.equal(roomAuth.status, 200);
  } finally {
    await cleanup();
  }
});

test('Admin authentication, CRUD, QR download, multipart image upload, and PMS Integration API', async () => {
  const { baseUrl, cleanup } = await startTestApp();
  try {
    // 1. Admin API rejects unauthenticated requests
    const unauth = await fetch(`${baseUrl}/api/admin/bootstrap`);
    assert.equal(unauth.status, 401);

    // 2. Admin login
    const loginRes = await fetch(`${baseUrl}/admin/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=admin&password=hotel2026'
    });
    assert.equal(loginRes.status, 302);
    const adminCookie = loginRes.headers.get('set-cookie').split(';')[0];
    assert.ok(adminCookie.startsWith('admin_session='));

    // 3. Bootstrap loads full state
    const bootRes = await fetch(`${baseUrl}/api/admin/bootstrap`, { headers: { Cookie: adminCookie } });
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.ok(boot.categories.length >= 5);
    assert.ok(boot.zones.length >= 6);
    assert.ok(boot.zones[0].qr_svg.includes('<svg'));

    // 4. Create category + menu item + upload SVG image
    const catRes = await fetch(`${baseUrl}/api/admin/categories`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Late Night Bites', sort_order: 9 })
    });
    assert.equal(catRes.status, 201);
    const { category } = await catRes.json();

    const fd = new FormData();
    fd.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'], { type: 'image/svg+xml' }), 'snack.svg');
    const upRes = await fetch(`${baseUrl}/api/admin/upload`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: fd
    });
    assert.equal(upRes.status, 201);
    const { url: imgUrl } = await upRes.json();
    assert.ok(imgUrl.startsWith('/uploads/'));

    const itemRes = await fetch(`${baseUrl}/api/admin/items`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category_id: category.id,
        name: 'Midnight Truffle Fries',
        description: 'Crispy shoestring fries with parmesan.',
        price_cents: 1200,
        image_url: imgUrl
      })
    });
    assert.equal(itemRes.status, 201);

    // 5. Create Zone & download QR SVG
    const zoneRes = await fetch(`${baseUrl}/api/admin/zones`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Spa Terrace 01', zone_type: 'area' })
    });
    assert.equal(zoneRes.status, 201);
    const { zone } = await zoneRes.json();
    const qrRes = await fetch(`${baseUrl}/api/admin/zones/${zone.id}/qr.svg`, { headers: { Cookie: adminCookie } });
    assert.equal(qrRes.status, 200);
    assert.equal(qrRes.headers.get('content-type'), 'image/svg+xml');
    assert.ok((await qrRes.text()).includes('<svg'));

    // 6. PMS Integration API authenticated via X-Portal-Key
    const apiKey = boot.settings.integration_api_key;
    const pmsVoucherRes = await fetch(`${baseUrl}/api/integration/vouchers`, {
      method: 'POST',
      headers: { 'X-Portal-Key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ room_number: '601', guest_lastname: 'Sato' })
    });
    assert.equal(pmsVoucherRes.status, 201);
    const { voucher } = await pmsVoucherRes.json();
    assert.equal(voucher.room_number, '601');

    // Verify guest can immediately use PMS-issued room pass
    const pmsRoomAuth = await fetch(`${baseUrl}/api/wifi/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_method: 'room', room_number: '601', guest_lastname: 'Sato' })
    });
    assert.equal(pmsRoomAuth.status, 200);
  } finally {
    await cleanup();
  }
});

test('Built-in Hotspot Gateway enforces speed limit, MB quota cutoff, and keeps Walled Garden /menu open', async () => {
  const { app, baseUrl, cleanup } = await startTestApp();
  await new Promise((resolve) => app.proxyServer.listen(0, '127.0.0.1', resolve));
  const proxyPort = app.proxyServer.address().port;

  try {
    // 1. Before auth: internet check is blocked with captive redirect
    const preCheck = await fetch(`${baseUrl}/api/hotspot/internet-check`);
    assert.equal(preCheck.status, 403);
    const preBody = await preCheck.json();
    assert.equal(preBody.captive_redirect, '/wifi');

    // 2. Proxy request before auth to external URL redirects to /wifi
    const http = require('node:http');
    const proxyBlockedRes = await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: proxyPort,
        method: 'GET',
        path: 'http://example.com/'
      }, resolve);
      req.on('error', reject);
      req.end();
    });
    assert.equal(proxyBlockedRes.statusCode, 302);
    assert.ok(proxyBlockedRes.headers.location.includes('/wifi'));

    // 3. Create 1 MB capped policy at 4000 kbps & voucher
    const policy = app.repo.createWifiPolicy({
      name: 'Strict 1MB Cap',
      duration_minutes: 60,
      down_kbps: 4000,
      up_kbps: 2000,
      data_limit_mb: 1
    });
    app.repo.createVoucher({ code: 'CAP1MB', policy_id: policy.id, max_uses: 5 });

    // 4. Authenticate using CAP1MB
    const authRes = await fetch(`${baseUrl}/api/wifi/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_method: 'voucher', voucher_code: 'CAP1MB', ip: '127.0.0.1' })
    });
    assert.equal(authRes.status, 200);
    const cookie = authRes.headers.get('set-cookie').split(';')[0];

    // 5. Internet check is now allowed with 1.00 MB remaining
    const okCheck = await fetch(`${baseUrl}/api/hotspot/internet-check`, { headers: { Cookie: cookie } });
    assert.equal(okCheck.status, 200);
    const okData = await okCheck.json();
    assert.equal(okData.down_kbps, 4000);
    assert.equal(Math.round(okData.remaining_mb), 1);

    // 6. Stream 1200 KB (> 1 MB cap): stream cuts off at 1 MB and marks session quota_exceeded
    let receivedBytes = 0;
    try {
      const streamRes = await fetch(`${baseUrl}/api/hotspot/stream-test?kb=1200`, { headers: { Cookie: cookie } });
      const reader = streamRes.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        receivedBytes += value.byteLength;
      }
    } catch {
      // Expected premature stream termination once 1 MB limit is hit
    }
    assert.ok(receivedBytes <= 1024 * 1024 + 16384);

    // 7. Subsequent internet check is now blocked with quota_exceeded
    const postCheck = await fetch(`${baseUrl}/api/hotspot/internet-check`, { headers: { Cookie: cookie } });
    assert.equal(postCheck.status, 403);
    const postData = await postCheck.json();
    assert.equal(postData.reason, 'quota_exceeded');

    // 8. Walled Garden /menu remains accessible even when quota is exhausted!
    const menuRes = await fetch(`${baseUrl}/menu`, { headers: { Cookie: cookie } });
    assert.equal(menuRes.status, 200);
  } finally {
    await cleanup();
  }
});

test('Scanning Table QR (/m/:zone) automatically activates Hotspot access and builds Wi-Fi Auto-Join QR', async () => {
  const { app, baseUrl, cleanup } = await startTestApp();
  try {
    const { buildWifiQrPayload } = require('../src/windows-hotspot');
    assert.equal(buildWifiQrPayload({ ssid: 'Hotel-WiFi', password: '' }), 'WIFI:T:nopass;S:Hotel-WiFi;;');
    assert.equal(buildWifiQrPayload({ ssid: 'Hotel-WiFi', password: 'pass1234' }), 'WIFI:T:WPA;S:Hotel-WiFi;P:pass1234;;');

    // Guest has no internet access initially
    const before = await fetch(`${baseUrl}/api/hotspot/internet-check`);
    assert.equal(before.status, 403);

    // Guest scans table QR /m/table-01 -> auto-grants hotspot session & sets cookie
    const scanRes = await fetch(`${baseUrl}/m/table-01`);
    assert.equal(scanRes.status, 200);
    const scanHtml = await scanRes.text();
    assert.ok(scanHtml.includes('Hotspot Unlocked'));
    const cookie = scanRes.headers.get('set-cookie').split(';')[0];
    assert.ok(cookie.startsWith('wifi_session='));

    // Immediately after scanning, internet access is unlocked under the policy
    const after = await fetch(`${baseUrl}/api/hotspot/internet-check`, { headers: { Cookie: cookie } });
    assert.equal(after.status, 200);

    // If session is revoked, scanning /m/table-01 again does NOT bypass revocation, yet still shows menu!
    const sessions = app.repo.listWifiSessions(5);
    app.repo.revokeWifiSession(sessions[0].id);
    const rescan = await fetch(`${baseUrl}/m/table-01`, { headers: { Cookie: cookie } });
    assert.equal(rescan.status, 200);
    const afterRevoke = await fetch(`${baseUrl}/api/hotspot/internet-check`, { headers: { Cookie: cookie } });
    assert.equal(afterRevoke.status, 403);
  } finally {
    await cleanup();
  }
});
