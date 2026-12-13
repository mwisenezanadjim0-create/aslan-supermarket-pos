// whatsapp-settings.js - WhatsApp report card in Store Settings.
(function () {
  'use strict';

  const KIND_LABELS = {
    'daily-report': 'Daily report',
    'out-of-stock': 'Out-of-stock alert',
    'test': 'Test message',
    'chat-reply': 'Chat reply',
    'incoming': 'Incoming chat',
    'text': 'Message'
  };

  const STATUS_LABELS = {
    sent: 'Sent',
    preview: 'Preview',
    failed: 'Failed',
    ignored: 'Ignored'
  };

  let latest = null;

  function esc(value) {
    if (window.Icons && window.Icons.esc) return window.Icons.esc(value);
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function timeLabel(iso) {
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function note(message, tone) {
    const el = document.getElementById('waActionNote');
    if (!el) return;
    el.textContent = message;
    el.className = 'whatsapp-note' + (tone ? ` is-${tone}` : '');
    el.style.display = message ? 'block' : 'none';
    if (message) {
      clearTimeout(note._timer);
      note._timer = setTimeout(() => { el.style.display = 'none'; }, 6000);
    }
  }

  function renderStatus(status) {
    latest = status;
    const dot = document.getElementById('waStatusDot');
    const label = document.getElementById('waProviderLabel');
    const detail = document.getElementById('waStatusNote');
    const setup = document.getElementById('waSetupHint');

    if (dot) {
      dot.className = 'whatsapp-dot';
      if (status.mode === 'live') dot.classList.add('is-live');
      else if (!status.configured) dot.classList.add('is-preview');
      else dot.classList.add('is-error');
    }

    if (label) label.textContent = status.providerLabel || status.provider || 'WhatsApp';

    if (detail) {
      if (status.mode === 'live') {
        detail.textContent = `Connected. Reports go to ${status.recipients.length} manager number${status.recipients.length === 1 ? '' : 's'} at ${status.reportTime} (Kigali time).`;
      } else {
        detail.textContent = status.reason || 'Preview mode. Add provider credentials to send real messages.';
      }
    }

    if (setup) {
      const hints = (status.setupHints || []).map(h => `<code>${esc(h)}</code>`).join(' ');
      setup.innerHTML = status.mode === 'live'
        ? 'Messages are delivered by the provider above. Daily reports include the sales graph as an image.'
        : `Nothing is sent yet — every message is logged below so you can check wording first. ` +
          `Easiest image-capable provider: <strong>Green API</strong> or <strong>UltraMsg</strong> (scan a QR once, keep the phone online). ` +
          `Most durable: <strong>Meta WhatsApp Cloud API</strong> with approved templates. ` +
          `Then set these server environment variables: ${hints || '<code>WHATSAPP_PROVIDER</code>'}.`;
    }

    const recipients = document.getElementById('waRecipients');
    if (recipients && document.activeElement !== recipients) {
      recipients.value = (status.recipients || []).join(', ');
    }

    const time = document.getElementById('waReportTime');
    if (time) time.value = status.reportTime || '20:30';

    const alerts = document.getElementById('waAlertsEnabled');
    if (alerts) alerts.value = status.alertsEnabled ? 'true' : 'false';

    renderLog(status.log || []);
  }

  function renderLog(entries) {
    const list = document.getElementById('waLogList');
    const count = document.getElementById('waLogCount');
    if (count) count.textContent = entries.length ? `(${entries.length})` : '';

    if (!list) return;
    if (!entries.length) {
      list.innerHTML = '<p class="whatsapp-log-empty">No WhatsApp activity yet. Save your manager numbers, then send a test.</p>';
      return;
    }

    list.innerHTML = entries.map(entry => {
      const statusClass = entry.status === 'sent' ? 'is-ok'
        : entry.status === 'preview' ? 'is-preview'
        : entry.status === 'failed' ? 'is-error'
        : 'is-muted';
      return `
        <div class="whatsapp-log-row">
          <div class="whatsapp-log-main">
            <strong>${esc(KIND_LABELS[entry.kind] || entry.kind || 'Message')}</strong>
            <span>${esc(entry.to || '—')}</span>
          </div>
          <div class="whatsapp-log-side">
            <span class="whatsapp-chip ${statusClass}">${esc(STATUS_LABELS[entry.status] || entry.status || '')}</span>
            <span class="whatsapp-log-time">${esc(timeLabel(entry.at))}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  async function load() {
    try {
      const res = await fetch('/api/whatsapp/status');
      const data = await res.json();
      if (!data.success || !data.status) throw new Error(data.message || 'Could not load WhatsApp status.');
      renderStatus(data.status);
    } catch (err) {
      note('Could not load WhatsApp settings: ' + err.message, 'error');
    }
  }

  async function save() {
    const btn = document.getElementById('btnWaSave');
    const recipients = document.getElementById('waRecipients');
    const time = document.getElementById('waReportTime');
    const alerts = document.getElementById('waAlertsEnabled');
    if (!recipients) return;

    const original = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Saving…';
    }

    try {
      const res = await fetch('/api/whatsapp/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipients: recipients.value,
          reportTime: time ? time.value : '',
          alertsEnabled: alerts ? alerts.value === 'true' : true
        })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Could not save WhatsApp settings.');
      note(data.message || 'WhatsApp settings saved.', 'ok');
      if (data.status) renderStatus(data.status);
      else await load();
    } catch (err) {
      note(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = original;
      }
    }
  }

  async function sendTest() {
    const btn = document.getElementById('btnWaTest');
    const original = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Sending…';
    }
    try {
      const res = await fetch('/api/whatsapp/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Test failed.');
      const failed = (data.results || []).filter(r => !r.ok);
      if (data.mode === 'preview') {
        note('Preview mode: test captured in Recent WhatsApp activity. Add credentials to deliver it.', 'preview');
      } else if (failed.length) {
        note(`Sent to ${data.results.length - failed.length}, failed for ${failed.length}. Check the activity log.`, 'error');
      } else {
        note('Test message sent to all manager numbers.', 'ok');
      }
      await load();
    } catch (err) {
      note(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = original;
      }
    }
  }

  async function sendReport() {
    const btn = document.getElementById('btnWaSendReport');
    const original = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Preparing…';
    }
    try {
      const res = await fetch('/api/whatsapp/send-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true })
      });
      const data = await res.json();
      if (!data.success && !data.skipped) throw new Error(data.message || 'Could not send the report.');

      if (data.skipped) {
        note(data.message || 'Report skipped.', 'preview');
      } else if (data.mode === 'preview') {
        note(`Preview mode: today's report (${Math.round(data.snapshot.revenue).toLocaleString()} RWF) is in the activity log, including the graph.`, 'preview');
      } else {
        const failed = (data.results || []).filter(r => !r.ok).length;
        note(failed
          ? `Report failed for ${failed} number(s). Check the activity log.`
          : `Today's report was sent to ${data.recipients.length} manager number(s).`, failed ? 'error' : 'ok');
      }
      await load();
    } catch (err) {
      note(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = original;
      }
    }
  }

  async function previewReport() {
    const btn = document.getElementById('btnWaPreview');
    const panel = document.getElementById('waPreview');
    if (!panel) return;
    if (panel.style.display !== 'none') {
      panel.style.display = 'none';
      return;
    }

    const original = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Loading…';
    }
    try {
      const res = await fetch('/api/reports/daily');
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Could not build the report.');

      const text = document.getElementById('waPreviewText');
      const image = document.getElementById('waPreviewImage');
      if (text) text.textContent = data.whatsappText || '';
      if (image) image.src = `${data.chartUrl}&t=${Date.now()}`;
      panel.style.display = 'block';
      panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) {
      note(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = original;
      }
    }
  }

  function init() {
    const saveBtn = document.getElementById('btnWaSave');
    const testBtn = document.getElementById('btnWaTest');
    const reportBtn = document.getElementById('btnWaSendReport');
    const previewBtn = document.getElementById('btnWaPreview');
    const previewClose = document.getElementById('btnWaPreviewClose');
    const refreshBtn = document.getElementById('btnWaRefresh');

    if (saveBtn) saveBtn.addEventListener('click', save);
    if (testBtn) testBtn.addEventListener('click', sendTest);
    if (reportBtn) reportBtn.addEventListener('click', sendReport);
    if (previewBtn) previewBtn.addEventListener('click', previewReport);
    if (previewClose) {
      previewClose.addEventListener('click', () => {
        const panel = document.getElementById('waPreview');
        if (panel) panel.style.display = 'none';
      });
    }
    if (refreshBtn) refreshBtn.addEventListener('click', load);

    load();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.WhatsAppSettings = { load, save, sendTest, sendReport, previewReport };
})();
