(() => {
  const statusBox = document.getElementById('sessionStatusBox');
  const quotaFill = document.getElementById('quotaBarFill');
  const quotaText = document.getElementById('quotaText');
  const speedText = document.getElementById('speedText');
  const disconnectBtn = document.getElementById('disconnectSelfBtn');
  const liveSpeedReadout = document.getElementById('liveSpeedReadout');
  const labLog = document.getElementById('labLog');

  function log(msg) {
    const t = new Date().toLocaleTimeString();
    labLog.textContent = `[${t}] ${msg}\n` + labLog.textContent;
  }

  async function refreshStatus() {
    const res = await fetch('/api/hotspot/status');
    const data = await res.json();
    const s = data.session;

    if (!s) {
      statusBox.innerHTML = `<span class="badge badge-danger">Not Connected (Internet Blocked)</span>
        <p style="margin:8px 0 0;font-size:.88rem;color:var(--muted)">Your device is currently blocked by the Hotspot Gateway. <a href="/wifi" style="color:var(--gold-dark);font-weight:600">Sign in on Guest Wi-Fi Portal →</a></p>`;
      quotaFill.style.width = '0%';
      quotaText.textContent = '0.00 MB used';
      speedText.textContent = 'Speed limit: Blocked';
      disconnectBtn.classList.add('hidden');
      return data;
    }

    const mbUsed = (s.bytes_used || 0) / (1024 * 1024);
    const limitMb = Number(s.data_limit_mb || 0);
    const pct = limitMb > 0 ? Math.min(100, (mbUsed / limitMb) * 100) : 0;
    const isBlocked = !data.allowed;

    statusBox.innerHTML = `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <span class="badge ${isBlocked ? 'badge-danger' : 'badge-ok'}">${isBlocked ? `Blocked (${data.reason})` : 'Internet Active'}</span>
        <strong>${s.full_name || s.room_number || 'Guest'}</strong>
        <span style="color:var(--muted);font-size:.85rem">Plan: ${s.policy_name}</span>
      </div>
      ${isBlocked ? `<p style="margin:8px 0 0;color:var(--danger);font-size:.86rem">${data.message} <a href="/wifi" style="font-weight:600;text-decoration:underline">Reconnect with another voucher →</a></p>` : ''}`;

    quotaFill.style.width = `${pct.toFixed(1)}%`;
    quotaFill.style.background = pct >= 95 ? 'var(--danger)' : 'linear-gradient(90deg,var(--gold),var(--ok))';
    quotaText.textContent = limitMb > 0
      ? `${mbUsed.toFixed(2)} MB / ${limitMb} MB (${pct.toFixed(0)}%)`
      : `${mbUsed.toFixed(2)} MB used (Unlimited)`;
    speedText.textContent = `Speed limit: ${(s.down_kbps / 1000).toFixed(2)} Mbps down (${s.down_kbps} kbps) · ${(s.up_kbps / 1000).toFixed(2)} Mbps up`;
    disconnectBtn.classList.remove('hidden');
    return data;
  }

  document.getElementById('refreshStatusBtn')?.addEventListener('click', refreshStatus);

  document.getElementById('disconnectSelfBtn')?.addEventListener('click', async () => {
    await fetch('/api/wifi/logout', { method: 'POST' });
    log('Device signed out from Hotspot session. External internet is now blocked.');
    await refreshStatus();
  });

  document.getElementById('checkInternetBtn')?.addEventListener('click', async () => {
    const res = await fetch('/api/hotspot/internet-check');
    const data = await res.json();
    if (res.ok) {
      log(`INTERNET ALLOWED: ${data.message} (Remaining: ${data.remaining_mb === null ? 'Unlimited' : data.remaining_mb.toFixed(2) + ' MB'})`);
    } else {
      log(`INTERNET BLOCKED (${res.status}): ${data.error} — Captive Redirect: ${data.captive_redirect}`);
    }
    await refreshStatus();
  });

  async function runStreamTest(kb) {
    log(`Starting ${kb} KB throttled download test...`);
    liveSpeedReadout.textContent = 'Measuring live throttled throughput...';
    const start = performance.now();
    let totalBytes = 0;

    try {
      const res = await fetch(`/api/hotspot/stream-test?kb=${kb}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        log(`STREAM BLOCKED (${res.status}): ${err.error || 'Quota exceeded or auth required'}`);
        liveSpeedReadout.textContent = `Blocked: ${err.error || res.status}`;
        await refreshStatus();
        return;
      }

      const reader = res.body.getReader();
      let lastUi = start;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        const now = performance.now();
        if (now - lastUi > 250) {
          const sec = Math.max(0.05, (now - start) / 1000);
          const kbps = ((totalBytes * 8) / 1000 / sec).toFixed(0);
          liveSpeedReadout.textContent = `Live speed: ${kbps} kbps (${(kbps / 1000).toFixed(2)} Mbps) · Downloaded ${(totalBytes / 1024).toFixed(0)} KB`;
          lastUi = now;
        }
      }

      const elapsedSec = Math.max(0.05, (performance.now() - start) / 1000);
      const finalKbps = ((totalBytes * 8) / 1000 / elapsedSec).toFixed(0);
      liveSpeedReadout.textContent = `Completed ${(totalBytes / (1024 * 1024)).toFixed(2)} MB in ${elapsedSec.toFixed(2)}s @ ${finalKbps} kbps (${(finalKbps / 1000).toFixed(2)} Mbps)`;
      log(`Downloaded ${(totalBytes / 1024).toFixed(0)} KB in ${elapsedSec.toFixed(2)}s (avg ${finalKbps} kbps).`);
    } catch (err) {
      const elapsedSec = Math.max(0.05, (performance.now() - start) / 1000);
      liveSpeedReadout.textContent = `Cut off after ${(totalBytes / 1024).toFixed(0)} KB (${elapsedSec.toFixed(2)}s) — Quota limit reached or connection closed.`;
      log(`Connection cut off after ${(totalBytes / 1024).toFixed(0)} KB: ${err.message}`);
    }
    await refreshStatus();
  }

  document.getElementById('stream1MbBtn')?.addEventListener('click', () => runStreamTest(1024));
  document.getElementById('stream3MbBtn')?.addEventListener('click', () => runStreamTest(3072));

  refreshStatus();
})();
