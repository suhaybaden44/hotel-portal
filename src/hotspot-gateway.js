const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const { Transform } = require('node:stream');

function getLocalLanAddresses() {
  const nets = os.networkInterfaces();
  const addrs = [];
  for (const [iface, list] of Object.entries(nets)) {
    for (const entry of list || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addrs.push({ iface, address: entry.address });
      }
    }
  }
  return addrs;
}

function normalizeIp(raw) {
  return String(raw || '').replace(/^::ffff:/, '').trim();
}

/**
 * Token-bucket Transform stream enforcing both bandwidth (kbps) and hard byte quota.
 */
class ThrottleStream extends Transform {
  constructor({ kbps = 15000, maxBytes = Infinity, onBytes = null, onQuotaExceeded = null } = {}) {
    super();
    this.bytesPerSec = Math.max(1024, Math.floor((Number(kbps) * 1000) / 8));
    this.bucketMax = Math.max(4096, Math.floor(this.bytesPerSec * 0.25));
    this.tokens = this.bucketMax;
    this.remaining = Number.isFinite(maxBytes) ? Math.max(0, Math.floor(maxBytes)) : Infinity;
    this.onBytes = onBytes;
    this.onQuotaExceeded = onQuotaExceeded;
    this._timer = null;
    this._lastRefill = Date.now();
  }

  _refill() {
    const now = Date.now();
    const elapsedMs = Math.max(0, now - this._lastRefill);
    this._lastRefill = now;
    this.tokens = Math.min(this.bucketMax, this.tokens + (this.bytesPerSec * elapsedMs) / 1000);
  }

  _transform(chunk, _encoding, callback) {
    let offset = 0;

    const pump = () => {
      if (this.destroyed) return callback();
      if (this.remaining <= 0) {
        if (this.onQuotaExceeded) this.onQuotaExceeded();
        this.destroy();
        return callback();
      }

      this._refill();
      const leftInChunk = chunk.length - offset;
      const availTokens = Math.floor(this.tokens);

      if (availTokens <= 0) {
        this._timer = setTimeout(pump, 35);
        return;
      }

      const sendLen = Math.min(leftInChunk, availTokens, this.remaining);
      if (sendLen <= 0) {
        if (this.remaining <= 0 && this.onQuotaExceeded) this.onQuotaExceeded();
        this.destroy();
        return callback();
      }

      this.tokens -= sendLen;
      if (Number.isFinite(this.remaining)) this.remaining -= sendLen;
      const slice = chunk.subarray(offset, offset + sendLen);
      offset += sendLen;

      if (this.onBytes) this.onBytes(sendLen);
      this.push(slice);

      if (offset >= chunk.length) {
        if (this.remaining <= 0) {
          if (this.onQuotaExceeded) this.onQuotaExceeded();
        }
        return callback();
      }
      this._timer = setTimeout(pump, 35);
    };

    pump();
  }

  _destroy(err, callback) {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    callback(err);
  }
}

function isWalledGardenTarget(targetHost, settings, localIps) {
  const host = String(targetHost || '').split(':')[0].toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (localIps.includes(host)) return true;
  const configured = String(settings.walled_garden_hosts || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return configured.includes(host);
}

function resolveSessionStatus(repo, { token = '', ip = '' }) {
  const sess = repo.getLatestSessionByTokenOrIp({ token, ip });
  if (!sess) return { allowed: false, reason: 'auth_required', message: 'Please sign in on the Hotel Wi-Fi Portal.' };
  if (sess.status === 'revoked') return { allowed: false, reason: 'revoked', message: 'Your Wi-Fi session was disconnected by the administrator.' };
  if (sess.status === 'quota_exceeded') return { allowed: false, reason: 'quota_exceeded', session: sess, message: `Data limit (${sess.data_limit_mb} MB) reached.` };
  if (new Date(sess.expires_at).getTime() <= Date.now()) return { allowed: false, reason: 'expired', session: sess, message: 'Your Wi-Fi time limit has expired.' };
  if (sess.data_limit_mb > 0 && sess.bytes_used >= sess.data_limit_mb * 1024 * 1024) {
    repo.recordSessionBytes(sess.id, 0);
    return { allowed: false, reason: 'quota_exceeded', session: sess, message: `Data limit (${sess.data_limit_mb} MB) reached.` };
  }
  const remainingBytes = sess.data_limit_mb > 0
    ? Math.max(0, sess.data_limit_mb * 1024 * 1024 - sess.bytes_used)
    : Infinity;
  return { allowed: true, session: sess, remainingBytes };
}

/**
 * Real Local Captive Hotspot Proxy Gateway.
 * Devices on the hotel LAN / Windows Mobile Hotspot set HTTP Proxy to <PC-LAN-IP>:3128.
 * Enforces Walled Garden (/menu, /wifi), Speed Limits (down_kbps/up_kbps), and Data Quota (data_limit_mb).
 */
function createHotspotProxy({ repo, portalPort, getPortalPort }) {
  const resolvePortalPort = () => (typeof getPortalPort === 'function' ? getPortalPort() : portalPort) || 3100;
  const activeSocketsBySession = new Map();

  function trackSocket(sessionId, socket) {
    if (!activeSocketsBySession.has(sessionId)) {
      activeSocketsBySession.set(sessionId, new Set());
    }
    const set = activeSocketsBySession.get(sessionId);
    set.add(socket);
    socket.on('close', () => set.delete(socket));
  }

  function killSessionSockets(sessionId) {
    const set = activeSocketsBySession.get(sessionId);
    if (!set) return;
    for (const sock of set) {
      try {
        sock.destroy();
      } catch {
        // ignore
      }
    }
    set.clear();
  }

  function makeQuotaTracker(session) {
    let buffered = 0;
    let remaining = session.data_limit_mb > 0
      ? Math.max(0, session.data_limit_mb * 1024 * 1024 - session.bytes_used)
      : Infinity;

    const flush = () => {
      if (buffered <= 0) return;
      const delta = buffered;
      buffered = 0;
      const updated = repo.recordSessionBytes(session.id, delta);
      if (updated && updated.status === 'quota_exceeded') {
        killSessionSockets(session.id);
      }
    };

    const addBytes = (n) => {
      buffered += n;
      if (Number.isFinite(remaining)) remaining -= n;
      if (buffered >= 16384 || (Number.isFinite(remaining) && remaining <= 0)) {
        flush();
      }
    };

    return { addBytes, flush, remaining };
  }

  const proxyServer = http.createServer((clientReq, clientRes) => {
    const settings = repo.getSettings();
    const localIps = getLocalLanAddresses().map((a) => a.address);
    const clientIp = normalizeIp(clientReq.socket.remoteAddress);

    let targetUrl;
    try {
      targetUrl = new URL(clientReq.url.startsWith('http') ? clientReq.url : `http://${clientReq.headers.host}${clientReq.url}`);
    } catch {
      clientRes.writeHead(400);
      return clientRes.end('Bad proxy request URL');
    }

    const portalHost = localIps[0] || '127.0.0.1';
    const isWalled = isWalledGardenTarget(targetUrl.hostname, settings, localIps);

    let sessionCheck = { allowed: true, session: null, remainingBytes: Infinity };
    if (!isWalled) {
      sessionCheck = resolveSessionStatus(repo, { ip: clientIp });
      if (!sessionCheck.allowed) {
        const portalLoc = `http://${portalHost}:${resolvePortalPort()}/wifi?ip=${encodeURIComponent(clientIp)}&error=${encodeURIComponent(sessionCheck.message)}`;
        clientRes.writeHead(302, { Location: portalLoc, 'Cache-Control': 'no-store' });
        return clientRes.end();
      }
    }

    const upstreamReq = http.request(
      {
        hostname: targetUrl.hostname,
        port: targetUrl.port || 80,
        path: targetUrl.pathname + targetUrl.search,
        method: clientReq.method,
        headers: { ...clientReq.headers, host: targetUrl.host }
      },
      (upstreamRes) => {
        clientRes.writeHead(upstreamRes.statusCode || 200, upstreamRes.headers);
        if (isWalled || !sessionCheck.session) {
          upstreamRes.pipe(clientRes);
          return;
        }
        const sess = sessionCheck.session;
        const tracker = makeQuotaTracker(sess);
        trackSocket(sess.id, clientReq.socket);
        const dlThrottle = new ThrottleStream({
          kbps: sess.down_kbps,
          maxBytes: tracker.remaining,
          onBytes: tracker.addBytes,
          onQuotaExceeded: () => {
            tracker.flush();
            killSessionSockets(sess.id);
          }
        });
        upstreamRes.pipe(dlThrottle).pipe(clientRes);
        clientRes.on('close', tracker.flush);
      }
    );

    upstreamReq.on('error', (err) => {
      if (!clientRes.headersSent) {
        clientRes.writeHead(502);
        clientRes.end(`Proxy upstream error: ${err.message}`);
      }
    });

    if (isWalled || !sessionCheck.session) {
      clientReq.pipe(upstreamReq);
    } else {
      const sess = sessionCheck.session;
      const tracker = makeQuotaTracker(sess);
      const ulThrottle = new ThrottleStream({
        kbps: sess.up_kbps,
        maxBytes: tracker.remaining,
        onBytes: tracker.addBytes,
        onQuotaExceeded: () => {
          tracker.flush();
          killSessionSockets(sess.id);
        }
      });
      clientReq.pipe(ulThrottle).pipe(upstreamReq);
    }
  });

  proxyServer.on('connect', (req, clientSocket, head) => {
    const settings = repo.getSettings();
    const localIps = getLocalLanAddresses().map((a) => a.address);
    const clientIp = normalizeIp(clientSocket.remoteAddress);
    const [host, portStr] = String(req.url || '').split(':');
    const port = Number(portStr) || 443;

    const isWalled = isWalledGardenTarget(host, settings, localIps);
    let sessionCheck = { allowed: true, session: null, remainingBytes: Infinity };

    if (!isWalled) {
      sessionCheck = resolveSessionStatus(repo, { ip: clientIp });
      if (!sessionCheck.allowed) {
        const portalHost = localIps[0] || '127.0.0.1';
        clientSocket.write(
          `HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nHotspot Portal: ${sessionCheck.message} Visit http://${portalHost}:${resolvePortalPort()}/wifi\r\n`
        );
        return clientSocket.destroy();
      }
    }

    const serverSocket = net.connect(port, host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) serverSocket.write(head);

      if (isWalled || !sessionCheck.session) {
        serverSocket.pipe(clientSocket);
        clientSocket.pipe(serverSocket);
        return;
      }

      const sess = sessionCheck.session;
      const tracker = makeQuotaTracker(sess);
      trackSocket(sess.id, clientSocket);
      trackSocket(sess.id, serverSocket);

      const dlThrottle = new ThrottleStream({
        kbps: sess.down_kbps,
        maxBytes: tracker.remaining,
        onBytes: tracker.addBytes,
        onQuotaExceeded: () => {
          tracker.flush();
          killSessionSockets(sess.id);
        }
      });
      const ulThrottle = new ThrottleStream({
        kbps: sess.up_kbps,
        maxBytes: tracker.remaining,
        onBytes: tracker.addBytes,
        onQuotaExceeded: () => {
          tracker.flush();
          killSessionSockets(sess.id);
        }
      });

      serverSocket.pipe(dlThrottle).pipe(clientSocket);
      clientSocket.pipe(ulThrottle).pipe(serverSocket);
      clientSocket.on('close', tracker.flush);
    });

    serverSocket.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => serverSocket.destroy());
  });

  return {
    proxyServer,
    killSessionSockets
  };
}

module.exports = {
  ThrottleStream,
  createHotspotProxy,
  resolveSessionStatus,
  getLocalLanAddresses,
  normalizeIp
};
