// assistant-panel.js - Floating in-app business assistant.
// Uses the same /api/ai/assistant endpoint that answers WhatsApp replies.
(function () {
  'use strict';

  const MAX_HISTORY = 10;
  const history = [];
  let busy = false;
  let initialized = false;

  function esc(value) {
    if (window.Icons && window.Icons.esc) return window.Icons.esc(value);
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatAnswer(text) {
    const normalized = String(text || 'No answer returned.')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(line => line.replace(/^\s*[-*]\s+/, '• '))
      .join('\n');
    const safe = esc(normalized)
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>')
      .replace(/_([^_\n]+)_/g, '<em>$1</em>')
      .replace(/\*/g, '');
    return safe.replace(/\n/g, '<br>');
  }

  function messagesEl() {
    return document.getElementById('assistantMessages');
  }

  function scrollToEnd() {
    const box = messagesEl();
    if (box) box.scrollTop = box.scrollHeight;
  }

  function addMessage(role, content, meta) {
    const box = messagesEl();
    if (!box) return;
    const wrap = document.createElement('div');
    wrap.className = `assistant-msg assistant-msg-${role}`;
    const bubble = document.createElement('div');
    bubble.className = 'assistant-bubble';
    bubble.innerHTML = formatAnswer(content);
    wrap.appendChild(bubble);
    if (meta) {
      const tag = document.createElement('span');
      tag.className = 'assistant-meta' + (meta === 'nvidia' ? ' is-live' : '');
      tag.textContent = meta === 'nvidia' ? 'Live AI' : 'Store summary';
      wrap.appendChild(tag);
    }
    box.appendChild(wrap);
    scrollToEnd();
  }

  function addTyping() {
    const box = messagesEl();
    if (!box) return null;
    const wrap = document.createElement('div');
    wrap.className = 'assistant-msg assistant-msg-assistant assistant-typing';
    wrap.innerHTML = '<div class="assistant-bubble"><span></span><span></span><span></span></div>';
    box.appendChild(wrap);
    scrollToEnd();
    return wrap;
  }

  function setStatus(text, live) {
    const el = document.getElementById('assistantStatus');
    if (el) el.textContent = text;
    const panel = document.getElementById('assistantPanel');
    if (panel) panel.classList.toggle('is-live', Boolean(live));
  }

  function openPanel() {
    const panel = document.getElementById('assistantPanel');
    const launcher = document.getElementById('assistantLauncher');
    if (!panel) return;
    panel.classList.add('is-open');
    panel.setAttribute('aria-hidden', 'false');
    if (launcher) {
      launcher.classList.add('is-hidden');
      launcher.setAttribute('aria-expanded', 'true');
    }
    const input = document.getElementById('assistantInput');
    if (input && window.matchMedia('(min-width: 901px)').matches) {
      setTimeout(() => input.focus(), 120);
    }
    scrollToEnd();
  }

  function closePanel() {
    const panel = document.getElementById('assistantPanel');
    const launcher = document.getElementById('assistantLauncher');
    if (!panel) return;
    panel.classList.remove('is-open');
    panel.setAttribute('aria-hidden', 'true');
    if (launcher) {
      launcher.classList.remove('is-hidden');
      launcher.setAttribute('aria-expanded', 'false');
    }
  }

  function togglePanel() {
    const panel = document.getElementById('assistantPanel');
    if (panel && panel.classList.contains('is-open')) closePanel();
    else openPanel();
  }

  async function ask(question) {
    const text = String(question || '').trim();
    if (!text || busy) return;

    busy = true;
    const input = document.getElementById('assistantInput');
    const sendBtn = document.getElementById('assistantSend');
    if (input) input.value = '';
    if (sendBtn) sendBtn.disabled = true;

    addMessage('user', text);
    history.push({ role: 'user', content: text });
    if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY);
    const typing = addTyping();
    setStatus('Checking live data…', false);

    try {
      const res = await fetch('/api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, history })
      });
      const data = await res.json();
      if (typing) typing.remove();
      if (!data.success) throw new Error(data.message || 'Assistant is unavailable.');

      const answer = data.answer || 'I could not find an answer for that.';
      addMessage('assistant', answer, data.source);
      history.push({ role: 'assistant', content: answer });
      if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY);
      setStatus(data.source === 'nvidia' ? 'Live AI · store data' : 'Store summary', data.source === 'nvidia');
    } catch (err) {
      if (typing) typing.remove();
      addMessage('assistant', `I could not reach the assistant right now: ${err.message}`);
      setStatus('Offline', false);
    } finally {
      busy = false;
      if (sendBtn) sendBtn.disabled = false;
      if (input && window.matchMedia('(min-width: 901px)').matches) input.focus();
    }
  }

  function init() {
    if (initialized) return;
    initialized = true;

    const launcher = document.getElementById('assistantLauncher');
    const closeBtn = document.getElementById('assistantClose');
    const form = document.getElementById('assistantForm');
    const input = document.getElementById('assistantInput');
    const suggestions = document.getElementById('assistantSuggestions');

    if (launcher) launcher.addEventListener('click', openPanel);
    if (closeBtn) closeBtn.addEventListener('click', closePanel);

    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (input) ask(input.value);
      });
    }

    if (suggestions) {
      suggestions.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-assistant-prompt]');
        if (!btn) return;
        ask(btn.getAttribute('data-assistant-prompt'));
      });
    }

    document.querySelectorAll('[data-assistant-open]').forEach(el => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        openPanel();
      });
    });

    document.addEventListener('keydown', (e) => {
      const panel = document.getElementById('assistantPanel');
      if (e.key === 'Escape' && panel && panel.classList.contains('is-open')) {
        closePanel();
      }
    });

    addMessage(
      'assistant',
      'Hi! I am Aslan AI. Ask me about sales, stock, prices, expiry or recent orders. The same answers work on WhatsApp.'
    );
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.AssistantPanel = {
    open: openPanel,
    close: closePanel,
    toggle: togglePanel,
    ask
  };
})();
