function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPrice(cents, currency = '$') {
  return `${currency}${(Number(cents || 0) / 100).toFixed(2)}`;
}

// Inline critical CSS for instant first paint on Menu and Wi-Fi pages (< 2.5 KB)
const CRITICAL_CSS = `
:root{--bg:#faf8f5;--surface:#fff;--surface-2:#f3efe8;--ink:#18181b;--muted:#57534e;--border:#e6dfd5;--gold:#b68d40;--gold-dark:#8e6b29;--gold-soft:#f7f1e3;--ok:#15803d;--ok-soft:#eaf7ef;--serif:Georgia,"Times New Roman",serif;--sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);line-height:1.45;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}button,input,select,textarea{font:inherit;color:inherit}
.serif{font-family:var(--serif);letter-spacing:-0.01em}
.wrap{max-width:780px;margin:0 auto;padding:0 14px}
.pill{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:999px;font-size:.75rem;font-weight:600;border:1px solid var(--border);background:var(--surface)}
.pill-gold{background:var(--gold-soft);color:var(--gold-dark);border-color:#e5d2ad}
.pill-ok{background:var(--ok-soft);color:var(--ok);border-color:#bbf7d0}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:11px 16px;border-radius:11px;border:1px solid transparent;font-weight:600;cursor:pointer;transition:transform 100ms ease,background-color 140ms ease}
.btn:active{transform:scale(.985)}
.btn-dark{background:var(--ink);color:#fff}
.btn-gold{background:var(--gold);color:#fff}
.btn-outline{background:var(--surface);border-color:var(--border)}
.hidden{display:none!important}
`;

function renderMenuPage({ settings, categories, items, zone, zoneCode, wifiLink, wifiSession }) {
  const grouped = new Map();
  for (const cat of categories) {
    grouped.set(cat.id, { ...cat, items: [] });
  }
  for (const item of items) {
    if (grouped.has(item.category_id)) {
      grouped.get(item.category_id).items.push(item);
    }
  }

  const activeCategories = Array.from(grouped.values()).filter((c) => c.items.length > 0);
  const orderingEnabled = Boolean(settings.ordering_enabled);
  const zoneLabel = zone ? zone.name : (zoneCode ? zoneCode.replace(/-/g, ' ') : 'In-House Dining');

  const catPillsHtml = [
    `<button type="button" class="cat-pill active" data-cat="all">All</button>`,
    ...activeCategories.map(
      (c) => `<button type="button" class="cat-pill" data-cat="cat-${c.id}">${esc(c.name)}</button>`
    )
  ].join('');

  const sectionsHtml = activeCategories
    .map((cat) => {
      const cards = cat.items
        .map((item) => {
          const tags = item.dietary_tags
            ? item.dietary_tags
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean)
            : [];
          const tagsHtml = tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('');
          const addBtn = orderingEnabled
            ? `<button type="button" class="add-btn" data-add="${item.id}" aria-label="Add ${esc(item.name)}">+ Add</button>`
            : '';

          return `<article class="item-card" data-id="${item.id}" data-cat="cat-${cat.id}" data-name="${esc(item.name.toLowerCase())}" data-desc="${esc(item.description.toLowerCase())}" data-tags="${esc(tags.join(',').toLowerCase())}" data-price="${item.price_cents}" data-title="${esc(item.name)}">
  <img class="item-img" src="${esc(item.image_url || '/assets/food/breakfast.svg')}" alt="${esc(item.name)}" width="92" height="70" loading="lazy" decoding="async">
  <div class="item-body">
    <div class="item-top">
      <h3 class="item-title">${esc(item.name)}</h3>
      <span class="item-price">${esc(formatPrice(item.price_cents, settings.currency))}</span>
    </div>
    <p class="item-desc">${esc(item.description)}</p>
    <div class="item-foot">
      <div class="item-meta">
        <span class="prep">${item.prep_time_min} min</span>
        ${tagsHtml}
      </div>
      ${addBtn}
    </div>
  </div>
</article>`;
        })
        .join('');

      return `<section class="menu-sec" id="cat-${cat.id}" data-cat-sec="cat-${cat.id}">
  <div class="sec-head">
    <h2 class="serif">${esc(cat.name)}</h2>
    ${cat.description ? `<p>${esc(cat.description)}</p>` : ''}
  </div>
  <div class="item-grid">${cards}</div>
</section>`;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#faf8f5">
<title>${esc(settings.hotel_name)} — Digital Menu</title>
<style>${CRITICAL_CSS}
.hero{padding:18px 0 12px;border-bottom:1px solid var(--border);background:linear-gradient(180deg,#fff,#faf8f5)}
.hero-top{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap}
.brand-kicker{font-size:.72rem;text-transform:uppercase;letter-spacing:.14em;color:var(--gold-dark);font-weight:700}
.hero h1{margin:3px 0 4px;font-size:1.55rem;line-height:1.15}
.hero-sub{margin:0;color:var(--muted);font-size:.88rem}
.badges{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.sticky-nav{position:sticky;top:0;z-index:20;background:rgba(250,248,245,.95);backdrop-filter:blur(8px);border-bottom:1px solid var(--border);padding:10px 0}
.search-row{display:flex;gap:8px;margin-bottom:9px}
.search-in{flex:1;padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:#fff;font-size:.92rem}
.search-in:focus{outline:none;border-color:var(--gold)}
.diet-select{padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:#fff;font-size:.84rem}
.cat-scroll{display:flex;gap:7px;overflow-x:auto;scrollbar-width:none;padding-bottom:2px}
.cat-scroll::-webkit-scrollbar{display:none}
.cat-pill{white-space:nowrap;padding:6px 13px;border-radius:999px;border:1px solid var(--border);background:#fff;font-size:.83rem;font-weight:600;color:var(--muted);cursor:pointer}
.cat-pill.active{background:var(--ink);color:#fff;border-color:var(--ink)}
.menu-sec{padding:18px 0 6px}
.sec-head h2{margin:0;font-size:1.25rem}
.sec-head p{margin:2px 0 12px;font-size:.84rem;color:var(--muted)}
.item-grid{display:grid;grid-template-columns:1fr;gap:10px}
@media(min-width:680px){.item-grid{grid-template-columns:1fr 1fr}}
.item-card{display:flex;gap:12px;padding:11px;border-radius:14px;background:var(--surface);border:1px solid var(--border);align-items:flex-start}
.item-img{width:92px;height:70px;object-fit:cover;border-radius:10px;background:var(--surface-2);flex-shrink:0}
.item-body{flex:1;min-width:0}
.item-top{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}
.item-title{margin:0;font-size:.97rem;font-weight:650;line-height:1.25}
.item-price{font-weight:700;font-size:.94rem;color:var(--gold-dark);white-space:nowrap}
.item-desc{margin:4px 0 8px;font-size:.81rem;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.item-foot{display:flex;justify-content:space-between;align-items:center;gap:6px}
.item-meta{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
.prep,.tag{font-size:.7rem;padding:2px 7px;border-radius:999px;background:var(--surface-2);color:var(--muted)}
.add-btn{padding:5px 11px;border-radius:8px;border:1px solid var(--ink);background:var(--ink);color:#fff;font-size:.8rem;font-weight:600;cursor:pointer;white-space:nowrap}
.add-btn.in-cart{background:var(--gold);border-color:var(--gold)}
.cart-bar{position:fixed;left:0;right:0;bottom:0;z-index:30;padding:10px 14px calc(10px + env(safe-area-inset-bottom));background:rgba(255,255,255,.97);border-top:1px solid var(--border);box-shadow:0 -4px 18px rgba(0,0,0,.07)}
.cart-bar-inner{max-width:780px;margin:0 auto;display:flex;justify-content:space-between;align-items:center;gap:10px}
.modal-backdrop{position:fixed;inset:0;background:rgba(24,24,27,.45);z-index:40;display:flex;align-items:flex-end;justify-content:center}
@media(min-width:600px){.modal-backdrop{align-items:center}}
.modal{width:100%;max-width:500px;max-height:88vh;overflow-y:auto;background:#fff;border-radius:18px 18px 0 0;padding:18px}
@media(min-width:600px){.modal{border-radius:18px}}
.cart-row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 0;border-bottom:1px solid var(--border)}
.qty-box{display:inline-flex;align-items:center;gap:8px}
.qty-btn{width:28px;height:28px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);font-weight:700;cursor:pointer}
.footer-pad{padding:28px 0 96px;text-align:center;color:var(--muted);font-size:.8rem}
</style>
</head>
<body data-zone="${esc(zone ? zone.code : zoneCode || 'general')}" data-currency="${esc(settings.currency)}" data-ordering="${orderingEnabled ? '1' : '0'}">
<header class="hero">
  <div class="wrap">
    <div class="hero-top">
      <div>
        <div class="brand-kicker">Digital Dining Menu</div>
        <h1 class="serif">${esc(settings.hotel_name)}</h1>
        <p class="hero-sub">${esc(settings.tagline)}</p>
      </div>
      <a href="${esc(wifiLink)}" class="pill pill-gold">Guest Wi-Fi Portal →</a>
    </div>
    <div class="badges">
      <span class="pill">Location: <strong>${esc(zoneLabel)}</strong></span>
      <span class="pill pill-ok" id="netBadge">● Local Network · Offline Ready</span>
      ${wifiSession && wifiSession.status === 'active'
        ? `<a href="/hotspot" class="pill pill-ok">● Hotspot Unlocked (${(wifiSession.down_kbps / 1000).toFixed(1)} Mbps · ${wifiSession.data_limit_mb > 0 ? wifiSession.data_limit_mb + ' MB' : 'Unlim'})</a>`
        : (wifiSession && wifiSession.status === 'quota_exceeded'
          ? `<a href="/wifi" class="pill pill-gold">Wi-Fi MB Limit Reached · Menu Open</a>`
          : '')}
      ${orderingEnabled ? '<span class="pill">Table Ordering Open</span>' : '<span class="pill">View Only Menu</span>'}
    </div>
  </div>
</header>

<div class="sticky-nav">
  <div class="wrap">
    <div class="search-row">
      <input id="menuSearch" class="search-in" type="search" placeholder="Search dishes, coffee, drinks..." aria-label="Search menu">
      <select id="dietFilter" class="diet-select" aria-label="Filter dietary">
        <option value="">All Dietary</option>
        <option value="vegetarian">Vegetarian</option>
        <option value="vegan">Vegan</option>
        <option value="gluten-free">Gluten-Free</option>
      </select>
    </div>
    <div class="cat-scroll" id="catTabs">${catPillsHtml}</div>
  </div>
</div>

<main class="wrap" id="menuMain">
  ${sectionsHtml || '<p style="padding:30px 0;color:var(--muted)">Menu items are currently being updated.</p>'}
  <p id="emptyFilter" class="hidden" style="padding:28px 0;text-align:center;color:var(--muted)">No dishes match your search.</p>
</main>

<footer class="wrap footer-pad">
  Served fresh by ${esc(settings.hotel_name)} · Hosted locally for instant zero-internet access.
</footer>

<div id="cartBar" class="cart-bar hidden">
  <div class="cart-bar-inner">
    <div>
      <strong id="cartSummary">0 items</strong>
      <div style="font-size:.78rem;color:var(--muted)">For ${esc(zoneLabel)}</div>
    </div>
    <button type="button" id="openCartBtn" class="btn btn-dark">Review Order · <span id="cartTotal">$0.00</span></button>
  </div>
</div>

<div id="orderModal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-label="Order summary">
  <div class="modal">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <h2 class="serif" style="margin:0;font-size:1.3rem">Your Order — ${esc(zoneLabel)}</h2>
      <button type="button" id="closeModalBtn" class="btn btn-outline" style="padding:6px 11px">Close</button>
    </div>
    <div id="cartItemsList"></div>
    <form id="orderForm" style="margin-top:12px;display:grid;gap:10px">
      <div>
        <label style="display:block;font-size:.8rem;color:var(--muted);margin-bottom:4px">Guest Name / Room (optional)</label>
        <input id="guestName" class="search-in" style="width:100%" placeholder="e.g., Alex / Room 301">
      </div>
      <div>
        <label style="display:block;font-size:.8rem;color:var(--muted);margin-bottom:4px">Special Requests or Allergies</label>
        <input id="guestNote" class="search-in" style="width:100%" placeholder="e.g., No nuts, oat milk">
      </div>
      <button type="submit" id="submitOrderBtn" class="btn btn-gold" style="width:100%">Send Order to Kitchen · <span id="modalTotal">$0.00</span></button>
    </form>
    <div id="orderSuccess" class="hidden" style="padding:14px;border-radius:12px;background:var(--ok-soft);border:1px solid #bbf7d0;margin-top:12px">
      <strong style="color:var(--ok)">Order Received!</strong>
      <p id="orderSuccessText" style="margin:6px 0 0;font-size:.88rem"></p>
    </div>
  </div>
</div>

<script src="/assets/menu.js" defer></script>
</body>
</html>`;
}

function renderWifiPortalPage({ settings, policies, mikrotikParams, activeSession, zoneCode }) {
  const menuHref = zoneCode ? `/m/${encodeURIComponent(zoneCode)}` : '/menu';
  const defaultPolicy = policies.find((p) => p.id === settings.wifi_default_policy_id) || policies[0];
  const isMikrotikLive = settings.mikrotik_mode === 'mikrotik-api' || settings.mikrotik_mode === 'mikrotik-chap';

  const sessionCardHtml = activeSession
    ? `<div class="status-box">
        <div class="pill pill-ok" style="margin-bottom:8px">● Internet Access Active</div>
        <h2 class="serif" style="margin:0 0 6px;font-size:1.3rem">Welcome, ${esc(activeSession.full_name || activeSession.room_number || 'Valued Guest')}</h2>
        <p style="margin:0 0 12px;color:var(--muted);font-size:.88rem">
          Plan: <strong>${esc(activeSession.policy_name)}</strong> (${Math.round(activeSession.down_kbps / 1000)} Mbps down · ${activeSession.data_limit_mb > 0 ? `${(activeSession.bytes_used / (1024 * 1024)).toFixed(2)} / ${activeSession.data_limit_mb} MB` : 'Unlimited MB'} · expires ${esc(new Date(activeSession.expires_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))})
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <a href="${esc(menuHref)}" class="btn btn-gold" style="flex:1">Open Food & Drinks Menu</a>
          <a href="/hotspot" class="btn btn-outline">Test Speed &amp; MB</a>
          ${mikrotikParams.linkOrig ? `<a href="${esc(mikrotikParams.linkOrig)}" class="btn btn-outline">Continue to Web</a>` : ''}
        </div>
      </div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#faf8f5">
<title>${esc(settings.hotel_name)} — Guest Wi-Fi Portal</title>
<style>${CRITICAL_CSS}
.wifi-shell{min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:22px 14px}
.wifi-card{max-width:480px;width:100%;margin:0 auto;background:#fff;border:1px solid var(--border);border-radius:18px;padding:22px;box-shadow:0 10px 30px rgba(24,24,27,.06)}
.menu-cta{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 15px;border-radius:13px;background:linear-gradient(135deg,#18181b,#2e2a24);color:#fff;margin:14px 0 18px;border:1px solid #3f3a31}
.menu-cta small{display:block;color:#e7d4ae;font-size:.75rem;font-weight:500}
.tabs{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;background:var(--surface-2);padding:4px;border-radius:11px;margin-bottom:14px}
.tab-btn{border:none;background:transparent;padding:8px 6px;border-radius:8px;font-size:.82rem;font-weight:600;color:var(--muted);cursor:pointer}
.tab-btn.active{background:#fff;color:var(--ink);box-shadow:0 1px 3px rgba(0,0,0,.08)}
.field{margin-bottom:11px}
.field label{display:block;font-size:.8rem;font-weight:600;color:var(--muted);margin-bottom:4px}
.field input{width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:#fff;font-size:.94rem}
.field input:focus{outline:none;border-color:var(--gold)}
.status-box{padding:14px;border-radius:12px;background:var(--ok-soft);border:1px solid #bbf7d0;margin-bottom:14px}
.err-box{padding:11px 13px;border-radius:10px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:.86rem;margin-bottom:12px}
.router-meta{margin-top:16px;padding-top:12px;border-top:1px solid var(--border);font-size:.76rem;color:var(--muted);display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px}
</style>
</head>
<body>
<main class="wifi-shell">
  <section class="wifi-card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
      <span class="pill pill-gold">Guest Wi-Fi Access</span>
      <span class="pill">${isMikrotikLive ? 'MikroTik HotSpot' : 'Local Portal Mode'}</span>
    </div>
    <h1 class="serif" style="margin:4px 0 4px;font-size:1.55rem">${esc(settings.hotel_name)}</h1>
    <p style="margin:0;color:var(--muted);font-size:.88rem">${esc(settings.tagline)}</p>

    <a href="${esc(menuHref)}" class="menu-cta">
      <div>
        <strong style="font-size:.96rem">Browse Digital Food &amp; Drinks Menu</strong>
        <small>Hosted locally — opens instantly without internet access</small>
      </div>
      <span style="font-size:1.15rem;color:#e7d4ae">→</span>
    </a>

    ${mikrotikParams.error ? `<div class="err-box">${esc(mikrotikParams.error)}</div>` : ''}
    ${sessionCardHtml}
    <div id="wifiError" class="err-box hidden"></div>
    <div id="wifiSuccess" class="status-box hidden"></div>

    <div id="wifiAuthPanels" class="${activeSession ? 'hidden' : ''}">
      <div class="tabs" role="tablist">
        <button type="button" class="tab-btn active" data-tab="registration">Quick Connect</button>
        <button type="button" class="tab-btn" data-tab="room">Room Guest</button>
        <button type="button" class="tab-btn" data-tab="voucher">Voucher Code</button>
      </div>

      <form id="form-registration" class="wifi-form" data-method="registration">
        <div class="field">
          <label for="regName">Full Name</label>
          <input id="regName" name="full_name" required placeholder="e.g., Jordan Taylor">
        </div>
        <div class="field">
          <label for="regContact">Email or Mobile Number</label>
          <input id="regContact" name="contact" required placeholder="jordan@example.com">
        </div>
        <p style="margin:0 0 12px;font-size:.78rem;color:var(--muted)">
          Policy: <strong>${esc(defaultPolicy ? defaultPolicy.name : 'Guest Wi-Fi')}</strong>
          ${defaultPolicy ? `(${Math.round(defaultPolicy.down_kbps / 1000)} Mbps · ${Math.round(defaultPolicy.duration_minutes / 60)}h)` : ''}
        </p>
        <button type="submit" class="btn btn-dark" style="width:100%">Connect to Complimentary Wi-Fi</button>
      </form>

      <form id="form-room" class="wifi-form hidden" data-method="room">
        <div class="field">
          <label for="roomNum">Room Number</label>
          <input id="roomNum" name="room_number" required placeholder="e.g., 301">
        </div>
        <div class="field">
          <label for="roomLast">Guest Last Name</label>
          <input id="roomLast" name="guest_lastname" required placeholder="e.g., Alvarez">
        </div>
        <button type="submit" class="btn btn-dark" style="width:100%">Authenticate Room Wi-Fi</button>
      </form>

      <form id="form-voucher" class="wifi-form hidden" data-method="voucher">
        <div class="field">
          <label for="voucherCode">Access Voucher Code</label>
          <input id="voucherCode" name="voucher_code" required placeholder="e.g., VIP-2026" style="text-transform:uppercase">
        </div>
        <button type="submit" class="btn btn-dark" style="width:100%">Redeem Wi-Fi Voucher</button>
      </form>
    </div>

    <div class="router-meta">
      <span>Device: ${esc(mikrotikParams.mac || 'Auto-detected by router')}</span>
      <span>IP: ${esc(mikrotikParams.ip || 'Local Subnet')}</span>
      <a href="/hotspot" style="color:var(--gold-dark);font-weight:600">Local Hotspot Test Lab →</a>
    </div>
  </section>

  <input type="hidden" id="mkMac" value="${esc(mikrotikParams.mac)}">
  <input type="hidden" id="mkIp" value="${esc(mikrotikParams.ip)}">
  <input type="hidden" id="mkLinkLoginOnly" value="${esc(mikrotikParams.linkLoginOnly)}">
  <input type="hidden" id="mkLinkOrig" value="${esc(mikrotikParams.linkOrig)}">
  <input type="hidden" id="mkChapId" value="${esc(mikrotikParams.chapId)}">
  <input type="hidden" id="mkChapChallenge" value="${esc(mikrotikParams.chapChallenge)}">
  <input type="hidden" id="menuFallbackHref" value="${esc(menuHref)}">
</main>
<script src="/assets/wifi.js" defer></script>
</body>
</html>`;
}

function renderAdminLoginPage({ settings, errorMessage = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(settings.hotel_name)} — Admin Sign In</title>
<link rel="stylesheet" href="/assets/styles.css">
</head>
<body style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px">
  <div class="card" style="max-width:400px;width:100%;padding:26px">
    <span class="badge badge-gold" style="margin-bottom:8px">Hospitality Control</span>
    <h1 class="serif" style="margin:0 0 6px;font-size:1.5rem">${esc(settings.hotel_name)}</h1>
    <p style="margin:0 0 18px;color:var(--muted);font-size:.88rem">Sign in to manage QR Menus, Orders, and Guest Wi-Fi Policies.</p>
    ${errorMessage ? `<div style="padding:10px;border-radius:10px;background:#fef2f2;color:#b91c1c;font-size:.85rem;margin-bottom:12px">${esc(errorMessage)}</div>` : ''}
    <form method="post" action="/admin/login" style="display:grid;gap:12px">
      <div>
        <label class="label" for="u">Username</label>
        <input class="input" id="u" name="username" value="admin" required autocomplete="username">
      </div>
      <div>
        <label class="label" for="p">Password</label>
        <input class="input" id="p" name="password" type="password" required autocomplete="current-password">
      </div>
      <button type="submit" class="btn btn-primary" style="width:100%">Sign In to Dashboard</button>
    </form>
    <p style="margin:14px 0 0;font-size:.78rem;color:var(--muted)">Default credentials: <code>admin</code> / <code>hotel2026</code> (change in Settings tab).</p>
    <div style="margin-top:12px;display:flex;gap:12px;font-size:.82rem">
      <a href="/menu" style="color:var(--gold-dark);font-weight:600">View Digital Menu →</a>
      <a href="/wifi" style="color:var(--gold-dark);font-weight:600">View Wi-Fi Portal →</a>
    </div>
  </div>
</body>
</html>`;
}

function renderAdminDashboardPage({ settings }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(settings.hotel_name)} — Admin Dashboard</title>
<link rel="stylesheet" href="/assets/styles.css">
<style>
.topbar{background:#fff;border-bottom:1px solid var(--border);position:sticky;top:0;z-index:20}
.topbar-in{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 20px;flex-wrap:wrap}
.nav-tabs{display:flex;gap:6px;overflow-x:auto;padding:10px 20px;background:var(--surface-2);border-bottom:1px solid var(--border)}
.nav-tab{padding:8px 14px;border-radius:9px;border:1px solid transparent;background:transparent;font-weight:600;font-size:.86rem;color:var(--muted);cursor:pointer;white-space:nowrap}
.nav-tab.active{background:#fff;color:var(--ink);border-color:var(--border);box-shadow:0 1px 2px rgba(0,0,0,.05)}
.kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:18px 0}
.kpi{padding:15px}
.kpi small{color:var(--muted);font-size:.78rem;font-weight:600;display:block}
.kpi strong{font-size:1.55rem;display:block;margin-top:4px}
.split{display:grid;grid-template-columns:1fr;gap:16px}
@media(min-width:860px){.split{grid-template-columns:1.1fr .9fr}}
.table-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:.87rem}
th,td{text-align:left;padding:10px 10px;border-bottom:1px solid var(--border);vertical-align:middle}
th{font-size:.76rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.qr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px;margin-top:14px}
.qr-box{padding:16px;text-align:center}
.qr-svg-wrap svg{width:168px;height:168px;border:1px solid var(--border);border-radius:10px;padding:6px;background:#fff}
.code-block{background:#18181b;color:#f4f4f5;padding:12px;border-radius:10px;font-family:ui-monospace,Consolas,monospace;font-size:.78rem;overflow-x:auto;white-space:pre}
</style>
</head>
<body>
<header class="topbar">
  <div class="container-wide topbar-in">
    <div>
      <span class="badge badge-gold">Admin Console</span>
      <strong class="serif" id="hdrHotelName" style="font-size:1.2rem;margin-left:8px">${esc(settings.hotel_name)}</strong>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <a href="/menu" target="_blank" class="btn btn-outline btn-sm">Open Menu</a>
      <a href="/wifi" target="_blank" class="btn btn-outline btn-sm">Open Wi-Fi Portal</a>
      <a href="/hotspot" target="_blank" class="btn btn-outline btn-sm">Hotspot Test Lab</a>
      <button type="button" id="logoutBtn" class="btn btn-outline btn-sm">Sign Out</button>
    </div>
  </div>
  <nav class="container-wide nav-tabs" id="adminTabs">
    <button type="button" class="nav-tab active" data-panel="overview">Overview &amp; Orders</button>
    <button type="button" class="nav-tab" data-panel="menu">Menu &amp; Categories</button>
    <button type="button" class="nav-tab" data-panel="qr">Tables &amp; QR Codes</button>
    <button type="button" class="nav-tab" data-panel="wifi">Wi-Fi &amp; MikroTik</button>
    <button type="button" class="nav-tab" data-panel="integration">PMS Integration &amp; Settings</button>
  </nav>
</header>

<main class="container-wide" style="padding-bottom:50px">
  <!-- OVERVIEW -->
  <section id="panel-overview" class="admin-panel">
    <div class="kpi-grid" id="kpiGrid"></div>
    <div class="split">
      <div class="card" style="padding:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2 class="serif" style="margin:0;font-size:1.2rem">Live Food Orders</h2>
          <button type="button" class="btn btn-outline btn-sm" id="refreshOverviewBtn">Refresh</button>
        </div>
        <div class="table-wrap" id="ordersTableWrap"></div>
      </div>
      <div class="card" style="padding:16px">
        <h2 class="serif" style="margin:0 0 10px;font-size:1.2rem">Top Scanned Zones &amp; Activity</h2>
        <div id="topZonesWrap"></div>
      </div>
    </div>
  </section>

  <!-- MENU -->
  <section id="panel-menu" class="admin-panel hidden" style="padding-top:18px">
    <div class="split">
      <div class="card" style="padding:16px">
        <h2 class="serif" style="margin:0 0 12px;font-size:1.2rem" id="itemFormTitle">Add Menu Item</h2>
        <form id="itemForm" style="display:grid;gap:10px">
          <input type="hidden" id="itemId">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div><label class="label">Category</label><select id="itemCat" class="select" required></select></div>
            <div><label class="label">Item Name</label><input id="itemName" class="input" required placeholder="e.g., Saffron Risotto"></div>
          </div>
          <div><label class="label">Description</label><textarea id="itemDesc" class="textarea" rows="2" placeholder="Concise tasting notes..."></textarea></div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">
            <div><label class="label">Price (e.g. 18.50)</label><input id="itemPrice" class="input" type="number" step="0.01" min="0" required></div>
            <div><label class="label">Prep (min)</label><input id="itemPrep" class="input" type="number" min="1" value="15"></div>
            <div><label class="label">Dietary Tags</label><input id="itemTags" class="input" placeholder="Vegetarian,Gluten-Free"></div>
          </div>
          <div>
            <label class="label">Food Thumbnail (auto-optimized to lightweight WebP/JPEG)</label>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <input id="itemImageUrl" class="input" style="flex:1" value="/assets/food/breakfast.svg">
              <input id="itemImageFile" type="file" accept="image/*" style="max-width:210px">
            </div>
          </div>
          <div style="display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:.88rem"><input type="checkbox" id="itemAvailable" checked> Available now</label>
            <div style="display:flex;gap:8px">
              <button type="button" id="itemCancelBtn" class="btn btn-outline btn-sm hidden">Cancel Edit</button>
              <button type="submit" class="btn btn-primary btn-sm">Save Menu Item</button>
            </div>
          </div>
        </form>
      </div>

      <div class="card" style="padding:16px">
        <h2 class="serif" style="margin:0 0 12px;font-size:1.2rem">Categories &amp; Ordering</h2>
        <form id="catForm" style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">
          <input id="catName" class="input" style="flex:1" placeholder="New category name" required>
          <input id="catOrder" class="input" type="number" style="width:80px" value="10" title="Sort order">
          <button type="submit" class="btn btn-primary btn-sm">Add Category</button>
        </form>
        <div id="categoriesList"></div>
      </div>
    </div>

    <div class="card" style="padding:16px;margin-top:16px">
      <h2 class="serif" style="margin:0 0 10px;font-size:1.2rem">All Menu Items</h2>
      <div class="table-wrap" id="menuItemsTable"></div>
    </div>
  </section>

  <!-- QR -->
  <section id="panel-qr" class="admin-panel hidden" style="padding-top:18px">
    <div class="card" style="padding:16px;display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap">
      <form id="zoneForm" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;flex:1">
        <div><label class="label">Zone Name</label><input id="zoneName" class="input" required placeholder="e.g., Pool Cabana 05"></div>
        <div><label class="label">URL Slug (optional)</label><input id="zoneCode" class="input" placeholder="pool-cabana-05"></div>
        <div>
          <label class="label">Type</label>
          <select id="zoneType" class="select">
            <option value="table">Table</option>
            <option value="area">Hotel Area</option>
            <option value="room">Room / Suite</option>
          </select>
        </div>
        <button type="submit" class="btn btn-primary">Create QR Zone</button>
      </form>
      <a href="/admin/print-qr" target="_blank" class="btn btn-gold">Print Table Tent Cards →</a>
    </div>
    <div id="wifiQrCard" class="card" style="padding:16px;margin-top:16px;display:flex;gap:18px;align-items:center;flex-wrap:wrap"></div>
    <div id="qrGrid" class="qr-grid"></div>
  </section>

  <!-- WIFI -->
  <section id="panel-wifi" class="admin-panel hidden" style="padding-top:18px">
    <div class="split">
      <div class="card" style="padding:16px">
        <h2 class="serif" style="margin:0 0 10px;font-size:1.2rem">Wi-Fi Access Policies</h2>
        <div id="policiesList" style="margin-bottom:14px"></div>
        <form id="policyForm" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;border-top:1px solid var(--border);padding-top:12px">
          <input id="polId" type="hidden">
          <input id="polName" class="input" placeholder="Policy name" required style="grid-column:span 2">
          <div><label class="label">Duration (min)</label><input id="polDuration" class="input" type="number" value="1440" required></div>
          <div><label class="label">Data Limit (MB, 0=Unlim)</label><input id="polDataMb" class="input" type="number" min="0" value="500" required></div>
          <div><label class="label">Download (kbps)</label><input id="polDown" class="input" type="number" min="128" value="10000" required></div>
          <div><label class="label">Upload (kbps)</label><input id="polUp" class="input" type="number" min="128" value="5000" required></div>
          <div style="grid-column:span 2;display:flex;gap:8px">
            <button type="submit" id="polSaveBtn" class="btn btn-primary btn-sm" style="flex:1">Save Bandwidth &amp; MB Policy</button>
            <button type="button" id="polCancelBtn" class="btn btn-outline btn-sm hidden">Cancel</button>
          </div>
        </form>
      </div>

      <div class="card" style="padding:16px">
        <h2 class="serif" style="margin:0 0 10px;font-size:1.2rem">Generate Voucher / Room Pass</h2>
        <form id="voucherForm" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px">
          <input id="vCode" class="input" placeholder="Code (blank = auto)">
          <select id="vPolicy" class="select"></select>
          <input id="vRoom" class="input" placeholder="Room # (optional)">
          <input id="vLast" class="input" placeholder="Guest Last Name (optional)">
          <input id="vUses" class="input" type="number" min="1" value="1" placeholder="Max uses">
          <button type="submit" class="btn btn-gold btn-sm">Issue Voucher</button>
        </form>
        <div class="table-wrap" id="vouchersTable"></div>
      </div>
    </div>

    <div class="card" style="padding:16px;margin-top:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
        <h2 class="serif" style="margin:0;font-size:1.2rem">Computer Hotspot &amp; Auto-Access on QR Scan</h2>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" id="startWinHotspotBtn" class="btn btn-primary btn-sm">Start PC Hotspot</button>
          <button type="button" id="stopWinHotspotBtn" class="btn btn-outline btn-sm">Stop PC Hotspot</button>
          <a href="/hotspot" target="_blank" class="btn btn-gold btn-sm">Open Hotspot Test Lab →</a>
        </div>
      </div>
      <div id="hotspotGatewayInfo" style="font-size:.87rem;color:var(--muted);margin-bottom:12px"></div>
      <form id="autoHotspotForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;border-top:1px solid var(--border);padding-top:12px">
        <div><label class="label">Hotspot Wi-Fi Name (SSID)</label><input id="hsSsid" class="input" required></div>
        <div><label class="label">Hotspot Password (blank = Open)</label><input id="hsPass" class="input" placeholder="Min 8 chars or blank"></div>
        <div>
          <label class="label">Auto-Grant Hotspot on QR Scan</label>
          <select id="hsAutoGrant" class="select">
            <option value="1">Enabled (Scan QR -> Auto Wi-Fi + Menu)</option>
            <option value="0">Disabled (Require /wifi login)</option>
          </select>
        </div>
        <div><label class="label">Auto-Grant Policy (MB &amp; Speed)</label><select id="hsAutoPolicy" class="select"></select></div>
        <div style="grid-column:1/-1"><button type="submit" class="btn btn-primary btn-sm">Save Computer Hotspot &amp; Auto-Scan Settings</button></div>
      </form>
    </div>

    <div class="card" style="padding:16px;margin-top:16px">
      <h2 class="serif" style="margin:0 0 10px;font-size:1.2rem">Active &amp; Recent Guest Wi-Fi Sessions</h2>
      <div class="table-wrap" id="wifiSessionsTable"></div>
    </div>

    <div class="card" style="padding:16px;margin-top:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
        <h2 class="serif" style="margin:0;font-size:1.2rem">MikroTik RouterOS Captive Portal &amp; Walled Garden</h2>
        <a href="/api/admin/mikrotik/login.html" download="login.html" class="btn btn-outline btn-sm">Download MikroTik login.html</a>
      </div>
      <form id="mikrotikForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:14px">
        <div>
          <label class="label">Integration Mode</label>
          <select id="mkMode" class="select">
            <option value="simulation">Local Simulation (No Hardware)</option>
            <option value="mikrotik-chap">MikroTik HotSpot HTTP-CHAP + REST API</option>
            <option value="mikrotik-api">MikroTik RouterOS REST API Only</option>
          </select>
        </div>
        <div><label class="label">RouterOS URL</label><input id="mkUrl" class="input" placeholder="http://192.168.88.1"></div>
        <div><label class="label">API Username</label><input id="mkUser" class="input"></div>
        <div><label class="label">API Password</label><input id="mkPass" class="input" type="password" placeholder="••••••••"></div>
        <div><label class="label">HotSpot Server Name</label><input id="mkHotspot" class="input"></div>
        <div><label class="label">Walled Garden Hosts (Offline Menu)</label><input id="mkWalled" class="input"></div>
        <div style="grid-column:1/-1"><button type="submit" class="btn btn-primary btn-sm">Save Router Settings</button></div>
      </form>
      <label class="label">Generated MikroTik RouterOS Walled Garden &amp; HotSpot CLI Script</label>
      <pre id="mkScript" class="code-block"></pre>
    </div>
  </section>

  <!-- INTEGRATION & SETTINGS -->
  <section id="panel-integration" class="admin-panel hidden" style="padding-top:18px">
    <div class="split">
      <div class="card" style="padding:16px">
        <h2 class="serif" style="margin:0 0 12px;font-size:1.2rem">Hotel &amp; PMS Integration Settings</h2>
        <form id="settingsForm" style="display:grid;gap:10px">
          <div><label class="label">Hotel Name</label><input id="setHotelName" class="input" required></div>
          <div><label class="label">Tagline</label><input id="setTagline" class="input"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div><label class="label">Currency Symbol</label><input id="setCurrency" class="input" maxlength="4"></div>
            <div><label class="label">Table Food Ordering</label><select id="setOrdering" class="select"><option value="1">Enabled</option><option value="0">View-Only Menu</option></select></div>
          </div>
          <div><label class="label">PMS Webhook URL (optional)</label><input id="setWebhook" class="input" placeholder="https://pms.hotel.local/webhooks/portal"></div>
          <div><label class="label">PMS Integration API Key (X-Portal-Key)</label><input id="setApiKey" class="input"></div>
          <button type="submit" class="btn btn-primary">Save Settings</button>
        </form>
        <form id="passwordForm" style="display:flex;gap:8px;margin-top:16px;padding-top:14px;border-top:1px solid var(--border);align-items:flex-end">
          <div style="flex:1"><label class="label">Update Admin Password</label><input id="newAdminPass" class="input" type="password" minlength="6" required placeholder="Min 6 characters"></div>
          <button type="submit" class="btn btn-outline">Update Password</button>
        </form>
      </div>

      <div class="card" style="padding:16px">
        <h2 class="serif" style="margin:0 0 10px;font-size:1.2rem">PMS REST Integration Endpoints</h2>
        <p style="font-size:.86rem;color:var(--muted);margin-top:0">
          This module is designed as a standalone service that syncs cleanly with your main Hotel Management System using header <code>X-Portal-Key</code>:
        </p>
        <pre class="code-block">GET  /api/integration/summary
GET  /api/integration/menu
GET  /api/integration/orders
POST /api/integration/vouchers
     {"policy_id":2,"room_number":"502","guest_lastname":"Chen"}</pre>
      </div>
    </div>
  </section>
</main>
<script src="/assets/admin.js" defer></script>
</body>
</html>`;
}

function renderPrintableQrSheet({ settings, zones, origin, generateQrSvg, wifiQrPayload = '' }) {
  const wifiSvg = wifiQrPayload ? generateQrSvg(wifiQrPayload, { sizePx: 110 }) : '';
  const cards = zones
    .map((z) => {
      const url = `${origin}/m/${encodeURIComponent(z.code)}`;
      const svg = generateQrSvg(url, { sizePx: 165 });
      return `<div class="tent">
        <div class="kicker">${esc(settings.hotel_name)}</div>
        <h2>${esc(z.name)}</h2>
        <p class="sub">${wifiSvg ? '1. Scan to Auto-Join Wi-Fi · 2. Scan for Menu' : 'Scan for Digital Menu &amp; Auto Wi-Fi'}</p>
        <div style="display:flex;gap:10px;justify-content:center;align-items:center;flex-wrap:wrap">
          ${wifiSvg ? `<div class="qr"><div style="font-size:10px;font-weight:700;margin-bottom:4px">STEP 1: JOIN WI-FI<br><span style="color:#8e6b29">${esc(settings.hotspot_ssid)}</span></div>${wifiSvg}</div>` : ''}
          <div class="qr">${wifiSvg ? '<div style="font-size:10px;font-weight:700;margin-bottom:4px">STEP 2: OPEN MENU</div>' : ''}${svg}</div>
        </div>
        <div class="url">${esc(url)}</div>
        <div class="foot">${settings.auto_wifi_on_scan ? 'Menu scan automatically activates guest hotspot access' : 'Works instantly on hotel local Wi-Fi'}</div>
      </div>`;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(settings.hotel_name)} — Printable QR Table Cards</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f5f3ef;margin:0;padding:24px;color:#18181b}
.bar{max-width:980px;margin:0 auto 20px;display:flex;justify-content:space-between;align-items:center}
.btn{padding:10px 16px;border-radius:8px;border:none;background:#18181b;color:#fff;font-weight:600;cursor:pointer}
.grid{max-width:980px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:18px}
.tent{background:#fff;border:1px solid #d9d0c3;border-radius:16px;padding:22px;text-align:center;page-break-inside:avoid}
.kicker{font-size:11px;text-transform:uppercase;letter-spacing:.14em;color:#8e6b29;font-weight:700}
h2{font-family:Georgia,serif;margin:6px 0 4px;font-size:20px}
.sub{margin:0 0 12px;font-size:13px;color:#57534e}
.qr{display:inline-block;padding:8px;border:1px solid #e6dfd5;border-radius:12px}
.url{margin-top:10px;font-size:11px;color:#57534e;word-break:break-all}
.foot{margin-top:6px;font-size:11px;color:#8e6b29;font-weight:600}
@media print{body{background:#fff;padding:0}.bar{display:none}}
</style>
</head>
<body>
  <div class="bar">
    <strong>${esc(settings.hotel_name)} — QR Table &amp; Area Cards</strong>
    <button type="button" class="btn" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <div class="grid">${cards}</div>
</body>
</html>`;
}

function renderHotspotLabPage({ settings, lanAddresses, portalPort, proxyPort }) {
  const primaryIp = (lanAddresses[0] && lanAddresses[0].address) || '127.0.0.1';
  const addrRows = lanAddresses.length
    ? lanAddresses.map((a) => `<li><code>${esc(a.address)}:${proxyPort}</code> (${esc(a.iface)})</li>`).join('')
    : `<li><code>127.0.0.1:${proxyPort}</code> (loopback)</li>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(settings.hotel_name)} — Local Hotspot Test Lab</title>
<link rel="stylesheet" href="/assets/styles.css">
<style>
.bar-track{height:12px;background:var(--surface-2);border:1px solid var(--border);border-radius:999px;overflow:hidden;margin:8px 0}
.bar-fill{height:100%;background:linear-gradient(90deg,var(--gold),var(--ok));width:0%;transition:width 180ms ease}
.log-box{background:#18181b;color:#e4e4e7;padding:12px;border-radius:10px;font-family:ui-monospace,Consolas,monospace;font-size:.8rem;min-height:110px;max-height:220px;overflow:auto;white-space:pre-wrap}
</style>
</head>
<body style="padding:20px 0 60px">
<main class="container" style="display:grid;gap:16px">
  <div class="card" style="padding:20px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
    <div>
      <span class="badge badge-gold">Built-in Local Hotspot Gateway</span>
      <h1 class="serif" style="margin:6px 0 4px;font-size:1.5rem">${esc(settings.hotel_name)} — Hotspot &amp; Quota Lab</h1>
      <p style="margin:0;color:var(--muted);font-size:.88rem">Test Captive Portal Login, Real Speed Throttling (kbps), Data MB Limits, and Offline Menu Access locally.</p>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <a href="/wifi" class="btn btn-primary btn-sm">Open Wi-Fi Login</a>
      <a href="/menu" class="btn btn-gold btn-sm">Open Offline Menu</a>
      <a href="/admin" class="btn btn-outline btn-sm">Admin Dashboard</a>
    </div>
  </div>

  <div class="card" style="padding:20px">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
      <h2 class="serif" style="margin:0;font-size:1.25rem">1. Current Device Hotspot Session</h2>
      <div style="display:flex;gap:8px">
        <button type="button" id="refreshStatusBtn" class="btn btn-outline btn-sm">Refresh</button>
        <button type="button" id="disconnectSelfBtn" class="btn btn-danger btn-sm hidden">Sign Out / Reset Device</button>
      </div>
    </div>
    <div id="sessionStatusBox" style="margin-top:12px">Loading session...</div>
    <div class="bar-track"><div id="quotaBarFill" class="bar-fill"></div></div>
    <div style="display:flex;justify-content:space-between;font-size:.82rem;color:var(--muted)">
      <span id="quotaText">0.00 MB used</span>
      <span id="speedText">Speed limit: —</span>
    </div>
  </div>

  <div class="card" style="padding:20px">
    <h2 class="serif" style="margin:0 0 8px;font-size:1.25rem">2. Live Speed &amp; MB Limit Enforcement Test</h2>
    <p style="margin:0 0 12px;color:var(--muted);font-size:.88rem">
      Try voucher <code>TEST-5MB</code> (5 MB cap @ 2 Mbps) on <a href="/wifi" style="color:var(--gold-dark);font-weight:600">/wifi</a>, then stream test data below to watch speed throttling and automatic cutoff at 5 MB.
    </p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <button type="button" id="checkInternetBtn" class="btn btn-outline">Test Internet Access</button>
      <button type="button" id="stream1MbBtn" class="btn btn-primary">Download 1 MB (Throttled)</button>
      <button type="button" id="stream3MbBtn" class="btn btn-gold">Download 3 MB (Throttled)</button>
      <a href="/menu" class="btn btn-outline">Verify Menu Works Without Internet →</a>
    </div>
    <div id="liveSpeedReadout" style="font-size:.9rem;font-weight:600;margin-bottom:8px;color:var(--ink)">Measured speed: idle</div>
    <div id="labLog" class="log-box">Ready. Click "Test Internet Access" before and after logging in on /wifi.</div>
  </div>

  <div class="card" style="padding:20px">
    <h2 class="serif" style="margin:0 0 8px;font-size:1.25rem">3. Connect a Real Phone via Windows Mobile Hotspot</h2>
    <p style="margin:0 0 10px;font-size:.88rem;color:var(--muted)">
      Want to test on a real phone? Turn on <strong>Windows Settings → Network &amp; Internet → Mobile hotspot</strong>, connect your phone to your PC's Wi-Fi, and set the phone's Wi-Fi HTTP Proxy to:
    </p>
    <ul style="margin:0 0 10px;padding-left:20px;font-size:.88rem">${addrRows}</ul>
    <p style="margin:0;font-size:.82rem;color:var(--muted)">
      Unauthenticated phones are redirected to <code>http://${esc(primaryIp)}:${portalPort}/wifi</code>. Once signed in, the proxy throttles speed to the policy's kbps and disconnects internet when MBs hit the policy limit, while <code>/menu</code> stays accessible.
    </p>
  </div>
</main>
<script src="/assets/hotspot.js" defer></script>
</body>
</html>`;
}

module.exports = {
  renderMenuPage,
  renderWifiPortalPage,
  renderAdminLoginPage,
  renderAdminDashboardPage,
  renderPrintableQrSheet,
  renderHotspotLabPage
};
