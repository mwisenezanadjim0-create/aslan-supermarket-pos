// public/js/dashboard.js - Redesigned Dashboard Controller (KPIs, Sales Overview Chart, Inventory Overview, Recent Sales)

(function(window) {
  'use strict';

  const HOUR_SLOTS = [
    { hour: 0, label: '12AM' },
    { hour: 1, label: '1AM' },
    { hour: 2, label: '2AM' },
    { hour: 3, label: '3AM' },
    { hour: 4, label: '4AM' },
    { hour: 5, label: '5AM' },
    { hour: 6, label: '6AM' },
    { hour: 7, label: '7AM' },
    { hour: 8, label: '8AM' },
    { hour: 9, label: '9AM' },
    { hour: 10, label: '10AM' }
  ];

  const PASTEL_CLASSES = ['pastel-blue', 'pastel-yellow', 'pastel-green', 'pastel-purple'];
  const CAT_ICONS = ['shopping-basket', 'droplets', 'package', 'sparkles'];

  let state = {
    range: 'today',
    from: '',
    to: '',
    selectedHour: null,
    hourlyData: [],
    allOrders: [],
    filteredOrders: [],
    page: 1,
    pageSize: 10,
    searchTerm: '',
    sortKey: 'created_at',
    sortDir: 'desc',
    currency: 'RWF'
  };

  function toIsoDate(d) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function computeDateRange(rangeKey) {
    const now = new Date();
    const todayStr = toIsoDate(now);

    if (rangeKey === 'today') {
      return { from: todayStr, to: todayStr, label: 'Today', subtitle: "Today's revenue" };
    }
    if (rangeKey === 'yesterday') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const yStr = toIsoDate(y);
      return { from: yStr, to: yStr, label: 'Yesterday', subtitle: "Yesterday's revenue" };
    }
    if (rangeKey === 'last7') {
      const s = new Date(now);
      s.setDate(s.getDate() - 6);
      return { from: toIsoDate(s), to: todayStr, label: 'Last 7 days', subtitle: 'Last 7 days revenue' };
    }
    if (rangeKey === 'last30') {
      const s = new Date(now);
      s.setDate(s.getDate() - 29);
      return { from: toIsoDate(s), to: todayStr, label: 'Last 30 days', subtitle: 'Last 30 days revenue' };
    }
    if (rangeKey === 'month') {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      return { from: toIsoDate(s), to: todayStr, label: 'This month', subtitle: "This month's revenue" };
    }
    return {
      from: state.from || todayStr,
      to: state.to || todayStr,
      label: state.from && state.to ? `${state.from} → ${state.to}` : 'Custom',
      subtitle: 'Selected range revenue'
    };
  }

  function formatCompactNumber(num) {
    const n = Number(num) || 0;
    if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(Math.round(n));
  }

  function formatRwf(amount) {
    const cur = state.currency || 'RWF';
    return `${cur} ${Math.round(Number(amount) || 0).toLocaleString()}`;
  }

  function init() {
    const initial = computeDateRange('today');
    state.from = initial.from;
    state.to = initial.to;

    bindEvents();
    updateOnlineIndicator();
    window.addEventListener('online', updateOnlineIndicator);
    window.addEventListener('offline', updateOnlineIndicator);

    load();
  }

  function updateOnlineIndicator() {
    const el = document.getElementById('dashOnlineText');
    if (el) el.textContent = navigator.onLine ? 'Online' : 'Offline';
  }

  function bindEvents() {
    // Store back button -> POS Register
    const btnStoreBack = document.getElementById('btnStoreBack');
    if (btnStoreBack) {
      btnStoreBack.addEventListener('click', () => {
        if (window.App && window.App.switchTab) window.App.switchTab('pos');
      });
    }

    // Store ID link -> Network Pairing modal
    const btnNetLink = document.getElementById('btnDashNetworkLink');
    if (btnNetLink) {
      btnNetLink.addEventListener('click', () => {
        const m = document.getElementById('networkModal');
        if (m) m.style.display = 'flex';
      });
    }

    // Store three-dot menu
    const btnMore = document.getElementById('btnStoreMoreMenu');
    const moreDrop = document.getElementById('storeMoreDropdown');
    if (btnMore && moreDrop) {
      btnMore.addEventListener('click', (e) => {
        e.stopPropagation();
        moreDrop.classList.toggle('open');
      });
      document.addEventListener('click', (e) => {
        if (!moreDrop.contains(e.target) && !btnMore.contains(e.target)) {
          moreDrop.classList.remove('open');
        }
      });
      moreDrop.querySelectorAll('[data-store-action]').forEach(btn => {
        btn.addEventListener('click', () => {
          const action = btn.getAttribute('data-store-action');
          moreDrop.classList.remove('open');
          if (action === 'settings' && window.App) window.App.switchTab('settings');
          if (action === 'network') {
            const m = document.getElementById('networkModal');
            if (m) m.style.display = 'flex';
          }
          if (action === 'hardware') {
            const m = document.getElementById('hardwareTestModal');
            if (m) m.style.display = 'flex';
          }
          if (action === 'backup') {
            const b = document.getElementById('btnDownloadBackup');
            if (b) b.click();
          }
        });
      });
    }

    // Secondary Navigation Pills
    document.querySelectorAll('#dashSecondaryPills .sec-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        const sec = pill.getAttribute('data-sec');
        document.querySelectorAll('#dashSecondaryPills .sec-pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');

        if (sec === 'overview') return;
        if (sec === 'sales' || sec === 'customers') {
          if (window.App) window.App.switchTab('history');
          if (sec === 'customers') {
            const hs = document.getElementById('historySearchInput');
            if (hs) setTimeout(() => hs.focus(), 80);
          }
        } else if (sec === 'products' || sec === 'categories' || sec === 'inventory' || sec === 'suppliers') {
          if (window.App) window.App.switchTab('inventory');
          if (sec === 'categories') {
            const sel = document.getElementById('invCategorySelect');
            if (sel) setTimeout(() => sel.focus(), 80);
          } else if (sec === 'suppliers') {
            const inp = document.getElementById('invSearchInput');
            if (inp) setTimeout(() => inp.focus(), 80);
          }
        }
      });
    });

    // Date filter dropdown
    const btnDate = document.getElementById('btnDashDateFilter');
    const dateDrop = document.getElementById('dashDateDropdown');
    if (btnDate && dateDrop) {
      btnDate.addEventListener('click', (e) => {
        e.stopPropagation();
        dateDrop.classList.toggle('open');
      });
      document.addEventListener('click', (e) => {
        if (!dateDrop.contains(e.target) && !btnDate.contains(e.target)) {
          dateDrop.classList.remove('open');
        }
      });

      dateDrop.querySelectorAll('.date-preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const r = btn.getAttribute('data-range');
          dateDrop.querySelectorAll('.date-preset-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          state.range = r;
          const info = computeDateRange(r);
          state.from = info.from;
          state.to = info.to;
          state.selectedHour = null;
          state.page = 1;
          const lbl = document.getElementById('dashDateLabel');
          if (lbl) lbl.textContent = info.label;
          const sub = document.getElementById('kpiSalesSubtitle');
          if (sub) sub.textContent = info.subtitle;
          dateDrop.classList.remove('open');
          load();
        });
      });

      const btnApplyCustom = document.getElementById('btnApplyCustomDate');
      if (btnApplyCustom) {
        btnApplyCustom.addEventListener('click', () => {
          const f = document.getElementById('dashDateFrom')?.value;
          const t = document.getElementById('dashDateTo')?.value;
          if (!f || !t) return;
          state.range = 'custom';
          state.from = f;
          state.to = t;
          state.selectedHour = null;
          state.page = 1;
          dateDrop.querySelectorAll('.date-preset-btn').forEach(b => b.classList.remove('active'));
          const lbl = document.getElementById('dashDateLabel');
          if (lbl) lbl.textContent = `${f} → ${t}`;
          const sub = document.getElementById('kpiSalesSubtitle');
          if (sub) sub.textContent = 'Selected range revenue';
          dateDrop.classList.remove('open');
          load();
        });
      }
    }

    // Recent Sales search, limit, pagination, export, sort
    const searchEl = document.getElementById('dashSalesSearch');
    if (searchEl) {
      searchEl.addEventListener('input', () => {
        state.searchTerm = searchEl.value.trim().toLowerCase();
        state.page = 1;
        applyOrdersFilterAndRender();
      });
    }

    const limitEl = document.getElementById('dashSalesLimit');
    if (limitEl) {
      limitEl.addEventListener('change', () => {
        state.pageSize = parseInt(limitEl.value, 10) || 10;
        state.page = 1;
        applyOrdersFilterAndRender();
      });
    }

    const btnPrev = document.getElementById('btnDashSalesPrev');
    const btnNext = document.getElementById('btnDashSalesNext');
    if (btnPrev) {
      btnPrev.addEventListener('click', () => {
        if (state.page > 1) {
          state.page--;
          applyOrdersFilterAndRender();
        }
      });
    }
    if (btnNext) {
      btnNext.addEventListener('click', () => {
        const maxPage = Math.max(1, Math.ceil(state.filteredOrders.length / state.pageSize));
        if (state.page < maxPage) {
          state.page++;
          applyOrdersFilterAndRender();
        }
      });
    }

    const btnExport = document.getElementById('btnDashExportSalesCSV');
    if (btnExport) {
      btnExport.addEventListener('click', exportRecentSalesCSV);
    }

    document.querySelectorAll('.dash-sales-table th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortKey = key;
          state.sortDir = 'desc';
        }
        applyOrdersFilterAndRender();
      });
    });
  }

  async function load() {
    try {
      const [dashRes, prodRes, ordersRes, settingsRes] = await Promise.all([
        fetch(`/api/dashboard?from=${encodeURIComponent(state.from)}&to=${encodeURIComponent(state.to)}`),
        fetch('/api/products?filter=all'),
        fetch(`/api/orders?limit=200&from=${encodeURIComponent(state.from)}&to=${encodeURIComponent(state.to)}`),
        fetch('/api/settings')
      ]);

      const [dashData, prodData, ordersData, settingsData] = await Promise.all([
        dashRes.json(),
        prodRes.json(),
        ordersRes.json(),
        settingsRes.json()
      ]);

      if (settingsData.success && settingsData.settings) {
        const s = settingsData.settings;
        if (s.currency_symbol) state.currency = s.currency_symbol;
        const storeNameEl = document.getElementById('dashStoreName');
        if (storeNameEl && s.store_name) storeNameEl.textContent = s.store_name.toUpperCase();
        const storeLocEl = document.getElementById('dashStoreLocation');
        if (storeLocEl && s.store_address) storeLocEl.textContent = s.store_address;
      }

      if (dashData.success) {
        renderKPIs(dashData.kpis || {});
        state.hourlyData = dashData.hourly || [];
        renderSalesChart(state.hourlyData);
      }

      if (prodData.success) {
        renderInventoryOverview(prodData.products || []);
      }

      if (ordersData.success) {
        state.allOrders = ordersData.orders || [];
        applyOrdersFilterAndRender();
      }
    } catch (err) {
      console.error('Dashboard load error:', err);
    }
  }

  function renderKPIs(kpis) {
    const totalSales = Number(kpis.total_sales || 0);
    const totalOrders = Number(kpis.total_orders || 0);
    const completed = Number(kpis.completed_orders || 0);
    const pending = Number(kpis.pending_orders || 0);
    const allTime = Number(kpis.all_time_orders || totalOrders);
    const uniqueCustomers = Number(kpis.unique_customers || 0);

    const elSales = document.getElementById('kpiSalesTotal');
    if (elSales) elSales.textContent = formatRwf(totalSales);

    const elTxRatio = document.getElementById('kpiTxRatio');
    const elTxComp = document.getElementById('kpiTxCompleted');
    const elTxPend = document.getElementById('kpiTxPending');
    const elTxProg = document.getElementById('kpiTxProgress');

    if (elTxRatio) elTxRatio.textContent = `${completed}/${allTime}`;
    if (elTxComp) elTxComp.textContent = String(completed);
    if (elTxPend) elTxPend.textContent = String(pending);
    const pct = totalOrders > 0 ? Math.round((completed / totalOrders) * 100) : 0;
    if (elTxProg) elTxProg.textContent = `${pct}%`;

    const elOrders = document.getElementById('kpiOrdersTotal');
    const elOrdersBadge = document.getElementById('kpiOrdersBadge');
    if (elOrders) elOrders.textContent = String(totalOrders);
    if (elOrdersBadge) {
      const pendPct = totalOrders > 0 ? Math.round((pending / totalOrders) * 100) : 0;
      elOrdersBadge.textContent = `${pendPct}% pending`;
    }

    const elCust = document.getElementById('kpiCustomersTotal');
    if (elCust) elCust.textContent = formatCompactNumber(uniqueCustomers);
  }

  function renderSalesChart(hourly) {
    const barsArea = document.getElementById('dashChartBarsArea');
    const yAxis = document.getElementById('dashChartYAxis');
    const tooltip = document.getElementById('dashChartTooltip');
    if (!barsArea || !yAxis) return;

    const hourMap = new Map();
    (hourly || []).forEach(h => hourMap.set(Number(h.hour), h));

    const slots = HOUR_SLOTS.map(s => {
      const rec = hourMap.get(s.hour) || { hour: s.hour, sales: 0, orders: 0 };
      return { hour: s.hour, label: s.label, sales: Number(rec.sales || 0), orders: Number(rec.orders || 0) };
    });

    const maxSales = Math.max(...slots.map(s => s.sales), 100);
    // Nice rounded ceiling
    const step = Math.ceil(maxSales / 4 / 100) * 100 || 25;
    const ceiling = step * 4;

    yAxis.innerHTML = [0, step, step * 2, step * 3, ceiling]
      .map(v => `<span>${formatCompactNumber(v)}</span>`)
      .join('');

    // Auto-select peak hour if none selected and there is data, else default to 5AM visual highlight when empty
    let activeHour = state.selectedHour;
    if (activeHour === null) {
      let best = slots[5]; // 5AM fallback
      let bestVal = -1;
      for (const s of slots) {
        if (s.sales > bestVal) {
          bestVal = s.sales;
          best = s;
        }
      }
      activeHour = best.hour;
    }

    // Preserve grid lines element
    const gridLinesHtml = `
      <div class="chart-grid-lines">
        <div class="chart-grid-line"></div>
        <div class="chart-grid-line"></div>
        <div class="chart-grid-line"></div>
        <div class="chart-grid-line"></div>
        <div class="chart-grid-line"></div>
      </div>
    `;

    const colsHtml = slots.map(s => {
      const pct = Math.max(12, Math.round((s.sales / ceiling) * 100));
      const isSelected = s.hour === activeHour;
      const valLabel = s.sales > 0 ? formatCompactNumber(s.sales) : '0';
      return `
        <div class="chart-bar-col ${isSelected ? 'selected' : ''}" data-hour="${s.hour}">
          <div class="chart-bar-track">
            <div class="chart-bar-fill" style="height:${pct}%;">
              <span class="chart-bar-val">${valLabel}</span>
            </div>
          </div>
          <span class="chart-bar-label">${s.label}</span>
        </div>
      `;
    }).join('');

    barsArea.innerHTML = gridLinesHtml + colsHtml;

    const hintEl = document.getElementById('dashChartHourHint');
    if (hintEl) {
      if (state.selectedHour !== null) {
        const found = slots.find(x => x.hour === state.selectedHour);
        hintEl.textContent = `Filtered: ${found ? found.label : ''} (Click again to clear)`;
      } else {
        hintEl.textContent = '12AM – 10AM (Click bar to filter)';
      }
    }

    barsArea.querySelectorAll('.chart-bar-col').forEach(col => {
      const hr = parseInt(col.getAttribute('data-hour'), 10);
      const slot = slots.find(x => x.hour === hr);

      col.addEventListener('mouseenter', (e) => {
        if (!tooltip || !slot) return;
        tooltip.textContent = `${slot.label}: ${formatRwf(slot.sales)} (${slot.orders} orders)`;
        tooltip.style.display = 'block';
        const rect = barsArea.getBoundingClientRect();
        const colRect = col.getBoundingClientRect();
        tooltip.style.left = `${Math.max(8, colRect.left - rect.left + 10)}px`;
        tooltip.style.top = `${Math.max(0, colRect.top - rect.top - 8)}px`;
      });

      col.addEventListener('mouseleave', () => {
        if (tooltip) tooltip.style.display = 'none';
      });

      col.addEventListener('click', () => {
        state.selectedHour = state.selectedHour === hr ? null : hr;
        state.page = 1;
        renderSalesChart(state.hourlyData);
        applyOrdersFilterAndRender();
      });
    });
  }

  function renderInventoryOverview(products) {
    const listEl = document.getElementById('dashInventoryOverviewList');
    const countPill = document.getElementById('dashInvCatCount');
    if (!listEl) return;

    const catMap = new Map();
    for (const p of products) {
      const cat = (p.category || 'General').trim() || 'General';
      if (!catMap.has(cat)) {
        catMap.set(cat, { name: cat, itemCount: 0, totalStock: 0, targetStock: 0, retailValue: 0 });
      }
      const entry = catMap.get(cat);
      entry.itemCount += 1;
      const stk = Number(p.stock || 0);
      const thr = Math.max(Number(p.low_stock_threshold || 5) * 4, stk, 20);
      entry.totalStock += stk;
      entry.targetStock += thr;
      entry.retailValue += stk * Number(p.selling_price || 0);
    }

    const categories = Array.from(catMap.values())
      .sort((a, b) => b.totalStock - a.totalStock)
      .slice(0, 4);

    if (countPill) {
      countPill.textContent = `${catMap.size} Categories`;
    }

    const svg = window.Icons ? window.Icons.svg : (() => '');
    const esc = window.Icons ? window.Icons.esc : (s => s);

    if (categories.length === 0) {
      listEl.innerHTML = `<div style="text-align:center; color:#858585; font-size:12.5px; padding:24px 0;">No inventory categories found. Add products in Inventory.</div>`;
      return;
    }

    listEl.innerHTML = categories.map((c, idx) => {
      const pastel = PASTEL_CLASSES[idx % PASTEL_CLASSES.length];
      const iconName = CAT_ICONS[idx % CAT_ICONS.length];
      return `
        <div class="inv-cat-row" data-category="${esc(c.name)}">
          <div class="inv-cat-left">
            <div class="inv-cat-icon-box ${pastel}">${svg(iconName, '', 16)}</div>
            <div class="inv-cat-info">
              <div class="inv-cat-name">${esc(c.name)}</div>
              <div class="inv-cat-sub">Available: ${c.itemCount} items &bull; ${formatRwf(c.retailValue)}</div>
            </div>
          </div>
          <div class="inv-cat-right">
            <span class="inv-cat-qty">Quantity <strong>${c.totalStock}/${c.targetStock}</strong></span>
            <button type="button" class="inv-cat-more-btn" data-cat-menu="${esc(c.name)}" title="Category actions">
              ${svg('more-vertical', '', 13)}
            </button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.inv-cat-row').forEach(row => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.inv-cat-more-btn')) return;
        const cat = row.getAttribute('data-category');
        openInventoryCategory(cat);
      });
    });

    listEl.querySelectorAll('.inv-cat-more-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cat = btn.getAttribute('data-cat-menu');
        openInventoryCategory(cat);
      });
    });
  }

  function openInventoryCategory(categoryName) {
    if (window.App && window.App.switchTab) {
      window.App.switchTab('inventory');
    }
    const sel = document.getElementById('invCategorySelect');
    if (sel) {
      setTimeout(() => {
        sel.value = categoryName;
        sel.dispatchEvent(new Event('change'));
      }, 120);
    }
  }

  function applyOrdersFilterAndRender() {
    let list = [...state.allOrders];

    if (state.selectedHour !== null) {
      list = list.filter(o => {
        const dt = new Date(String(o.created_at).replace(' ', 'T'));
        return !Number.isNaN(dt.getTime()) && dt.getHours() === state.selectedHour;
      });
    }

    if (state.searchTerm) {
      const q = state.searchTerm;
      list = list.filter(o =>
        String(o.receipt_no || '').toLowerCase().includes(q) ||
        String(o.customer_name || '').toLowerCase().includes(q) ||
        String(o.cashier_name || '').toLowerCase().includes(q) ||
        String(o.payment_method || '').toLowerCase().includes(q)
      );
    }

    // Sort
    list.sort((a, b) => {
      let va = a[state.sortKey];
      let vb = b[state.sortKey];
      if (state.sortKey === 'total' || state.sortKey === 'items_count') {
        va = Number(va || 0);
        vb = Number(vb || 0);
      } else {
        va = String(va || '').toLowerCase();
        vb = String(vb || '').toLowerCase();
      }
      if (va < vb) return state.sortDir === 'asc' ? -1 : 1;
      if (va > vb) return state.sortDir === 'asc' ? 1 : -1;
      return 0;
    });

    state.filteredOrders = list;
    renderRecentSalesTable();
  }

  function renderRecentSalesTable() {
    const tbody = document.getElementById('dashRecentSalesBody');
    const pageInfo = document.getElementById('dashSalesPageInfo');
    const btnPrev = document.getElementById('btnDashSalesPrev');
    const btnNext = document.getElementById('btnDashSalesNext');
    if (!tbody) return;

    const total = state.filteredOrders.length;
    const maxPage = Math.max(1, Math.ceil(total / state.pageSize));
    if (state.page > maxPage) state.page = maxPage;

    const start = (state.page - 1) * state.pageSize;
    const slice = state.filteredOrders.slice(start, start + state.pageSize);

    const esc = window.Icons ? window.Icons.esc : (s => s);

    if (slice.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align:center; padding:24px; color:#858585;">
            No sales records found for the selected period.
          </td>
        </tr>
      `;
    } else {
      tbody.innerHTML = slice.map(o => {
        const dt = new Date(String(o.created_at).replace(' ', 'T'));
        const datePart = Number.isNaN(dt.getTime()) ? esc(o.created_at) : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const timePart = Number.isNaN(dt.getTime()) ? '' : dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const st = String(o.status || 'completed').toLowerCase();
        const stLabel = st.charAt(0).toUpperCase() + st.slice(1);
        const stClass = st === 'cancelled' ? 'cancelled' : (st === 'pending' ? 'pending' : 'completed');

        return `
          <tr data-order-id="${o.id}" title="Click to view receipt">
            <td><span class="receipt-cell-code">${esc(o.receipt_no)}</span></td>
            <td>
              <div>${datePart}</div>
              <div class="cell-sub-muted">${timePart}</div>
            </td>
            <td>${esc(o.customer_name || 'Walk-in Customer')}</td>
            <td>${esc(o.cashier_name || 'Admin')}</td>
            <td>${esc(o.payment_method || 'Cash')}</td>
            <td>${Number(o.items_count || 0)}</td>
            <td><span class="status-pill-badge ${stClass}">${esc(stLabel)}</span></td>
            <td style="text-align:right; font-weight:600;">${formatRwf(o.total)}</td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('tr[data-order-id]').forEach(tr => {
        tr.addEventListener('click', () => {
          const id = parseInt(tr.getAttribute('data-order-id'), 10);
          if (id && window.App && window.App.reprintReceipt) {
            window.App.reprintReceipt(id);
          }
        });
      });
    }

    if (pageInfo) {
      if (total === 0) {
        pageInfo.textContent = 'Showing 0 sales';
      } else {
        pageInfo.textContent = `Showing ${start + 1}–${Math.min(start + state.pageSize, total)} of ${total} sales`;
      }
    }
    if (btnPrev) btnPrev.disabled = state.page <= 1;
    if (btnNext) btnNext.disabled = state.page >= maxPage;
  }

  function exportRecentSalesCSV() {
    const rows = [
      ['Receipt', 'Date', 'Customer', 'Cashier', 'Payment Method', 'Items', 'Status', 'Total']
    ];
    for (const o of state.filteredOrders) {
      rows.push([
        o.receipt_no,
        o.created_at,
        o.customer_name || 'Walk-in Customer',
        o.cashier_name || 'Admin',
        o.payment_method || 'Cash',
        o.items_count || 0,
        o.status || 'completed',
        Math.round(Number(o.total || 0))
      ]);
    }
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `aslan-recent-sales-${state.from}-to-${state.to}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  window.Dashboard = {
    init,
    load
  };
})(window);
