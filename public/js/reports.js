// public/js/reports.js - Reports & Financial Analytics (Daily, Weekly, Monthly, Yearly)

(function(window) {
  'use strict';

  let currentPeriod = 'daily'; // daily, weekly, monthly, yearly
  let summaryData = {};
  let chartData = [];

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
    loadSummary();
    loadChart(currentPeriod);
    loadTopProducts();
    loadCategorySales();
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
    if (repDailyTotal) repDailyTotal.textContent = `${Math.round(s.daily?.total_sales || 0).toLocaleString()} RWF`;
    if (repDailyProfit) repDailyProfit.textContent = `${Math.round(s.daily?.gross_profit || 0).toLocaleString()} RWF`;
    if (repDailyOrders) repDailyOrders.textContent = s.daily?.orders_count || 0;

    // 2. Weekly
    if (repWeeklyTotal) repWeeklyTotal.textContent = `${Math.round(s.weekly?.total_sales || 0).toLocaleString()} RWF`;
    if (repWeeklyProfit) repWeeklyProfit.textContent = `${Math.round(s.weekly?.gross_profit || 0).toLocaleString()} RWF`;
    if (repWeeklyOrders) repWeeklyOrders.textContent = s.weekly?.orders_count || 0;

    // 3. Monthly
    if (repMonthlyTotal) repMonthlyTotal.textContent = `${Math.round(s.monthly?.total_sales || 0).toLocaleString()} RWF`;
    if (repMonthlyProfit) repMonthlyProfit.textContent = `${Math.round(s.monthly?.gross_profit || 0).toLocaleString()} RWF`;
    if (repMonthlyOrders) repMonthlyOrders.textContent = s.monthly?.orders_count || 0;

    // 4. Yearly
    if (repYearlyTotal) repYearlyTotal.textContent = `${Math.round(s.yearly?.total_sales || 0).toLocaleString()} RWF`;
    if (repYearlyProfit) repYearlyProfit.textContent = `${Math.round(s.yearly?.gross_profit || 0).toLocaleString()} RWF`;
    if (repYearlyOrders) repYearlyOrders.textContent = s.yearly?.orders_count || 0;
  }

  // Load and draw interactive Sales Chart
  async function loadChart(period) {
    try {
      const res = await fetch(`/api/reports/chart?period=${period}`);
      const data = await res.json();
      if (data.success) {
        chartData = data.data || [];

        // Keep the period buttons in sync with the chart being drawn.
        document.querySelectorAll('.chart-period-tabs button').forEach(b => {
          b.classList.toggle('active', b.getAttribute('data-period') === period);
        });

        // Update titles
        if (period === 'daily') {
          if (chartTitle) chartTitle.textContent = 'Daily Sales & Profit (Last 7 Days)';
          if (chartSubtitle) chartSubtitle.textContent = 'Showing revenue made day by day';
        } else if (period === 'weekly') {
          if (chartTitle) chartTitle.textContent = 'Weekly Sales & Profit (Last 8 Weeks)';
          if (chartSubtitle) chartSubtitle.textContent = 'Showing revenue made week by week';
        } else if (period === 'monthly') {
          if (chartTitle) chartTitle.textContent = 'Monthly Sales & Profit (Full Year)';
          if (chartSubtitle) chartSubtitle.textContent = 'Showing money made month by month (Jan - Dec)';
        } else if (period === 'yearly') {
          if (chartTitle) chartTitle.textContent = 'Yearly Sales & Profit Growth';
          if (chartSubtitle) chartSubtitle.textContent = 'Year-over-year revenue';
        }

        renderCanvasChart(fillPeriodGaps(chartData));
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

  // Compact axis/value labels so several points fit without crowding.
  function compactValue(value) {
    const n = Number(value) || 0;
    if (Math.abs(n) >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
    if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return Math.round(n).toLocaleString();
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

  // Draw a smooth revenue/profit curve on HTML5 Canvas
  function renderCanvasChart(items) {
    if (!chartCanvas) return;
    const ctx = chartCanvas.getContext('2d');
    const width = chartCanvas.parentElement.clientWidth || 800;
    const height = 300;

    // Scale for crisp retina displays
    const dpr = window.devicePixelRatio || 1;
    chartCanvas.width = width * dpr;
    chartCanvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, width, height);

    if (!items || items.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = '14px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No sales recorded for this period yet.', width / 2, height / 2);
      return;
    }

    const padding = { top: 46, right: 34, bottom: 52, left: 64 };
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;

    // Find max value and round the axis to human-friendly ticks
    const maxVal = Math.max(...items.map(d => Math.max(d.sales || 0, d.profit || 0, 10)));
    const gridLines = 4;
    const step = niceStep(maxVal * 1.15, gridLines);
    const roundedMax = step * gridLines;

    // Draw soft dashed horizontal grid lines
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

      ctx.fillText(compactValue(val), padding.left - 10, y + 4);
    }
    ctx.setLineDash([]);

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

    // Clip the curves to the plotting area so spline overshoot never escapes.
    ctx.save();
    ctx.beginPath();
    ctx.rect(padding.left - 2, padding.top - 6, chartW + 4, chartH + 8);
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

    // Dots + value labels
    const dense = points.length > 8;
    points.forEach((p, idx) => {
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

      // Compact labels fit at every non-zero point, even on 12-month views.
      if (!isZero) {
        ctx.fillStyle = '#151515';
        ctx.font = '600 11px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(compactValue(salesValue), p.x, p.salesY - 12);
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
    loadCategorySales
  };
})(window);
