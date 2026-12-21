const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const { loadConfig } = require('./src/config');
const { createDatabase } = require('./src/db');
const { verifyPassword, signToken, verifyToken, parseCookies } = require('./src/auth');
const { generateQrSvg } = require('./src/qr');
const { CaptivePortalAdapter, buildRouterOsSetupScript, buildMikrotikLoginHtml } = require('./src/captive-portal');
const {
  ThrottleStream,
  createHotspotProxy,
  resolveSessionStatus,
  getLocalLanAddresses,
  normalizeIp
} = require('./src/hotspot-gateway');
const { buildWifiQrPayload, getWindowsHotspotStatus, setWindowsHotspotEnabled } = require('./src/windows-hotspot');
const { PmsBridge } = require('./src/pms-bridge');
const { readJsonBody, readFormOrJsonBody, readMultipartFile } = require('./src/multipart');
const {
  renderMenuPage,
  renderWifiPortalPage,
  renderAdminLoginPage,
  renderAdminDashboardPage,
  renderPrintableQrSheet,
  renderHotspotLabPage
} = require('./src/templates');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt']);

function getOrigin(req) {
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3100';
  return `${proto}://${host}`;
}

function sendBody(req, res, statusCode, body, contentType, extraHeaders = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  const acceptEnc = req.headers['accept-encoding'] || '';
  const shouldCompress = buf.length > 512 && acceptEnc.includes('gzip') && (
    contentType.startsWith('text/') ||
    contentType.includes('json') ||
    contentType.includes('javascript') ||
    contentType.includes('svg')
  );

  const headers = {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  };

  if (shouldCompress) {
    const gz = zlib.gzipSync(buf, { level: 6 });
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
    headers['Content-Length'] = gz.length;
    res.writeHead(statusCode, headers);
    res.end(gz);
  } else {
    headers['Content-Length'] = buf.length;
    res.writeHead(statusCode, headers);
    res.end(buf);
  }
}

function sendJson(req, res, statusCode, data, extraHeaders = {}) {
  sendBody(req, res, statusCode, JSON.stringify(data), 'application/json; charset=utf-8', {
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
}

function redirect(res, location, statusCode = 302, extraHeaders = {}) {
  res.writeHead(statusCode, { Location: location, ...extraHeaders });
  res.end();
}

function serveStaticFile(req, res, rootDir, relPath, cacheControl) {
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(rootDir, safePath);
  if (!fullPath.startsWith(rootDir)) {
    sendJson(req, res, 403, { error: 'Forbidden' });
    return true;
  }
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return false;
  }
  const ext = path.extname(fullPath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const buf = fs.readFileSync(fullPath);
  const etag = '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"';

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl });
    res.end();
    return true;
  }

  const acceptEnc = req.headers['accept-encoding'] || '';
  if (COMPRESSIBLE.has(ext) && buf.length > 512 && acceptEnc.includes('gzip')) {
    const gz = zlib.gzipSync(buf, { level: 6 });
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Encoding': 'gzip',
      'Vary': 'Accept-Encoding',
      'Content-Length': gz.length,
      ETag: etag,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(gz);
  } else {
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': buf.length,
      ETag: etag,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(buf);
  }
  return true;
}

function createApp(configOverrides = {}) {
  const config = loadConfig(configOverrides);
  const repo = createDatabase(config);
  const captiveAdapter = new CaptivePortalAdapter(repo);
  const pmsBridge = new PmsBridge(() => repo.getSettings());
  let server;
  const hotspotGateway = createHotspotProxy({
    repo,
    portalPort: config.port,
    getPortalPort: () => (server && server.address() && server.address().port) || config.port
  });

  function getAdminSession(req) {
    const cookies = parseCookies(req.headers.cookie);
    if (!cookies.admin_session) return null;
    return verifyToken(cookies.admin_session, config.sessionSecret);
  }

  function requireAdminApi(req, res) {
    const session = getAdminSession(req);
    if (!session) {
      sendJson(req, res, 401, { error: 'Admin authentication required' });
      return null;
    }
    return session;
  }

  function requireIntegrationAuth(req, res) {
    const settings = repo.getSettings();
    const key = req.headers['x-portal-key'];
    if (key && settings.integration_api_key && key === settings.integration_api_key) {
      return true;
    }
    if (getAdminSession(req)) return true;
    sendJson(req, res, 401, { error: 'Valid X-Portal-Key or admin session required' });
    return false;
  }

  function extractMikrotikParams(urlObj) {
    const q = urlObj.searchParams;
    return {
      mac: q.get('mac') || '',
      ip: q.get('ip') || '',
      username: q.get('username') || '',
      linkLogin: q.get('link-login') || q.get('link_login') || '',
      linkLoginOnly: q.get('link-login-only') || q.get('link_login_only') || '',
      linkOrig: q.get('link-orig') || q.get('link_orig') || '',
      chapId: q.get('chap-id') || q.get('chap_id') || '',
      chapChallenge: q.get('chap-challenge') || q.get('chap_challenge') || '',
      error: q.get('error') || ''
    };
  }

  server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, getOrigin(req));
    const pathname = urlObj.pathname;
    const method = req.method.toUpperCase();

    try {
      // 1. Health Check
      if (method === 'GET' && pathname === '/health') {
        return sendJson(req, res, 200, { ok: true, module: 'hotel-qr-wifi-portal', uptime_s: Math.round(process.uptime()) });
      }

      // 2. Service Worker & Static Assets
      if (method === 'GET' && pathname === '/sw.js') {
        if (serveStaticFile(req, res, config.publicDir, 'sw.js', 'no-cache')) return;
      }
      if (method === 'GET' && pathname.startsWith('/assets/')) {
        if (serveStaticFile(req, res, config.publicDir, pathname.slice(1), 'public, max-age=86400, stale-while-revalidate=604800')) return;
      }
      if (method === 'GET' && pathname.startsWith('/uploads/')) {
        if (serveStaticFile(req, res, config.uploadDir, pathname.slice('/uploads/'.length), 'public, max-age=604800, immutable')) return;
      }

      // 3. Captive Portal OS Auto-Detection (Android, iOS/macOS, Windows)
      if (
        method === 'GET' &&
        ['/generate_204', '/gen_204', '/hotspot-detect.html', '/library/test/success.html', '/ncsi.txt', '/connecttest.txt', '/redirect'].includes(pathname)
      ) {
        const cookies = parseCookies(req.headers.cookie);
        const active = cookies.wifi_session ? repo.getWifiSessionByToken(cookies.wifi_session) : null;
        if (active) {
          if (pathname.includes('204')) {
            res.writeHead(204);
            return res.end();
          }
          if (pathname === '/ncsi.txt') return sendBody(req, res, 200, 'Microsoft NCSI', 'text/plain; charset=utf-8');
          if (pathname === '/connecttest.txt') return sendBody(req, res, 200, 'Microsoft Connect Test', 'text/plain; charset=utf-8');
          return sendBody(req, res, 200, '<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>', 'text/html; charset=utf-8');
        }
        const qs = urlObj.search || '';
        return redirect(res, `/wifi${qs}`);
      }

      // 4. Root Entry
      if (method === 'GET' && pathname === '/') {
        if (urlObj.searchParams.has('mac') || urlObj.searchParams.has('link-login-only')) {
          return redirect(res, `/wifi${urlObj.search}`);
        }
        return redirect(res, '/menu');
      }

      // 5. Public QR Digital Menu
      if (method === 'GET' && (pathname === '/menu' || pathname.startsWith('/m/'))) {
        const isQrScanRoute = pathname.startsWith('/m/');
        const zoneCode = isQrScanRoute ? decodeURIComponent(pathname.slice(3)).replace(/\/$/, '') : (urlObj.searchParams.get('zone') || '');
        const zone = zoneCode ? repo.getZoneByCode(zoneCode) : null;
        if (isQrScanRoute && zoneCode) {
          repo.trackEvent('qr_scan', zone ? zone.code : zoneCode);
        }
        repo.trackEvent('menu_view', zone ? zone.code : zoneCode);

        const settings = repo.getSettings();
        const cookies = parseCookies(req.headers.cookie);
        const clientIp = normalizeIp(req.socket.remoteAddress);
        let wifiSession = repo.getLatestSessionByTokenOrIp({ token: cookies.wifi_session || '', ip: clientIp });
        const extraHeaders = {
          'Cache-Control': isQrScanRoute ? 'no-store' : 'public, max-age=15, stale-while-revalidate=300'
        };

        // When auto_wifi_on_scan is enabled and guest scans a Table/Area QR without an existing session,
        // automatically activate their hotspot session under the configured policy (speed + MB cap).
        if (isQrScanRoute && settings.auto_wifi_on_scan && !wifiSession) {
          const autoPolicy = repo.getWifiPolicy(settings.auto_wifi_policy_id || settings.wifi_default_policy_id) || repo.listWifiPolicies()[0];
          if (autoPolicy) {
            const granted = await captiveAdapter.authorizeGuest({
              policy: autoPolicy,
              fullName: zone ? `QR Guest (${zone.name})` : `QR Guest (${zoneCode || 'Menu'})`,
              contact: '',
              roomNumber: zone && zone.zone_type === 'room' ? zone.name : '',
              authMethod: 'qr_auto_hotspot',
              voucherCode: '',
              mikrotikContext: { ip: clientIp }
            });
            wifiSession = granted.session;
            extraHeaders['Set-Cookie'] = `wifi_session=${encodeURIComponent(wifiSession.session_token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${autoPolicy.duration_minutes * 60}`;
          }
        }

        const categories = repo.listCategories(true);
        const items = repo.listMenuItems(true);
        const wifiLink = zoneCode ? `/wifi?zone=${encodeURIComponent(zoneCode)}` : '/wifi';
        const html = renderMenuPage({ settings, categories, items, zone, zoneCode, wifiLink, wifiSession });
        return sendBody(req, res, 200, html, 'text/html; charset=utf-8', extraHeaders);
      }

      // 6. Public Guest Wi-Fi Portal
      if (method === 'GET' && pathname === '/wifi') {
        const zoneCode = urlObj.searchParams.get('zone') || '';
        repo.trackEvent('wifi_portal_view', zoneCode);
        const settings = repo.getSettings();
        const policies = repo.listWifiPolicies().filter((p) => p.active);
        const mikrotikParams = extractMikrotikParams(urlObj);
        const cookies = parseCookies(req.headers.cookie);
        const activeSession = cookies.wifi_session ? repo.getWifiSessionByToken(cookies.wifi_session) : null;
        const html = renderWifiPortalPage({ settings, policies, mikrotikParams, activeSession, zoneCode });
        return sendBody(req, res, 200, html, 'text/html; charset=utf-8', {
          'Cache-Control': 'no-store'
        });
      }

      // 7. Public Guest APIs
      if (method === 'GET' && pathname === '/api/menu') {
        const settings = repo.getSettings();
        return sendJson(req, res, 200, {
          hotel_name: settings.hotel_name,
          tagline: settings.tagline,
          currency: settings.currency,
          ordering_enabled: Boolean(settings.ordering_enabled),
          categories: repo.listCategories(true),
          items: repo.listMenuItems(true)
        });
      }

      if (method === 'POST' && pathname === '/api/orders') {
        const settings = repo.getSettings();
        if (!settings.ordering_enabled) {
          return sendJson(req, res, 403, { error: 'Food ordering is currently disabled by hotel admin' });
        }
        const body = await readJsonBody(req);
        if (!Array.isArray(body.items) || body.items.length === 0) {
          return sendJson(req, res, 400, { error: 'Order must contain at least one item' });
        }
        const order = repo.createOrder({
          zoneCode: body.zone_code || 'general',
          guestName: body.guest_name || '',
          guestNote: body.guest_note || '',
          items: body.items
        });
        pmsBridge.emit('order.created', order).catch(() => {});
        return sendJson(req, res, 201, { order });
      }

      if (method === 'POST' && pathname === '/api/wifi/auth') {
        const body = await readJsonBody(req);
        const settings = repo.getSettings();
        const methodType = body.auth_method || 'registration';
        let policy = null;
        let fullName = '';
        let contact = '';
        let roomNumber = '';
        let voucherCode = '';

        if (methodType === 'voucher') {
          const voucher = repo.findVoucher(body.voucher_code);
          if (!voucher || voucher.uses_count >= voucher.max_uses) {
            repo.trackEvent('wifi_auth_fail', '', null, { reason: 'invalid_voucher' });
            return sendJson(req, res, 401, { error: 'Invalid or exhausted Wi-Fi voucher code' });
          }
          policy = repo.getWifiPolicy(voucher.policy_id);
          voucherCode = voucher.code;
          roomNumber = voucher.room_number || '';
          fullName = voucher.guest_lastname ? `Guest (${voucher.guest_lastname})` : `Voucher ${voucher.code}`;
          repo.consumeVoucher(voucher.id);
        } else if (methodType === 'room') {
          const pass = repo.findRoomPass(body.room_number, body.guest_lastname);
          if (!pass || pass.uses_count >= pass.max_uses) {
            repo.trackEvent('wifi_auth_fail', '', null, { reason: 'invalid_room_pass' });
            return sendJson(req, res, 401, { error: 'Room number and last name did not match an active pass' });
          }
          policy = repo.getWifiPolicy(pass.policy_id);
          voucherCode = pass.code;
          roomNumber = pass.room_number;
          fullName = `${body.guest_lastname} (Rm ${pass.room_number})`;
          repo.consumeVoucher(pass.id);
        } else {
          fullName = String(body.full_name || '').trim();
          contact = String(body.contact || '').trim();
          if (fullName.length < 2 || contact.length < 3) {
            return sendJson(req, res, 400, { error: 'Please provide your full name and email or phone' });
          }
          policy = repo.getWifiPolicy(settings.wifi_default_policy_id) || repo.listWifiPolicies()[0];
        }

        if (!policy) {
          return sendJson(req, res, 500, { error: 'No active Wi-Fi policy configured' });
        }

        const result = await captiveAdapter.authorizeGuest({
          policy,
          fullName,
          contact,
          roomNumber,
          authMethod: methodType,
          voucherCode,
          mikrotikContext: {
            mac: body.mac || '',
            ip: body.ip || req.socket.remoteAddress || '',
            linkLoginOnly: body.link_login_only || '',
            linkOrig: body.link_orig || '',
            chapId: body.chap_id || '',
            chapChallenge: body.chap_challenge || ''
          }
        });

        pmsBridge.emit('wifi.authenticated', result.session).catch(() => {});
        return sendJson(req, res, 200, result, {
          'Set-Cookie': `wifi_session=${encodeURIComponent(result.session.session_token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${policy.duration_minutes * 60}`
        });
      }

      if (method === 'POST' && pathname === '/api/wifi/logout') {
        const cookies = parseCookies(req.headers.cookie);
        if (cookies.wifi_session) {
          const sess = repo.getWifiSessionByToken(cookies.wifi_session);
          if (sess) await captiveAdapter.revokeGuest(sess.id);
        }
        return sendJson(req, res, 200, { ok: true }, {
          'Set-Cookie': 'wifi_session=; Path=/; HttpOnly; Max-Age=0'
        });
      }

      // 7b. Built-in Local Hotspot Test Lab & Bandwidth/MB Enforcer APIs
      if (method === 'GET' && pathname === '/hotspot') {
        const settings = repo.getSettings();
        const html = renderHotspotLabPage({
          settings,
          lanAddresses: getLocalLanAddresses(),
          portalPort: config.port,
          proxyPort: config.proxyPort
        });
        return sendBody(req, res, 200, html, 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
      }

      if (method === 'GET' && pathname === '/api/hotspot/status') {
        const cookies = parseCookies(req.headers.cookie);
        const clientIp = normalizeIp(req.socket.remoteAddress);
        const status = resolveSessionStatus(repo, { token: cookies.wifi_session || '', ip: clientIp });
        return sendJson(req, res, 200, {
          ...status,
          lanAddresses: getLocalLanAddresses(),
          proxyPort: config.proxyPort
        });
      }

      if (method === 'GET' && pathname === '/api/hotspot/internet-check') {
        const cookies = parseCookies(req.headers.cookie);
        const clientIp = normalizeIp(req.socket.remoteAddress);
        const status = resolveSessionStatus(repo, { token: cookies.wifi_session || '', ip: clientIp });
        if (!status.allowed) {
          return sendJson(req, res, 403, {
            error: status.message,
            reason: status.reason,
            captive_redirect: '/wifi'
          });
        }
        const remainingMb = Number.isFinite(status.remainingBytes) ? status.remainingBytes / (1024 * 1024) : null;
        return sendJson(req, res, 200, {
          ok: true,
          message: `Internet access active under ${status.session.policy_name}`,
          down_kbps: status.session.down_kbps,
          up_kbps: status.session.up_kbps,
          remaining_mb: remainingMb
        });
      }

      if (method === 'GET' && pathname === '/api/hotspot/stream-test') {
        const cookies = parseCookies(req.headers.cookie);
        const clientIp = normalizeIp(req.socket.remoteAddress);
        const status = resolveSessionStatus(repo, { token: cookies.wifi_session || '', ip: clientIp });
        if (!status.allowed) {
          return sendJson(req, res, 403, {
            error: status.message,
            reason: status.reason,
            captive_redirect: '/wifi'
          });
        }

        const requestedKb = Math.min(10240, Math.max(16, Number(urlObj.searchParams.get('kb')) || 1024));
        const totalBytes = requestedKb * 1024;
        const sess = status.session;

        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'no-store'
        });

        let pendingBytes = 0;
        const flushBytes = () => {
          if (pendingBytes <= 0) return;
          const delta = pendingBytes;
          pendingBytes = 0;
          repo.recordSessionBytes(sess.id, delta);
        };

        const throttle = new ThrottleStream({
          kbps: sess.down_kbps,
          maxBytes: status.remainingBytes,
          onBytes: (n) => {
            pendingBytes += n;
            if (pendingBytes >= 16384) flushBytes();
          },
          onQuotaExceeded: () => {
            flushBytes();
            res.destroy();
          }
        });

        throttle.pipe(res);

        // Push test chunks without allocating huge buffers
        const chunk = Buffer.alloc(16384, 0x61);
        let pushed = 0;
        const feed = () => {
          while (pushed < totalBytes && !throttle.destroyed && !res.destroyed) {
            const slice = totalBytes - pushed >= chunk.length ? chunk : chunk.subarray(0, totalBytes - pushed);
            pushed += slice.length;
            if (!throttle.write(slice)) {
              throttle.once('drain', feed);
              return;
            }
          }
          if (pushed >= totalBytes && !throttle.destroyed) {
            throttle.end();
          }
        };

        res.on('close', () => {
          flushBytes();
          throttle.destroy();
        });
        throttle.on('finish', flushBytes);
        feed();
        return;
      }

      // 8. Admin Auth & Views
      if (method === 'GET' && pathname === '/admin/login') {
        const settings = repo.getSettings();
        return sendBody(req, res, 200, renderAdminLoginPage({ settings }), 'text/html; charset=utf-8');
      }

      if (method === 'POST' && pathname === '/admin/login') {
        const body = await readFormOrJsonBody(req);
        const user = repo.getAdminByUsername(body.username || '');
        if (!user || !verifyPassword(body.password || '', user.password_hash)) {
          const settings = repo.getSettings();
          return sendBody(
            req,
            res,
            401,
            renderAdminLoginPage({ settings, errorMessage: 'Invalid username or password' }),
            'text/html; charset=utf-8'
          );
        }
        const token = signToken({ sub: user.username, role: 'admin' }, config.sessionSecret);
        return redirect(res, '/admin', 302, {
          'Set-Cookie': `admin_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`
        });
      }

      if (method === 'POST' && pathname === '/admin/logout') {
        return sendJson(req, res, 200, { ok: true }, {
          'Set-Cookie': 'admin_session=; Path=/; HttpOnly; Max-Age=0'
        });
      }

      if (method === 'GET' && pathname === '/admin') {
        if (!getAdminSession(req)) return redirect(res, '/admin/login');
        const settings = repo.getSettings();
        return sendBody(req, res, 200, renderAdminDashboardPage({ settings }), 'text/html; charset=utf-8', {
          'Cache-Control': 'no-store'
        });
      }

      if (method === 'GET' && pathname === '/admin/print-qr') {
        if (!getAdminSession(req)) return redirect(res, '/admin/login');
        const settings = repo.getSettings();
        const zones = repo.listZones();
        const wifiQrPayload = settings.hotspot_ssid
          ? buildWifiQrPayload({ ssid: settings.hotspot_ssid, password: settings.hotspot_password })
          : '';
        const html = renderPrintableQrSheet({
          settings,
          zones,
          origin: config.portalHost || getOrigin(req),
          generateQrSvg,
          wifiQrPayload
        });
        return sendBody(req, res, 200, html, 'text/html; charset=utf-8');
      }

      // 9. Admin APIs
      if (pathname.startsWith('/api/admin/')) {
        const admin = requireAdminApi(req, res);
        if (!admin) return;
        const origin = config.portalHost || getOrigin(req);

        if (method === 'GET' && pathname === '/api/admin/bootstrap') {
          const settings = repo.getSettings();
          const zones = repo.listZones().map((z) => {
            const menuUrl = `${origin}/m/${encodeURIComponent(z.code)}`;
            return { ...z, menu_url: menuUrl, qr_svg: generateQrSvg(menuUrl, { sizePx: 180 }) };
          });
          const wifiQrPayload = buildWifiQrPayload({
            ssid: settings.hotspot_ssid || 'Aurelia-Guest-WiFi',
            password: settings.hotspot_password || ''
          });
          const windowsHotspot = await getWindowsHotspotStatus();
          return sendJson(req, res, 200, {
            settings,
            categories: repo.listCategories(false),
            items: repo.listMenuItems(false),
            zones,
            orders: repo.listOrders(60),
            policies: repo.listWifiPolicies(),
            vouchers: repo.listVouchers(),
            wifiSessions: repo.listWifiSessions(50),
            stats: repo.getStats(),
            mikrotikScript: buildRouterOsSetupScript(settings, origin),
            wifiQr: {
              payload: wifiQrPayload,
              svg: generateQrSvg(wifiQrPayload, { sizePx: 180 })
            },
            windowsHotspot,
            hotspotInfo: {
              proxyPort: config.proxyPort,
              lanAddresses: getLocalLanAddresses()
            }
          });
        }

        if (method === 'GET' && pathname === '/api/admin/hotspot/wifi-qr.svg') {
          const settings = repo.getSettings();
          const payload = buildWifiQrPayload({
            ssid: settings.hotspot_ssid || 'Aurelia-Guest-WiFi',
            password: settings.hotspot_password || ''
          });
          const svg = generateQrSvg(payload, { sizePx: 420 });
          return sendBody(req, res, 200, svg, 'image/svg+xml', {
            'Content-Disposition': 'attachment; filename="qr-wifi-hotspot.svg"'
          });
        }

        if (method === 'POST' && pathname === '/api/admin/hotspot/toggle') {
          const body = await readJsonBody(req);
          const result = await setWindowsHotspotEnabled(Boolean(body.enable), {
            ssid: body.ssid,
            password: body.password
          });
          return sendJson(req, res, 200, result);
        }

        if (method === 'POST' && pathname === '/api/admin/categories') {
          const body = await readJsonBody(req);
          if (!body.name) return sendJson(req, res, 400, { error: 'Category name is required' });
          return sendJson(req, res, 201, { category: repo.createCategory(body) });
        }

        if (method === 'PUT' && /^\/api\/admin\/categories\/\d+$/.test(pathname)) {
          const id = Number(pathname.split('/').pop());
          const updated = repo.updateCategory(id, await readJsonBody(req));
          return updated ? sendJson(req, res, 200, { category: updated }) : sendJson(req, res, 404, { error: 'Not found' });
        }

        if (method === 'DELETE' && /^\/api\/admin\/categories\/\d+$/.test(pathname)) {
          const id = Number(pathname.split('/').pop());
          return repo.deleteCategory(id) ? sendJson(req, res, 200, { ok: true }) : sendJson(req, res, 404, { error: 'Not found' });
        }

        if (method === 'POST' && pathname === '/api/admin/items') {
          const body = await readJsonBody(req);
          if (!body.name || !body.category_id) return sendJson(req, res, 400, { error: 'Name and category are required' });
          return sendJson(req, res, 201, { item: repo.createMenuItem(body) });
        }

        if (method === 'PUT' && /^\/api\/admin\/items\/\d+$/.test(pathname)) {
          const id = Number(pathname.split('/').pop());
          const updated = repo.updateMenuItem(id, await readJsonBody(req));
          return updated ? sendJson(req, res, 200, { item: updated }) : sendJson(req, res, 404, { error: 'Not found' });
        }

        if (method === 'DELETE' && /^\/api\/admin\/items\/\d+$/.test(pathname)) {
          const id = Number(pathname.split('/').pop());
          return repo.deleteMenuItem(id) ? sendJson(req, res, 200, { ok: true }) : sendJson(req, res, 404, { error: 'Not found' });
        }

        if (method === 'POST' && pathname === '/api/admin/upload') {
          const file = await readMultipartFile(req, 2 * 1024 * 1024);
          const extMap = {
            'image/webp': '.webp',
            'image/jpeg': '.jpg',
            'image/jpg': '.jpg',
            'image/png': '.png',
            'image/svg+xml': '.svg'
          };
          const ext = extMap[file.mimeType];
          if (!ext) {
            return sendJson(req, res, 400, { error: 'Supported image types: WebP, JPEG, PNG, SVG' });
          }
          const name = `dish-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
          fs.writeFileSync(path.join(config.uploadDir, name), file.buffer);
          return sendJson(req, res, 201, { url: `/uploads/${name}`, bytes: file.buffer.length });
        }

        if (method === 'POST' && pathname === '/api/admin/zones') {
          const body = await readJsonBody(req);
          if (!body.name) return sendJson(req, res, 400, { error: 'Zone name is required' });
          return sendJson(req, res, 201, { zone: repo.createZone(body) });
        }

        if (method === 'DELETE' && /^\/api\/admin\/zones\/\d+$/.test(pathname)) {
          const id = Number(pathname.split('/').pop());
          return repo.deleteZone(id) ? sendJson(req, res, 200, { ok: true }) : sendJson(req, res, 404, { error: 'Not found' });
        }

        if (method === 'GET' && /^\/api\/admin\/zones\/\d+\/qr\.svg$/.test(pathname)) {
          const id = Number(pathname.split('/')[4]);
          const zone = repo.listZones().find((z) => z.id === id);
          if (!zone) return sendJson(req, res, 404, { error: 'Zone not found' });
          const svg = generateQrSvg(`${origin}/m/${encodeURIComponent(zone.code)}`, { sizePx: 420 });
          return sendBody(req, res, 200, svg, 'image/svg+xml', {
            'Content-Disposition': `attachment; filename="qr-${zone.code}.svg"`
          });
        }

        if (method === 'PATCH' && /^\/api\/admin\/orders\/\d+$/.test(pathname)) {
          const id = Number(pathname.split('/').pop());
          const body = await readJsonBody(req);
          const updated = repo.updateOrderStatus(id, body.status);
          if (!updated) return sendJson(req, res, 400, { error: 'Invalid order or status' });
          pmsBridge.emit('order.updated', updated).catch(() => {});
          return sendJson(req, res, 200, { order: updated });
        }

        if (method === 'POST' && pathname === '/api/admin/wifi/policies') {
          const body = await readJsonBody(req);
          if (!body.name) return sendJson(req, res, 400, { error: 'Policy name is required' });
          return sendJson(req, res, 201, { policy: repo.createWifiPolicy(body) });
        }

        if (method === 'PUT' && /^\/api\/admin\/wifi\/policies\/\d+$/.test(pathname)) {
          const id = Number(pathname.split('/').pop());
          const updated = repo.updateWifiPolicy(id, await readJsonBody(req));
          return updated ? sendJson(req, res, 200, { policy: updated }) : sendJson(req, res, 404, { error: 'Not found' });
        }

        if (method === 'POST' && pathname === '/api/admin/wifi/vouchers') {
          const body = await readJsonBody(req);
          return sendJson(req, res, 201, { voucher: repo.createVoucher(body) });
        }

        if (method === 'DELETE' && /^\/api\/admin\/wifi\/vouchers\/\d+$/.test(pathname)) {
          const id = Number(pathname.split('/').pop());
          return repo.deleteVoucher(id) ? sendJson(req, res, 200, { ok: true }) : sendJson(req, res, 404, { error: 'Not found' });
        }

        if (method === 'POST' && /^\/api\/admin\/wifi\/sessions\/\d+\/revoke$/.test(pathname)) {
          const id = Number(pathname.split('/')[5]);
          const revoked = await captiveAdapter.revokeGuest(id);
          hotspotGateway.killSessionSockets(id);
          return revoked ? sendJson(req, res, 200, { session: revoked }) : sendJson(req, res, 404, { error: 'Not found' });
        }

        if (method === 'POST' && /^\/api\/admin\/wifi\/sessions\/\d+\/reset-quota$/.test(pathname)) {
          const id = Number(pathname.split('/')[5]);
          const reset = repo.resetWifiSessionQuota(id);
          return reset ? sendJson(req, res, 200, { session: reset }) : sendJson(req, res, 404, { error: 'Not found' });
        }

        if (method === 'GET' && pathname === '/api/admin/mikrotik/login.html') {
          const html = buildMikrotikLoginHtml(origin);
          return sendBody(req, res, 200, html, 'text/html; charset=utf-8', {
            'Content-Disposition': 'attachment; filename="login.html"'
          });
        }

        if (method === 'PUT' && pathname === '/api/admin/settings') {
          const updated = repo.updateSettings(await readJsonBody(req));
          return sendJson(req, res, 200, { settings: updated });
        }

        if (method === 'POST' && pathname === '/api/admin/password') {
          const body = await readJsonBody(req);
          if (!body.password || String(body.password).length < 6) {
            return sendJson(req, res, 400, { error: 'Password must be at least 6 characters' });
          }
          repo.updateAdminPassword(admin.sub, body.password);
          return sendJson(req, res, 200, { ok: true });
        }
      }

      // 10. Standardized Hotel PMS Integration API
      if (pathname.startsWith('/api/integration/')) {
        if (!requireIntegrationAuth(req, res)) return;
        if (method === 'GET' && pathname === '/api/integration/summary') {
          const settings = repo.getSettings();
          return sendJson(req, res, 200, {
            module: 'hotel-qr-wifi-portal',
            hotel_name: settings.hotel_name,
            stats: repo.getStats(),
            recent_webhooks: pmsBridge.recentDeliveries
          });
        }
        if (method === 'GET' && pathname === '/api/integration/menu') {
          return sendJson(req, res, 200, {
            categories: repo.listCategories(false),
            items: repo.listMenuItems(false)
          });
        }
        if (method === 'GET' && pathname === '/api/integration/orders') {
          return sendJson(req, res, 200, { orders: repo.listOrders(100) });
        }
        if (method === 'POST' && pathname === '/api/integration/vouchers') {
          const body = await readJsonBody(req);
          const policyId = body.policy_id || repo.getSettings().wifi_default_policy_id || 1;
          const voucher = repo.createVoucher({ ...body, policy_id: policyId });
          return sendJson(req, res, 201, { voucher });
        }
      }

      sendJson(req, res, 404, { error: 'Route not found' });
    } catch (err) {
      const code = err.statusCode || 500;
      sendJson(req, res, code, { error: err.message || 'Internal server error' });
    }
  });

  return {
    server,
    proxyServer: hotspotGateway.proxyServer,
    config,
    repo,
    captiveAdapter,
    pmsBridge,
    close() {
      return new Promise((resolve) => {
        try {
          hotspotGateway.proxyServer.close();
        } catch {
          // ignore
        }
        server.close(() => {
          try {
            repo.db.close();
          } catch {
            // ignore
          }
          resolve();
        });
      });
    }
  };
}

if (require.main === module) {
  const app = createApp();
  app.server.listen(app.config.port, app.config.host, () => {
    console.log(`Hotel QR Menu & Guest Wi-Fi Portal listening on http://${app.config.host}:${app.config.port}`);
    console.log(`  Digital Menu:  http://localhost:${app.config.port}/menu`);
    console.log(`  Guest Wi-Fi:   http://localhost:${app.config.port}/wifi`);
    console.log(`  Hotspot Lab:   http://localhost:${app.config.port}/hotspot`);
    console.log(`  Admin Panel:   http://localhost:${app.config.port}/admin (default: ${app.config.defaultAdminUser} / ${app.config.defaultAdminPass})`);
  });
  if (app.config.proxyPort !== null && app.config.proxyPort !== undefined) {
    app.proxyServer.listen(app.config.proxyPort, app.config.host, () => {
      const lanIps = getLocalLanAddresses().map((a) => `${a.address}:${app.config.proxyPort}`).join(', ');
      console.log(`  Hotspot Proxy: listening on port ${app.config.proxyPort} (${lanIps || '127.0.0.1:' + app.config.proxyPort})`);
    });
  }
}

module.exports = { createApp };
