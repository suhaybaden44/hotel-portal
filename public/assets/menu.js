(() => {
  const body = document.body;
  const zoneCode = body.dataset.zone || 'general';
  const currency = body.dataset.currency || '$';
  const orderingEnabled = body.dataset.ordering === '1';

  const searchInput = document.getElementById('menuSearch');
  const dietFilter = document.getElementById('dietFilter');
  const catTabs = document.getElementById('catTabs');
  const emptyFilter = document.getElementById('emptyFilter');
  const cards = Array.from(document.querySelectorAll('.item-card'));
  const sections = Array.from(document.querySelectorAll('.menu-sec'));

  let activeCat = 'all';
  const cart = new Map();

  function fmt(cents) {
    return currency + (cents / 100).toFixed(2);
  }

  function applyFilters() {
    const q = (searchInput?.value || '').trim().toLowerCase();
    const diet = (dietFilter?.value || '').trim().toLowerCase();
    let visibleCount = 0;

    for (const card of cards) {
      const catMatch = activeCat === 'all' || card.dataset.cat === activeCat;
      const textMatch = !q || card.dataset.name.includes(q) || card.dataset.desc.includes(q) || card.dataset.tags.includes(q);
      const dietMatch = !diet || card.dataset.tags.includes(diet);
      const show = catMatch && textMatch && dietMatch;
      card.classList.toggle('hidden', !show);
      if (show) visibleCount++;
    }

    for (const sec of sections) {
      const hasVisible = sec.querySelector('.item-card:not(.hidden)') !== null;
      sec.classList.toggle('hidden', !hasVisible);
    }
    emptyFilter?.classList.toggle('hidden', visibleCount > 0);
  }

  catTabs?.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-pill');
    if (!btn) return;
    activeCat = btn.dataset.cat;
    for (const b of catTabs.querySelectorAll('.cat-pill')) b.classList.toggle('active', b === btn);
    applyFilters();
  });

  searchInput?.addEventListener('input', applyFilters);
  dietFilter?.addEventListener('change', applyFilters);

  // Ordering & Cart UI
  const cartBar = document.getElementById('cartBar');
  const cartSummary = document.getElementById('cartSummary');
  const cartTotal = document.getElementById('cartTotal');
  const modalTotal = document.getElementById('modalTotal');
  const orderModal = document.getElementById('orderModal');
  const cartItemsList = document.getElementById('cartItemsList');
  const orderForm = document.getElementById('orderForm');
  const orderSuccess = document.getElementById('orderSuccess');
  const orderSuccessText = document.getElementById('orderSuccessText');

  function updateCartUi() {
    if (!orderingEnabled) return;
    let totalItems = 0;
    let totalCents = 0;
    for (const entry of cart.values()) {
      totalItems += entry.qty;
      totalCents += entry.qty * entry.price;
    }
    cartBar?.classList.toggle('hidden', totalItems === 0);
    if (cartSummary) cartSummary.textContent = `${totalItems} item${totalItems === 1 ? '' : 's'}`;
    if (cartTotal) cartTotal.textContent = fmt(totalCents);
    if (modalTotal) modalTotal.textContent = fmt(totalCents);

    for (const btn of document.querySelectorAll('[data-add]')) {
      const id = Number(btn.dataset.add);
      const entry = cart.get(id);
      btn.textContent = entry ? `Added (${entry.qty})` : '+ Add';
      btn.classList.toggle('in-cart', Boolean(entry));
    }

    if (cartItemsList) {
      cartItemsList.innerHTML = '';
      for (const entry of cart.values()) {
        const row = document.createElement('div');
        row.className = 'cart-row';
        row.innerHTML = `<div><strong>${entry.title}</strong><div style="font-size:.8rem;color:var(--muted)">${fmt(entry.price)} each</div></div>
          <div class="qty-box">
            <button type="button" class="qty-btn" data-dec="${entry.id}">-</button>
            <span>${entry.qty}</span>
            <button type="button" class="qty-btn" data-inc="${entry.id}">+</button>
          </div>`;
        cartItemsList.appendChild(row);
      }
    }
  }

  document.getElementById('menuMain')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add]');
    if (!btn || !orderingEnabled) return;
    const card = btn.closest('.item-card');
    const id = Number(btn.dataset.add);
    const existing = cart.get(id);
    if (existing) {
      existing.qty++;
    } else {
      cart.set(id, {
        id,
        title: card.dataset.title,
        price: Number(card.dataset.price),
        qty: 1
      });
    }
    updateCartUi();
  });

  cartItemsList?.addEventListener('click', (e) => {
    const inc = e.target.closest('[data-inc]');
    const dec = e.target.closest('[data-dec]');
    if (inc) {
      const entry = cart.get(Number(inc.dataset.inc));
      if (entry) entry.qty++;
      updateCartUi();
    } else if (dec) {
      const id = Number(dec.dataset.dec);
      const entry = cart.get(id);
      if (entry) {
        entry.qty--;
        if (entry.qty <= 0) cart.delete(id);
      }
      if (cart.size === 0) orderModal?.classList.add('hidden');
      updateCartUi();
    }
  });

  document.getElementById('openCartBtn')?.addEventListener('click', () => {
    orderSuccess?.classList.add('hidden');
    orderForm?.classList.remove('hidden');
    orderModal?.classList.remove('hidden');
  });

  document.getElementById('closeModalBtn')?.addEventListener('click', () => {
    orderModal?.classList.add('hidden');
  });

  orderForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (cart.size === 0) return;
    const btn = document.getElementById('submitOrderBtn');
    btn.disabled = true;
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          zone_code: zoneCode,
          guest_name: document.getElementById('guestName')?.value || '',
          guest_note: document.getElementById('guestNote')?.value || '',
          items: Array.from(cart.values()).map((x) => ({ id: x.id, qty: x.qty }))
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not place order');
      cart.clear();
      updateCartUi();
      orderForm.classList.add('hidden');
      orderSuccess.classList.remove('hidden');
      orderSuccessText.textContent = `Reference ${data.order.order_ref} sent to kitchen (${fmt(data.order.total_cents)}).`;
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // Network indicator & Service Worker registration for offline resilience
  const netBadge = document.getElementById('netBadge');
  function updateNet() {
    if (!netBadge) return;
    netBadge.textContent = navigator.onLine ? '● Local Network · Offline Ready' : '● Offline Mode · Cached Menu';
  }
  window.addEventListener('online', updateNet);
  window.addEventListener('offline', updateNet);
  updateNet();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
