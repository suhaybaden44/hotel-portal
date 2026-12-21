(() => {
  let state = {
    settings: {},
    categories: [],
    items: [],
    zones: [],
    orders: [],
    policies: [],
    vouchers: [],
    wifiSessions: [],
    stats: {}
  };

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
      ...opts
    });
    if (res.status === 401) {
      window.location.href = '/admin/login';
      throw new Error('Session expired');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function fmtPrice(cents) {
    return `${state.settings.currency || '$'}${(Number(cents || 0) / 100).toFixed(2)}`;
  }

  // Tab navigation
  document.getElementById('adminTabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-tab');
    if (!btn) return;
    const panel = btn.dataset.panel;
    document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.admin-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `panel-${panel}`));
  });

  document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    await fetch('/admin/logout', { method: 'POST' });
    window.location.href = '/admin/login';
  });

  // Client-side Canvas Image Optimization (shrinks photos to <= 480x360 lightweight WebP/JPEG)
  async function optimizeImageFile(file) {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = URL.createObjectURL(file);
    });
    const maxW = 480;
    const maxH = 360;
    const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
    const w = Math.max(1, Math.round(img.width * ratio));
    const h = Math.max(1, Math.round(img.height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    URL.revokeObjectURL(img.src);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.78));
    if (blob && blob.type === 'image/webp') {
      return new File([blob], 'dish.webp', { type: 'image/webp' });
    }
    const jpgBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    return new File([jpgBlob], 'dish.jpg', { type: 'image/jpeg' });
  }

  document.getElementById('itemImageFile')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const optimized = await optimizeImageFile(file);
      const fd = new FormData();
      fd.append('file', optimized);
      const data = await api('/api/admin/upload', { method: 'POST', body: fd });
      document.getElementById('itemImageUrl').value = data.url;
    } catch (err) {
      alert('Image upload failed: ' + err.message);
    }
  });

  function renderOverview() {
    const s = state.stats || {};
    document.getElementById('kpiGrid').innerHTML = `
      <div class="card kpi"><small>Menu Views</small><strong>${s.menu_views ?? 0}</strong></div>
      <div class="card kpi"><small>QR Code Scans</small><strong>${s.qr_scans ?? 0}</strong></div>
      <div class="card kpi"><small>Active Wi-Fi Guests</small><strong>${s.active_wifi_sessions ?? 0}</strong></div>
      <div class="card kpi"><small>Open Food Orders</small><strong>${s.open_orders ?? 0}</strong></div>
      <div class="card kpi"><small>Menu Revenue</small><strong>${fmtPrice(s.total_revenue_cents)}</strong></div>
    `;

    const ordersHtml = state.orders.length
      ? `<table><thead><tr><th>Ref</th><th>Zone</th><th>Items</th><th>Total</th><th>Status</th></tr></thead><tbody>
        ${state.orders
          .map((o) => {
            const summary = (o.items || []).map((i) => `${i.qty}× ${esc(i.name)}`).join(', ');
            return `<tr>
              <td><strong>${esc(o.order_ref)}</strong><br><small style="color:var(--muted)">${esc(o.guest_name || 'Guest')}</small></td>
              <td>${esc(o.zone_name)}</td>
              <td>${summary}${o.guest_note ? `<br><small style="color:var(--gold-dark)">Note: ${esc(o.guest_note)}</small>` : ''}</td>
              <td><strong>${fmtPrice(o.total_cents)}</strong></td>
              <td>
                <select class="select order-status-sel" data-order-id="${o.id}" style="min-width:120px;padding:6px 8px">
                  ${['pending', 'preparing', 'ready', 'delivered', 'cancelled']
                    .map((st) => `<option value="${st}" ${o.status === st ? 'selected' : ''}>${st}</option>`)
                    .join('')}
                </select>
              </td>
            </tr>`;
          })
          .join('')}
      </tbody></table>`
      : '<p style="color:var(--muted)">No orders submitted yet.</p>';
    document.getElementById('ordersTableWrap').innerHTML = ordersHtml;

    const zones = s.top_zones || [];
    document.getElementById('topZonesWrap').innerHTML = zones.length
      ? zones
          .map(
            (z) => `<div style="display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid var(--border)">
              <span><strong>${esc(z.zone_code)}</strong></span>
              <span class="badge badge-gold">${z.hits} scans/views</span>
            </div>`
          )
          .join('')
      : '<p style="color:var(--muted)">Scan a table QR code to record activity.</p>';
  }

  function renderMenuPanel() {
    const catSelect = document.getElementById('itemCat');
    catSelect.innerHTML = state.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');

    document.getElementById('categoriesList').innerHTML = state.categories
      .map(
        (c) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)">
          <span><strong>${esc(c.name)}</strong> <small style="color:var(--muted)">(#${c.sort_order})</small></span>
          <button type="button" class="btn btn-danger btn-sm" data-del-cat="${c.id}">Delete</button>
        </div>`
      )
      .join('');

    document.getElementById('menuItemsTable').innerHTML = `<table>
      <thead><tr><th>Item</th><th>Category</th><th>Price</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>
        ${state.items
          .map(
            (m) => `<tr>
              <td style="display:flex;align-items:center;gap:10px">
                <img src="${esc(m.image_url || '/assets/food/breakfast.svg')}" width="48" height="36" style="border-radius:6px;object-fit:cover;background:#f3efe8" loading="lazy">
                <div><strong>${esc(m.name)}</strong><br><small style="color:var(--muted)">${esc(m.dietary_tags || '')}</small></div>
              </td>
              <td>${esc(m.category_name)}</td>
              <td><strong>${fmtPrice(m.price_cents)}</strong></td>
              <td>
                <button type="button" class="badge ${m.available ? 'badge-ok' : 'badge-danger'}" style="cursor:pointer" data-toggle-item="${m.id}" data-avail="${m.available ? 0 : 1}">
                  ${m.available ? 'Available' : 'Sold Out'}
                </button>
              </td>
              <td>
                <button type="button" class="btn btn-outline btn-sm" data-edit-item="${m.id}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-del-item="${m.id}">Delete</button>
              </td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>`;
  }

  function renderQrPanel() {
    const wqr = state.wifiQr || {};
    const wifiQrCard = document.getElementById('wifiQrCard');
    if (wifiQrCard) {
      wifiQrCard.innerHTML = `
        <div class="qr-svg-wrap" id="qr-wrap-wifi">${wqr.svg || ''}</div>
        <div style="flex:1;min-width:220px">
          <span class="badge badge-gold">Step 1 · Computer Hotspot Auto-Join QR</span>
          <h3 class="serif" style="margin:6px 0 4px;font-size:1.2rem">Wi-Fi: ${esc(state.settings.hotspot_ssid || 'Hotel-WiFi')}</h3>
          <p style="margin:0 0 10px;color:var(--muted);font-size:.86rem">
            Guests scan this QR with their phone camera to <strong>automatically join the Computer Hotspot Wi-Fi</strong> (${state.settings.hotspot_password ? 'WPA2 Password Included' : 'Open Wi-Fi · No Password'}).
            Then scanning any Table QR below opens the menu and ${state.settings.auto_wifi_on_scan ? '<strong>auto-unlocks internet</strong>' : 'shows /wifi'}.
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <a class="btn btn-outline btn-sm" href="/api/admin/hotspot/wifi-qr.svg" download="qr-wifi-hotspot.svg">Download Wi-Fi QR (SVG)</a>
            <button type="button" class="btn btn-primary btn-sm" data-dl-png="wifi" data-code="wifi-hotspot">Download PNG</button>
          </div>
        </div>
      `;
    }

    const grid = document.getElementById('qrGrid');
    grid.innerHTML = state.zones
      .map(
        (z) => `<div class="card qr-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <span class="badge badge-gold">${esc(z.zone_type)}</span>
            <button type="button" class="btn btn-danger btn-sm" data-del-zone="${z.id}">Remove</button>
          </div>
          <strong class="serif" style="font-size:1.08rem;display:block;margin-bottom:8px">${esc(z.name)}</strong>
          <div class="qr-svg-wrap" id="qr-wrap-${z.id}">${z.qr_svg}</div>
          <div style="font-size:.75rem;color:var(--muted);margin:8px 0;word-break:break-all">${esc(z.menu_url)}</div>
          <div style="display:flex;gap:6px;justify-content:center">
            <a class="btn btn-outline btn-sm" href="/api/admin/zones/${z.id}/qr.svg" download="qr-${esc(z.code)}.svg">SVG</a>
            <button type="button" class="btn btn-primary btn-sm" data-dl-png="${z.id}" data-code="${esc(z.code)}">PNG</button>
            <a class="btn btn-outline btn-sm" href="/m/${encodeURIComponent(z.code)}" target="_blank">Preview</a>
          </div>
        </div>`
      )
      .join('');
  }

  function renderWifiPanel() {
    document.getElementById('policiesList').innerHTML = state.policies
      .map(
        (p) => `<div style="padding:8px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px">
          <div>
            <strong>${esc(p.name)}</strong><br>
            <small style="color:var(--muted)">${(p.down_kbps / 1000).toFixed(1)}/${(p.up_kbps / 1000).toFixed(1)} Mbps · ${p.data_limit_mb > 0 ? `${p.data_limit_mb} MB cap` : 'Unlimited MB'} · ${Math.round(p.duration_minutes / 60)}h</small>
          </div>
          <button type="button" class="btn btn-outline btn-sm" data-edit-policy="${p.id}">Edit</button>
        </div>`
      )
      .join('');

    document.getElementById('vPolicy').innerHTML = state.policies.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');

    document.getElementById('vouchersTable').innerHTML = `<table>
      <thead><tr><th>Code</th><th>Policy</th><th>Room / Guest</th><th>Uses</th><th></th></tr></thead>
      <tbody>
        ${state.vouchers
          .map(
            (v) => `<tr>
              <td><code>${esc(v.code)}</code></td>
              <td>${esc(v.policy_name)}</td>
              <td>${v.room_number ? `Rm ${esc(v.room_number)} (${esc(v.guest_lastname)})` : 'General'}</td>
              <td>${v.uses_count}/${v.max_uses}</td>
              <td><button type="button" class="btn btn-danger btn-sm" data-del-voucher="${v.id}">×</button></td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>`;

    const hw = state.hotspotInfo || {};
    const wh = state.windowsHotspot || {};
    const lanList = (hw.lanAddresses || []).map((a) => `<code>${esc(a.address)}:${hw.proxyPort}</code> (${esc(a.iface)})`).join(' · ') || `<code>127.0.0.1:${hw.proxyPort || 3128}</code>`;
    const pcHotspotStatus = wh.available
      ? `<span class="badge ${wh.state === 'On' ? 'badge-ok' : 'badge-gold'}">PC Wi-Fi Hotspot: ${esc(wh.state)}</span> (Adapter: ${esc(wh.profile || 'Wi-Fi')})`
      : `<span class="badge badge-danger">No Wi-Fi Radio on this PC</span> (${esc(wh.reason || 'Ethernet-only desktop — attach USB Wi-Fi adapter or MikroTik AP on LAN')})`;

    document.getElementById('hotspotGatewayInfo').innerHTML = `
      <p style="margin:0 0 6px">${pcHotspotStatus}</p>
      <p style="margin:0 0 6px">Built-in Hotspot Proxy listening on port <strong>${hw.proxyPort || 3128}</strong> — LAN endpoints: ${lanList}</p>
      <p style="margin:0">Enforces policy <strong>Download/Upload kbps</strong> and <strong>MB Data Caps</strong> on connected devices while keeping <code>/menu</code> unlocked in Walled Garden.</p>
    `;

    document.getElementById('hsSsid').value = state.settings.hotspot_ssid || 'Aurelia-Guest-WiFi';
    document.getElementById('hsPass').value = state.settings.hotspot_password || '';
    document.getElementById('hsAutoGrant').value = state.settings.auto_wifi_on_scan ? '1' : '0';
    document.getElementById('hsAutoPolicy').innerHTML = state.policies
      .map((p) => `<option value="${p.id}" ${Number(state.settings.auto_wifi_policy_id) === p.id ? 'selected' : ''}>${esc(p.name)} (${p.data_limit_mb > 0 ? p.data_limit_mb + ' MB' : 'Unlim'} · ${(p.down_kbps / 1000).toFixed(1)} Mbps)</option>`)
      .join('');

    document.getElementById('wifiSessionsTable').innerHTML = `<table>
      <thead><tr><th>Guest</th><th>Method</th><th>Device MAC / IP</th><th>Policy &amp; Speed</th><th>Data Used (MB)</th><th>Status</th><th></th></tr></thead>
      <tbody>
        ${state.wifiSessions
          .map(
            (s) => {
              const mbUsed = ((s.bytes_used || 0) / (1024 * 1024)).toFixed(2);
              const mbCap = s.data_limit_mb > 0 ? `${s.data_limit_mb} MB` : 'Unlim';
              const badgeCls = s.status === 'active' ? 'badge-ok' : 'badge-danger';
              return `<tr>
              <td><strong>${esc(s.full_name || s.room_number || 'Guest')}</strong><br><small style="color:var(--muted)">${esc(s.contact || s.voucher_code || '')}</small></td>
              <td>${esc(s.auth_method)}</td>
              <td><code>${esc(s.mac_address)}</code><br><small>${esc(s.ip_address)}</small></td>
              <td>${esc(s.policy_name)}<br><small style="color:var(--muted)">${(s.down_kbps / 1000).toFixed(1)}/${(s.up_kbps / 1000).toFixed(1)} Mbps</small></td>
              <td><strong>${mbUsed}</strong> / ${mbCap}</td>
              <td><span class="badge ${badgeCls}">${esc(s.status)}</span></td>
              <td style="display:flex;gap:4px;flex-wrap:wrap">
                <button type="button" class="btn btn-outline btn-sm" data-reset-quota="${s.id}">Reset MB</button>
                ${s.status === 'active' ? `<button type="button" class="btn btn-danger btn-sm" data-revoke-session="${s.id}">Disconnect</button>` : ''}
              </td>
            </tr>`;
            }
          )
          .join('')}
      </tbody>
    </table>`;

    const set = state.settings;
    document.getElementById('mkMode').value = set.mikrotik_mode || 'simulation';
    document.getElementById('mkUrl').value = set.mikrotik_url || '';
    document.getElementById('mkUser').value = set.mikrotik_user || '';
    document.getElementById('mkPass').value = set.mikrotik_pass || '';
    document.getElementById('mkHotspot').value = set.mikrotik_hotspot || '';
    document.getElementById('mkWalled').value = set.walled_garden_hosts || '';
    document.getElementById('mkScript').textContent = state.mikrotikScript || '';
  }

  function renderSettingsPanel() {
    const s = state.settings;
    document.getElementById('hdrHotelName').textContent = s.hotel_name || '';
    document.getElementById('setHotelName').value = s.hotel_name || '';
    document.getElementById('setTagline').value = s.tagline || '';
    document.getElementById('setCurrency').value = s.currency || '$';
    document.getElementById('setOrdering').value = s.ordering_enabled ? '1' : '0';
    document.getElementById('setWebhook').value = s.integration_webhook_url || '';
    document.getElementById('setApiKey').value = s.integration_api_key || '';
  }

  async function refreshAll() {
    const data = await api('/api/admin/bootstrap');
    state = data;
    renderOverview();
    renderMenuPanel();
    renderQrPanel();
    renderWifiPanel();
    renderSettingsPanel();
  }

  // Event listeners
  document.getElementById('refreshOverviewBtn')?.addEventListener('click', refreshAll);

  document.getElementById('ordersTableWrap')?.addEventListener('change', async (e) => {
    const sel = e.target.closest('.order-status-sel');
    if (!sel) return;
    await api(`/api/admin/orders/${sel.dataset.orderId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: sel.value })
    });
    await refreshAll();
  });

  document.getElementById('catForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/admin/categories', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('catName').value,
        sort_order: Number(document.getElementById('catOrder').value) || 0
      })
    });
    document.getElementById('catName').value = '';
    await refreshAll();
  });

  document.getElementById('categoriesList')?.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-cat]');
    if (!del) return;
    if (!confirm('Delete this category and its items?')) return;
    await api(`/api/admin/categories/${del.dataset.delCat}`, { method: 'DELETE' });
    await refreshAll();
  });

  function resetItemForm() {
    document.getElementById('itemId').value = '';
    document.getElementById('itemName').value = '';
    document.getElementById('itemDesc').value = '';
    document.getElementById('itemPrice').value = '';
    document.getElementById('itemTags').value = '';
    document.getElementById('itemPrep').value = '15';
    document.getElementById('itemImageUrl').value = '/assets/food/breakfast.svg';
    document.getElementById('itemAvailable').checked = true;
    document.getElementById('itemFormTitle').textContent = 'Add Menu Item';
    document.getElementById('itemCancelBtn').classList.add('hidden');
  }

  document.getElementById('itemCancelBtn')?.addEventListener('click', resetItemForm);

  document.getElementById('itemForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('itemId').value;
    const payload = {
      category_id: Number(document.getElementById('itemCat').value),
      name: document.getElementById('itemName').value,
      description: document.getElementById('itemDesc').value,
      price_cents: Math.round(Number(document.getElementById('itemPrice').value) * 100),
      prep_time_min: Number(document.getElementById('itemPrep').value) || 15,
      dietary_tags: document.getElementById('itemTags').value,
      image_url: document.getElementById('itemImageUrl').value,
      available: document.getElementById('itemAvailable').checked
    };
    if (id) {
      await api(`/api/admin/items/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await api('/api/admin/items', { method: 'POST', body: JSON.stringify(payload) });
    }
    resetItemForm();
    await refreshAll();
  });

  document.getElementById('menuItemsTable')?.addEventListener('click', async (e) => {
    const toggle = e.target.closest('[data-toggle-item]');
    if (toggle) {
      await api(`/api/admin/items/${toggle.dataset.toggleItem}`, {
        method: 'PUT',
        body: JSON.stringify({ available: toggle.dataset.avail === '1' })
      });
      await refreshAll();
      return;
    }
    const edit = e.target.closest('[data-edit-item]');
    if (edit) {
      const m = state.items.find((x) => x.id === Number(edit.dataset.editItem));
      if (!m) return;
      document.getElementById('itemId').value = m.id;
      document.getElementById('itemCat').value = m.category_id;
      document.getElementById('itemName').value = m.name;
      document.getElementById('itemDesc').value = m.description;
      document.getElementById('itemPrice').value = (m.price_cents / 100).toFixed(2);
      document.getElementById('itemPrep').value = m.prep_time_min;
      document.getElementById('itemTags').value = m.dietary_tags;
      document.getElementById('itemImageUrl').value = m.image_url;
      document.getElementById('itemAvailable').checked = Boolean(m.available);
      document.getElementById('itemFormTitle').textContent = `Edit: ${m.name}`;
      document.getElementById('itemCancelBtn').classList.remove('hidden');
      document.getElementById('itemForm').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const del = e.target.closest('[data-del-item]');
    if (del) {
      await api(`/api/admin/items/${del.dataset.delItem}`, { method: 'DELETE' });
      await refreshAll();
    }
  });

  document.getElementById('zoneForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/admin/zones', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('zoneName').value,
        code: document.getElementById('zoneCode').value,
        zone_type: document.getElementById('zoneType').value
      })
    });
    document.getElementById('zoneName').value = '';
    document.getElementById('zoneCode').value = '';
    await refreshAll();
  });

  document.getElementById('qrGrid')?.addEventListener('click', handleQrClicks);
  document.getElementById('wifiQrCard')?.addEventListener('click', handleQrClicks);

  async function handleQrClicks(e) {
    const del = e.target.closest('[data-del-zone]');
    if (del) {
      await api(`/api/admin/zones/${del.dataset.delZone}`, { method: 'DELETE' });
      await refreshAll();
      return;
    }
    const pngBtn = e.target.closest('[data-dl-png]');
    if (pngBtn) {
      const svgEl = document.querySelector(`#qr-wrap-${pngBtn.dataset.dlPng} svg`);
      if (!svgEl) return;
      const svgData = new XMLSerializer().serializeToString(svgEl);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 512;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 512, 512);
        ctx.drawImage(img, 0, 0, 512, 512);
        const a = document.createElement('a');
        a.download = `qr-${pngBtn.dataset.code}.png`;
        a.href = canvas.toDataURL('image/png');
        a.click();
      };
      img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgData)));
    }
  }

  document.getElementById('autoHotspotForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        hotspot_ssid: document.getElementById('hsSsid').value.trim(),
        hotspot_password: document.getElementById('hsPass').value,
        auto_wifi_on_scan: document.getElementById('hsAutoGrant').value === '1',
        auto_wifi_policy_id: Number(document.getElementById('hsAutoPolicy').value)
      })
    });
    await refreshAll();
    alert('Computer Hotspot & Auto-Scan settings saved.');
  });

  async function toggleWindowsHotspot(enable) {
    const res = await api('/api/admin/hotspot/toggle', {
      method: 'POST',
      body: JSON.stringify({
        enable,
        ssid: document.getElementById('hsSsid').value,
        password: document.getElementById('hsPass').value
      })
    });
    await refreshAll();
    if (!res.ok) alert(res.error || 'Could not toggle Windows Mobile Hotspot');
  }
  document.getElementById('startWinHotspotBtn')?.addEventListener('click', () => toggleWindowsHotspot(true));
  document.getElementById('stopWinHotspotBtn')?.addEventListener('click', () => toggleWindowsHotspot(false));

  function resetPolicyForm() {
    document.getElementById('polId').value = '';
    document.getElementById('polName').value = '';
    document.getElementById('polDuration').value = '1440';
    document.getElementById('polDataMb').value = '500';
    document.getElementById('polDown').value = '10000';
    document.getElementById('polUp').value = '5000';
    document.getElementById('polCancelBtn')?.classList.add('hidden');
  }

  document.getElementById('polCancelBtn')?.addEventListener('click', resetPolicyForm);

  document.getElementById('policiesList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-edit-policy]');
    if (!btn) return;
    const p = state.policies.find((x) => x.id === Number(btn.dataset.editPolicy));
    if (!p) return;
    document.getElementById('polId').value = p.id;
    document.getElementById('polName').value = p.name;
    document.getElementById('polDuration').value = p.duration_minutes;
    document.getElementById('polDataMb').value = p.data_limit_mb ?? 0;
    document.getElementById('polDown').value = p.down_kbps;
    document.getElementById('polUp').value = p.up_kbps;
    document.getElementById('polCancelBtn')?.classList.remove('hidden');
  });

  document.getElementById('policyForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('polId').value;
    const payload = {
      name: document.getElementById('polName').value,
      duration_minutes: Number(document.getElementById('polDuration').value),
      data_limit_mb: Number(document.getElementById('polDataMb').value) || 0,
      down_kbps: Number(document.getElementById('polDown').value),
      up_kbps: Number(document.getElementById('polUp').value)
    };
    if (id) {
      await api(`/api/admin/wifi/policies/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await api('/api/admin/wifi/policies', { method: 'POST', body: JSON.stringify(payload) });
    }
    resetPolicyForm();
    await refreshAll();
  });

  document.getElementById('voucherForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/admin/wifi/vouchers', {
      method: 'POST',
      body: JSON.stringify({
        code: document.getElementById('vCode').value,
        policy_id: Number(document.getElementById('vPolicy').value),
        room_number: document.getElementById('vRoom').value,
        guest_lastname: document.getElementById('vLast').value,
        max_uses: Number(document.getElementById('vUses').value) || 1
      })
    });
    document.getElementById('vCode').value = '';
    document.getElementById('vRoom').value = '';
    document.getElementById('vLast').value = '';
    await refreshAll();
  });

  document.getElementById('vouchersTable')?.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-voucher]');
    if (!del) return;
    await api(`/api/admin/wifi/vouchers/${del.dataset.delVoucher}`, { method: 'DELETE' });
    await refreshAll();
  });

  document.getElementById('wifiSessionsTable')?.addEventListener('click', async (e) => {
    const rev = e.target.closest('[data-revoke-session]');
    if (rev) {
      await api(`/api/admin/wifi/sessions/${rev.dataset.revokeSession}/revoke`, { method: 'POST' });
      await refreshAll();
      return;
    }
    const rst = e.target.closest('[data-reset-quota]');
    if (rst) {
      await api(`/api/admin/wifi/sessions/${rst.dataset.resetQuota}/reset-quota`, { method: 'POST' });
      await refreshAll();
    }
  });

  document.getElementById('mikrotikForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        mikrotik_mode: document.getElementById('mkMode').value,
        mikrotik_url: document.getElementById('mkUrl').value,
        mikrotik_user: document.getElementById('mkUser').value,
        mikrotik_pass: document.getElementById('mkPass').value,
        mikrotik_hotspot: document.getElementById('mkHotspot').value,
        walled_garden_hosts: document.getElementById('mkWalled').value
      })
    });
    await refreshAll();
    alert('MikroTik settings updated.');
  });

  document.getElementById('settingsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        hotel_name: document.getElementById('setHotelName').value,
        tagline: document.getElementById('setTagline').value,
        currency: document.getElementById('setCurrency').value,
        ordering_enabled: document.getElementById('setOrdering').value === '1',
        integration_webhook_url: document.getElementById('setWebhook').value,
        integration_api_key: document.getElementById('setApiKey').value
      })
    });
    await refreshAll();
    alert('Settings saved.');
  });

  document.getElementById('passwordForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = document.getElementById('newAdminPass').value;
    await api('/api/admin/password', { method: 'POST', body: JSON.stringify({ password: pass }) });
    document.getElementById('newAdminPass').value = '';
    alert('Admin password updated.');
  });

  refreshAll().catch((err) => console.error(err));
})();
