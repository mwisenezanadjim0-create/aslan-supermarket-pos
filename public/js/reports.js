// public/js/reports.js - Reports & Financial Analytics (Daily, Weekly, Monthly, Yearly)

(function(window) {
  'use strict';

  let currentPeriod = 'daily'; // daily, weekly, monthly, yearly
  let summaryData = {};
  let chartData = [];

  // Live data: reports refresh themselves in place, so the owner never has to
  // reload the page to see a sale they just made.
  const AUTO_REFRESH_MS = 15000;
  let autoRefreshTimer = null;
  let isRefreshing = false;
  let chartAnimation = null;
  let chartRequestId = 0;
  let resizeTimer = null;
  const REDUCE_MOTION = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // DOM Elements
  let repDailyTotal, repDailyProfit, repDailyOrders;
  let repWeeklyTotal, repWeeklyProfit, repWeeklyOrders;
  let repMonthlyTotal, repMonthlyProfit, repMonthlyOrders;
  let repYearlyTotal, repYearlyProfit, repYearlyOrders;
  let repTopProductsBody, repCategorySalesBody;
  let chartCanvas, chartTitle, chartSubtitle;

  function init() {
    repDailyTotal = document.getElementById('repDailyTotal');
    repDailyProfit = document.getElementById('repDailyProfit');
    repDailyOrders = document.getElementById('repDailyOrders');

    repWeeklyTotal = document.getElementById('repWeeklyTotal');
    repWeeklyProfit = document.getElementById('repWeeklyProfit');
    repWeeklyOrders = document.getElementById('repWeeklyOrders');

    repMonthlyTotal = document.getElementById('repMonthlyTotal');
    repMonthlyProfit = document.getElementById('repMonthlyProfit');
    repMonthlyOrders = document.getElementById('repMonthlyOrders');

    repYearlyTotal = document.getElementById('repYearlyTotal');
    repYearlyProfit = document.getElementById('repYearlyProfit');
    repYearlyOrders = document.getElementById('repYearlyOrders');

    repTopProductsBody = document.getElementById('repTopProductsBody');
    repCategorySalesBody = document.getElementById('repCategorySalesBody');

    chartCanvas = document.getElementById('salesChartCanvas');
    chartTitle = document.getElementById('chartTitle');
    chartSubtitle = document.getElementById('chartSubtitle');

    setupEventListeners();
    startLiveUpdates();
    loadSummary();
    loadChart(currentPeriod);
    loadTopProducts();
    loadCategorySales();
  }

  // Keep the analytics screen current while it is open: poll gently, refresh
  // when the tab regains focus, after a sale, and when the window resizes.
  function startLiveUpdates() {
    if (autoRefreshTimer) return;

    autoRefreshTimer = setInterval(() => {
      if (!document.hidden && isReportsVisible()) refreshAll(false);
    }, AUTO_REFRESH_MS);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isReportsVisible()) refreshAll(false);
    });

    window.addEventListener('focus', () => {
      if (isReportsVisible()) refreshAll(false);
    });

    window.addEventListener('aslan:sale-completed', () => {
      if (isReportsVisible()) refreshAll(true);
    });

    window.addEventListener('resize', () => {
      if (!isReportsVisible()) return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        renderCanvasChart(fillPeriodGaps(chartData), false);
      }, 180);
    });
  }

  function isReportsVisible() {
    const view = document.getElementById('view-reports');
    return Boolean(view && view.classList.contains('active'));
  }

  // Refresh every reports panel at once. `animate` is false for quiet
  // background refreshes so the screen does not re-animate every 15 seconds.
  async function refreshAll(animate) {
    if (isRefreshing) return;
    isRefreshing = true;
    try {
      await Promise.all([
        loadSummary(),
        loadChart(currentPeriod, animate),
        loadTopProducts(),
        loadCategorySales()
      ]);
    } finally {
      isRefreshing = false;
    }
  }

  function setupEventListeners() {
    // Period buttons
    document.querySelectorAll('.chart-period-tabs button').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.chart-period-tabs button').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentPeriod = btn.getAttribute('data-period');
        loadChart(currentPeriod);
      });
    });

    // Print report
    const btnPrint = document.getElementById('btnPrintReport');
    if (btnPrint) {
      btnPrint.addEventListener('click', () => {
        document.body.classList.add('printing-report');
        window.print();
        setTimeout(() => document.body.classList.remove('printing-report'), 300);
      });
    }

    // Export CSV
    const btnExport = document.getElementById('btnExportReportCSV');
    if (btnExport) {
      btnExport.addEventListener('click', exportReportsCSV);
    }
  }

  // Fetch KPI Summary (Today, Week, Month, Year)
  async function loadSummary() {
    try {
      const res = await fetch('/api/reports/summary');
      const data = await res.json();
      if (data.success && data.summary) {
        summaryData = data.summary;
        renderKPIs(summaryData);
      }
    } catch (err) {
      console.error('Failed to load summary stats:', err);
    }
  }

  function renderKPIs(s) {
    // 1. Daily
    setKpi(repDailyTotal, s.daily?.total_sales, true);
    setKpi(repDailyProfit, s.daily?.gross_profit, true);
    setKpi(repDailyOrders, s.daily?.orders_count, false);

    // 2. Weekly
    setKpi(repWeeklyTotal, s.weekly?.total_sales, true);
    setKpi(repWeeklyProfit, s.weekly?.gross_profit, true);
    setKpi(repWeeklyOrders, s.weekly?.orders_count, false);

    // 3. Monthly
    setKpi(repMonthlyTotal, s.monthly?.total_sales, true);
    setKpi(repMonthlyProfit, s.monthly?.gross_profit, true);
    setKpi(repMonthlyOrders, s.monthly?.orders_count, false);

    // 4. Yearly
    setKpi(repYearlyTotal, s.yearly?.total_sales, true);
    setKpi(repYearlyProfit, s.yearly?.gross_profit, true);
    setKpi(repYearlyOrders, s.yearly?.orders_count, false);
  }

  // Update a KPI in place. When the value changes, roll it to the new number
  // with the same ease-out rhythm used by the rest of the interface.
  function setKpi(el, value, currency) {
    if (!el) return;
    const target = Math.round(Number(value) || 0);
    const previous = el.dataset.kpiValue === undefined ? target : Number(el.dataset.kpiValue);
    el.dataset.kpiValue = String(target);

    if (previous === target) {
      el.textContent = currency ? formatRwf(target, true) : String(target);
      return;
    }
    animateKpi(el, previous, target, currency);
  }

  function animateKpi(el, from, to, currency) {
    if (el._kpiFrame) cancelAnimationFrame(el._kpiFrame);
    if (REDUCE_MOTION || !window.requestAnimationFrame) {
      el.textContent = currency ? formatRwf(to, true) : String(to);
      return;
    }
    const start = performance.now();
    const duration = 650;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const value = Math.round(from + (to - from) * eased);
      el.textContent = currency ? formatRwf(value, true) : String(value);
      if (t < 1) {
        el._kpiFrame = requestAnimationFrame(step);
      } else {
        el._kpiFrame = null;
      }
    };
    el._kpiFrame = requestAnimationFrame(step);
  }

  // Load and draw interactive Sales Chart
  async function loadChart(period, animate = true) {
    currentPeriod = period || currentPeriod;
    const requestId = ++chartRequestId;
    try {
      const res = await fetch(`/api/reports/chart?period=${currentPeriod}`);
      const data = await res.json();
      if (requestId !== chartRequestId) return; // a newer period was picked
      if (data.success) {
        chartData = data.data || [];

        // Keep the period buttons in sync with the chart being drawn.
        document.querySelectorAll('.chart-period-tabs button').forEach(b => {
          b.classList.toggle('active', b.getAttribute('data-period') === currentPeriod);
        });

        // Update titles
        if (currentPeriod === 'daily') {
          if (chartTitle) chartTitle.textContent = 'Daily Sales & Profit (Last 7 Days)';
          if (chartSubtitle) chartSubtitle.textContent = 'Showing revenue made day by day';
        } else if (currentPeriod === 'weekly') {
          if (chartTitle) chartTitle.textContent = 'Weekly Sales & Profit (Last 8 Weeks)';
          if (chartSubtitle) chartSubtitle.textContent = 'Showing revenue made week by week';
        } else if (currentPeriod === 'monthly') {
          if (chartTitle) chartTitle.textContent = 'Monthly Sales & Profit (Full Year)';
          if (chartSubtitle) chartSubtitle.textContent = 'Showing money made month by month (Jan - Dec)';
        } else if (currentPeriod === 'yearly') {
          if (chartTitle) chartTitle.textContent = 'Yearly Sales & Profit Growth';
          if (chartSubtitle) chartSubtitle.textContent = 'Year-over-year revenue';
        }

        renderCanvasChart(fillPeriodGaps(chartData), animate);
      }
    } catch (err) {
      console.error('Failed to load chart data:', err);
    }
  }

  // Fill missing days/months so the curve shows the real period, not just the
  // days that happened to have a sale.
  function fillPeriodGaps(items) {
    if (!items || !items.length) return items;
    if (currentPeriod === 'daily') {
      const map = new Map(items.map(i => [String(i.period_label).slice(0, 10), i]));
      const out = [];
      const today = new Date();
      for (let i = 6; i >= 0; i--) {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        out.push(map.get(key) || { period_label: key, order_count: 0, sales: 0, profit: 0 });
      }
      return out;
    }
    if (currentPeriod === 'monthly') {
      const year = new Date().getFullYear();
      const map = new Map(items.map(i => [String(i.period_label).slice(0, 7), i]));
      return Array.from({ length: 12 }, (_, m) => {
        const key = `${year}-${String(m + 1).padStart(2, '0')}`;
        return map.get(key) || { period_label: key, order_count: 0, sales: 0, profit: 0 };
      });
    }
    return items;
  }

  // Amounts are always shown in full Rwandan francs — never abbreviated.
  function formatRwf(value, withSuffix) {
    const n = Math.round(Number(value) || 0);
    return `${n.toLocaleString('en-US')}${withSuffix ? ' RWF' : ''}`;
  }

  // Pick a human-friendly axis step (1, 2, 2.5, 5 or 10 × power of ten).
  function niceStep(range, count) {
    const rough = range / count;
    if (rough <= 0) return 1;
    const mag = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / mag;
    const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
    return step * mag;
  }

  function axisLabel(label, period) {
    const raw = String(label || '');
    if (period === 'daily' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const d = new Date(`${raw}T00:00:00`);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleDateString(undefined, { weekday: 'short' });
      }
    }
    if (period === 'monthly' && /^\d{4}-\d{2}$/.test(raw)) {
      const d = new Date(`${raw}-01T00:00:00`);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleDateString(undefined, { month: 'short' });
      }
    }
    if (period === 'weekly' && /^\d{4}-W\d+$/.test(raw)) return `W${raw.split('-W')[1]}`;
    return raw;
  }

  // Catmull-Rom spline converted to cubic Béziers for a soft, premium curve.
  // Control points are clamped to the plot so the curve never dips below zero.
  function traceSmoothLine(ctx, points, minY, maxY) {
    if (!points.length) return;
    const clampY = (v) => Math.min(maxY, Math.max(minY, v));
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i - 1] || points[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2] || p2;
      ctx.bezierCurveTo(
        p1.x + (p2.x - p0.x) / 6,
        clampY(p1.y + (p2.y - p0.y) / 6),
        p2.x - (p3.x - p1.x) / 6,
        clampY(p2.y - (p3.y - p1.y) / 6),
        p2.x,
        p2.y
      );
    }
    ctx.stroke();
  }

  // Draw a smooth revenue/profit curve on HTML5 Canvas. The curve animates in
  // from the left on open, and repaints in place when live data changes.
  function renderCanvasChart(items, animate = true) {
    if (!chartCanvas) return;
    if (chartAnimation) {
      cancelAnimationFrame(chartAnimation);
      chartAnimation = null;
    }

    const ctx = chartCanvas.getContext('2d');
    const containerWidth = chartCanvas.parentElement ? chartCanvas.parentElement.clientWidth : 0;
    const width = Math.max(260, Math.round(containerWidth || 800));
    // Shorter chart on phones so it fits without dominating the screen.
    const height = width < 520 ? 240 : 300;

    // Scale the backing store for crisp retina displays, but keep the CSS size
    // at the measured width/height. Without this, a devicePixelRatio of 2
    // doubles the canvas on screen and clips the right half of the chart.
    const dpr = window.devicePixelRatio || 1;
    chartCanvas.width = Math.round(width * dpr);
    chartCanvas.height = Math.round(height * dpr);
    chartCanvas.style.width = '100%';
    chartCanvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!items || items.length === 0) {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#64748b';
      ctx.font = '14px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No sales recorded for this period yet.', width / 2, height / 2);
      return;
    }

    // Find max value and round the axis to human-friendly ticks
    const maxVal = Math.max(...items.map(d => Math.max(d.sales || 0, d.profit || 0, 10)));
    const gridLines = 4;
    const step = niceStep(maxVal * 1.15, gridLines);
    const roundedMax = step * gridLines;

    // Full RWF ticks need room; measure the widest one so nothing clips.
    ctx.font = '11px -apple-system, monospace';
    let widestTick = 0;
    for (let i = 0; i <= gridLines; i++) {
      widestTick = Math.max(widestTick, ctx.measureText(formatRwf(step * i)).width);
    }
    const padding = {
      top: 46,
      right: 28,
      bottom: 52,
      left: Math.max(64, Math.ceil(widestTick) + 26)
    };
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;

    // Plot points. A single point sits in the middle of the chart.
    const stepX = items.length > 1 ? chartW / (items.length - 1) : 0;
    const points = items.map((item, idx) => {
      const x = items.length > 1
        ? padding.left + (idx * stepX)
        : padding.left + (chartW / 2);
      const salesY = padding.top + chartH - ((Number(item.sales) || 0) / roundedMax) * chartH;
      const profitY = padding.top + chartH - ((Number(item.profit) || 0) / roundedMax) * chartH;
      return { x, salesY, profitY, item };
    });
    const dense = points.length > 8;

    // Paint one frame. `progress` reveals the curve from left to right.
    const paint = (progress) => {
      const revealX = padding.left - 2 + (chartW + 4) * progress;
      ctx.clearRect(0, 0, width, height);

      // Currency caption so every tick is unambiguously in RWF.
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10px -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('RWF', padding.left - 10, padding.top - 16);

      // Soft dashed horizontal grid lines with full RWF tick values.
      ctx.strokeStyle = '#e8eaef';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 5]);
      ctx.fillStyle = '#64748b';
      ctx.font = '11px -apple-system, monospace';
      ctx.textAlign = 'right';

      for (let i = 0; i <= gridLines; i++) {
        const val = step * i;
        const y = padding.top + chartH - (i * (chartH / gridLines));

        ctx.beginPath();
        ctx.moveTo(padding.left, y);
        ctx.lineTo(padding.left + chartW, y);
        ctx.stroke();

        ctx.fillText(formatRwf(val), padding.left - 10, y + 4);
      }
      ctx.setLineDash([]);

      // Clip to the revealed slice so the chart draws itself in.
      ctx.save();
      ctx.beginPath();
      ctx.rect(padding.left - 2, padding.top - 6, Math.max(0, revealX - (padding.left - 2)), chartH + 8);
      ctx.clip();

      // Subtle area under the revenue curve
      if (points.length > 1) {
        const clampY = (v) => Math.min(padding.top + chartH, Math.max(padding.top, v));
        const area = ctx.createLinearGradient(0, padding.top, 0, padding.top + chartH);
        area.addColorStop(0, 'rgba(21, 21, 21, 0.07)');
        area.addColorStop(1, 'rgba(21, 21, 21, 0)');
        ctx.beginPath();
        ctx.moveTo(points[0].x, padding.top + chartH);
        for (let i = 0; i < points.length - 1; i++) {
          const p0 = points[i - 1] || points[i];
          const p1 = points[i];
          const p2 = points[i + 1];
          const p3 = points[i + 2] || p2;
          ctx.bezierCurveTo(
            p1.x + (p2.x - p0.x) / 6,
            clampY(p1.salesY + (p2.salesY - p0.salesY) / 6),
            p2.x - (p3.x - p1.x) / 6,
            clampY(p2.salesY - (p3.salesY - p1.salesY) / 6),
            p2.x,
            p2.salesY
          );
        }
        ctx.lineTo(points[points.length - 1].x, padding.top + chartH);
        ctx.closePath();
        ctx.fillStyle = area;
        ctx.fill();

        // Gross profit as a quiet emerald curve. When profit equals revenue it
        // sits exactly beneath the ink curve, keeping the chart clean.
        ctx.strokeStyle = 'rgba(22, 163, 74, 0.55)';
        ctx.lineWidth = 1.8;
        traceSmoothLine(ctx, points.map(p => ({ x: p.x, y: p.profitY })), padding.top, padding.top + chartH);

        // Revenue as the primary solid ink curve
        ctx.strokeStyle = '#151515';
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        traceSmoothLine(ctx, points.map(p => ({ x: p.x, y: p.salesY })), padding.top, padding.top + chartH);
      }
      ctx.restore();

      // Dots, value labels and axis labels appear as the curve reaches them.
      points.forEach((p) => {
        if (p.x > revealX + 0.5) return;

        // Profit marker first so the revenue marker stays on top when they match.
        if (Number(p.item.profit) > 0 && Math.abs(p.salesY - p.profitY) > 1) {
          ctx.beginPath();
          ctx.fillStyle = '#16a34a';
          ctx.arc(p.x, p.profitY, 3.4, 0, Math.PI * 2);
          ctx.fill();
        }

        const salesValue = Number(p.item.sales) || 0;
        const isZero = salesValue <= 0;

        ctx.beginPath();
        ctx.fillStyle = isZero ? '#cbd5e1' : '#151515';
        ctx.arc(p.x, p.salesY, isZero ? 3.2 : 4.6, 0, Math.PI * 2);
        ctx.fill();

        // Values stay in full RWF. Dense views drop the suffix (the axis
        // already says RWF) so neighbouring labels never collide.
        if (!isZero) {
          const label = dense ? formatRwf(salesValue) : formatRwf(salesValue, true);
          ctx.fillStyle = '#151515';
          ctx.font = '600 11px -apple-system, sans-serif';
          ctx.textAlign = 'center';
          const half = ctx.measureText(label).width / 2;
          const labelX = Math.min(width - half - 4, Math.max(half + 4, p.x));
          ctx.fillText(label, labelX, p.salesY - 12);
        }

        // X-axis period label
        ctx.fillStyle = '#4b5563';
        ctx.font = '11px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(axisLabel(p.item.period_label, currentPeriod), p.x, height - padding.bottom + 20);

        if (!dense) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '9px -apple-system, sans-serif';
          ctx.fillText(`${p.item.order_count} orders`, p.x, height - padding.bottom + 34);
        }
      });
    };

    if (animate === false || REDUCE_MOTION || !window.requestAnimationFrame) {
      paint(1);
      return;
    }

    const duration = 650;
    const start = performance.now();
    const frame = (now) => {
      const t = Math.min(1, (now - start) / duration);
      paint(1 - Math.pow(1 - t, 3));
      if (t < 1) {
        chartAnimation = requestAnimationFrame(frame);
      } else {
        chartAnimation = null;
      }
    };
    chartAnimation = requestAnimationFrame(frame);
  }

  // Load Top 10 Best Sellers
  async function loadTopProducts() {
    try {
      const res = await fetch('/api/reports/top-products');
      const data = await res.json();
      if (data.success && repTopProductsBody) {
        const list = data.topProducts || [];
        if (list.length === 0) {
          repTopProductsBody.innerHTML = '<tr><td colspan="5" class="text-muted" style="text-align:center;">No product sales recorded yet.</td></tr>';
          return;
        }

        repTopProductsBody.innerHTML = list.map(item => `
          <tr>
            <td>
              <div style="font-weight: 700;">${item.product_name}</div>
              <div class="text-muted" style="font-size: 0.75rem;">Barcode: #${item.barcode}</div>
            </td>
            <td><span class="badge badge-info">${item.category || 'General'}</span></td>
            <td style="text-align: center; font-weight: bold;">${item.units_sold}</td>
            <td style="text-align: right; font-weight: bold; color: #151515;">${Math.round(item.total_revenue).toLocaleString()} RWF</td>
            <td style="text-align: right; font-weight: bold; color: #15803d;">${Math.round(item.total_profit).toLocaleString()} RWF</td>
          </tr>
        `).join('');
      }
    } catch (err) {
      console.error('Failed to load top products:', err);
    }
  }

  // Load Category Sales Breakdown
  async function loadCategorySales() {
    try {
      const res = await fetch('/api/reports/categories');
      const data = await res.json();
      if (data.success && repCategorySalesBody) {
        const list = data.categories || [];
        if (list.length === 0) {
          repCategorySalesBody.innerHTML = '<tr><td colspan="4" class="text-muted" style="text-align:center;">No category data yet.</td></tr>';
          return;
        }

        const totalSalesAll = list.reduce((sum, c) => sum + c.total_revenue, 0) || 1;

        repCategorySalesBody.innerHTML = list.map(cat => {
          const pct = Math.round((cat.total_revenue / totalSalesAll) * 100);
          return `
            <tr>
              <td><strong>${cat.category}</strong></td>
              <td style="text-align: center;">${cat.units_sold}</td>
              <td style="text-align: right; font-weight: bold;">${Math.round(cat.total_revenue).toLocaleString()} RWF</td>
              <td>
                <div style="display: flex; align-items: center; gap: 6px;">
                  <div style="flex: 1; background: #e2e8f0; height: 8px; border-radius: 4px; overflow: hidden;">
                    <div style="background: #16a34a; width: ${pct}%; height: 100%;"></div>
                  </div>
                  <span style="font-size: 0.75rem; font-weight: bold; width: 32px;">${pct}%</span>
                </div>
              </td>
            </tr>
          `;
        }).join('');
      }
    } catch (err) {
      console.error('Failed to load categories:', err);
    }
  }

  // Export reports to CSV
  function exportReportsCSV() {
    if (!summaryData) return alert('No report data available.');

    let csv = '=== ASLAN SUPERMARKET FINANCIAL & SALES REPORT ===\n\n';
    csv += 'Summary Metric,Total Sales (RWF),Total Cost (RWF),Gross Profit (RWF),Orders Count\n';
    csv += `Today,${summaryData.daily?.total_sales || 0},${summaryData.daily?.total_cost || 0},${summaryData.daily?.gross_profit || 0},${summaryData.daily?.orders_count || 0}\n`;
    csv += `This Week,${summaryData.weekly?.total_sales || 0},${summaryData.weekly?.total_cost || 0},${summaryData.weekly?.gross_profit || 0},${summaryData.weekly?.orders_count || 0}\n`;
    csv += `This Month,${summaryData.monthly?.total_sales || 0},${summaryData.monthly?.total_cost || 0},${summaryData.monthly?.gross_profit || 0},${summaryData.monthly?.orders_count || 0}\n`;
    csv += `This Year,${summaryData.yearly?.total_sales || 0},${summaryData.yearly?.total_cost || 0},${summaryData.yearly?.gross_profit || 0},${summaryData.yearly?.orders_count || 0}\n\n`;

    if (chartData && chartData.length > 0) {
      csv += '=== TIME SERIES BREAKDOWN ===\n';
      csv += 'Period Label,Sales (RWF),Cost (RWF),Profit (RWF),Orders\n';
      for (const row of chartData) {
        csv += `${row.period_label},${row.sales},${row.cost},${row.profit},${row.order_count}\n`;
      }
    }

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `aslan_supermarket_sales_report_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  window.Reports = {
    init,
    loadSummary,
    loadChart,
    loadTopProducts,
    loadCategorySales,
    refreshAll,
    getPeriod: () => currentPeriod
  };
})(window);
