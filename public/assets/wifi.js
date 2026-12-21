(() => {
  const tabs = document.querySelectorAll('.tab-btn');
  const forms = document.querySelectorAll('.wifi-form');
  const errBox = document.getElementById('wifiError');
  const okBox = document.getElementById('wifiSuccess');
  const authPanels = document.getElementById('wifiAuthPanels');

  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      tabs.forEach((b) => b.classList.toggle('active', b === btn));
      forms.forEach((f) => f.classList.toggle('hidden', f.id !== `form-${target}`));
      errBox?.classList.add('hidden');
    });
  });

  function submitChapToMikrotik(chapRedirect) {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = chapRedirect.actionUrl;
    for (const [k, v] of Object.entries(chapRedirect.fields || {})) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = k;
      input.value = v;
      form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
  }

  forms.forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox?.classList.add('hidden');
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;

      const payload = {
        auth_method: form.dataset.method,
        mac: document.getElementById('mkMac')?.value || '',
        ip: document.getElementById('mkIp')?.value || '',
        link_login_only: document.getElementById('mkLinkLoginOnly')?.value || '',
        link_orig: document.getElementById('mkLinkOrig')?.value || '',
        chap_id: document.getElementById('mkChapId')?.value || '',
        chap_challenge: document.getElementById('mkChapChallenge')?.value || ''
      };

      for (const el of form.elements) {
        if (el.name) payload[el.name] = el.value.trim();
      }

      try {
        const res = await fetch('/api/wifi/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Authentication failed');

        if (data.chapRedirect && data.chapRedirect.actionUrl) {
          submitChapToMikrotik(data.chapRedirect);
          return;
        }

        const menuHref = document.getElementById('menuFallbackHref')?.value || '/menu';
        const mbps = Math.round((data.session.down_kbps || 15000) / 1000);
        const mins = data.session.duration_minutes || 240;
        authPanels?.classList.add('hidden');
        okBox.classList.remove('hidden');
        okBox.innerHTML = `
          <div class="pill pill-ok" style="margin-bottom:8px">● Connected to Guest Wi-Fi</div>
          <h2 class="serif" style="margin:0 0 6px;font-size:1.25rem">Access Granted (${data.session.policy_name})</h2>
          <p style="margin:0 0 10px;font-size:.86rem;color:var(--muted)">
            Speed limit: <strong>${mbps} Mbps</strong> · Session: <strong>${Math.round(mins / 60)}h</strong><br>
            <span>${data.routerResult?.message || data.routerResult?.error || ''}</span>
          </p>
          <a href="${menuHref}" class="btn btn-gold" style="width:100%">Explore Food &amp; Drinks Menu →</a>
        `;
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  });
})();
