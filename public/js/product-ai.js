// public/js/product-ai.js - Camera product recognition powered by NVIDIA NIM.
// Captures a photo, asks the server to identify the product, then fills the
// Add Product form (name, category, unit, prices) ready for the cashier to edit.
(function (window) {
  'use strict';

  const MAX_IMAGE_WIDTH = 900;
  const JPEG_QUALITY = 0.82;
  const HIGHLIGHT_FIELDS = [
    'prodFormName',
    'prodFormCategory',
    'prodFormUnit',
    'prodFormSellingPrice',
    'prodFormCostPrice'
  ];

  let els = {};
  let stream = null;
  let capturedDataUrl = '';
  let busy = false;
  let modalObserver = null;
  let aiConfigured = null;
  let lastFocused = null;

  function byId(id) {
    return document.getElementById(id);
  }

  function init() {
    els = {
      modal: byId('aiProductModal'),
      video: byId('aiProductVideo'),
      preview: byId('aiProductPreview'),
      status: byId('aiCameraStatus'),
      feedback: byId('aiScanFeedback'),
      file: byId('aiProductFile'),
      btnOpenFromToolbar: byId('btnAiScanNewProduct'),
      btnOpenFromForm: byId('btnAiScanProduct'),
      btnCapture: byId('btnAiCapture'),
      btnRetake: byId('btnAiRetake'),
      btnUse: byId('btnAiUsePhoto'),
      btnClose: byId('btnCloseAiScanModal'),
      btnAddProduct: byId('btnAddNewProduct'),
      productModal: byId('productModal'),
      note: byId('aiScanNote')
    };

    if (!els.modal) return;
    wireEvents();
    watchModalVisibility();
    checkConfiguration();
  }

  function wireEvents() {
    if (els.btnOpenFromToolbar) {
      els.btnOpenFromToolbar.addEventListener('click', () => {
        if (els.productModal && els.productModal.style.display !== 'flex' && els.btnAddProduct) {
          els.btnAddProduct.click();
        }
        open();
      });
    }

    if (els.btnOpenFromForm) {
      els.btnOpenFromForm.addEventListener('click', open);
    }

    if (els.btnCapture) els.btnCapture.addEventListener('click', capturePhoto);
    if (els.btnRetake) els.btnRetake.addEventListener('click', () => startCamera());
    if (els.btnUse) els.btnUse.addEventListener('click', identifyProduct);
    if (els.btnClose) els.btnClose.addEventListener('click', close);
    if (els.file) els.file.addEventListener('change', handleFileUpload);
  }

  // Stop the camera whenever the modal is hidden by any other code path
  // (Escape, close-all-modals, navigation).
  function watchModalVisibility() {
    if (!window.MutationObserver) return;
    modalObserver = new MutationObserver(() => {
      if (els.modal.style.display === 'none') stopCamera();
    });
    modalObserver.observe(els.modal, { attributes: true, attributeFilter: ['style', 'class'] });
  }

  async function checkConfiguration() {
    try {
      const res = await fetch('/api/ai/status');
      const data = await res.json();
      aiConfigured = Boolean(data && data.configured);
    } catch (e) {
      aiConfigured = null;
    }
  }

  function open() {
    lastFocused = document.activeElement;
    resetState();
    els.modal.style.display = 'flex';

    if (aiConfigured === false) {
      showFeedback('AI is not configured on this server. Add NVIDIA_API_KEY to the environment and restart to enable recognition.', 'error');
    }

    startCamera();
    checkConfiguration().then(() => {
      if (aiConfigured === false && els.modal.style.display === 'flex') {
        showFeedback('AI is not configured on this server. Add NVIDIA_API_KEY to the environment and restart to enable recognition.', 'error');
      }
    });
  }

  function close() {
    stopCamera();
    els.modal.style.display = 'none';
    resetState();
    if (lastFocused && typeof lastFocused.focus === 'function') {
      try { lastFocused.focus(); } catch (e) { /* ignore */ }
    }
  }

  function resetState() {
    capturedDataUrl = '';
    busy = false;

    if (els.video) {
      els.video.style.display = '';
    }
    if (els.preview) {
      els.preview.style.display = 'none';
      els.preview.removeAttribute('src');
    }
    if (els.btnCapture) els.btnCapture.style.display = '';
    if (els.btnRetake) els.btnRetake.style.display = 'none';
    if (els.btnUse) els.btnUse.style.display = 'none';
    if (els.file) els.file.value = '';
    hideFeedback();
    setStatus('Starting camera…');
    setBusy(false);
  }

  async function startCamera() {
    capturedDataUrl = '';
    if (els.video) els.video.style.display = '';
    if (els.preview) els.preview.style.display = 'none';
    if (els.btnRetake) els.btnRetake.style.display = 'none';
    if (els.btnUse) els.btnUse.style.display = 'none';
    if (els.btnCapture) els.btnCapture.style.display = '';

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setStatus('This browser cannot open a camera. Use “Upload photo” instead.');
      return;
    }
    if (window.isSecureContext === false) {
      setStatus('Camera needs HTTPS or localhost. Open the app on https:// or use “Upload photo”.');
      return;
    }

    setStatus('Starting camera…');
    stopCamera();

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      els.video.srcObject = stream;
      await els.video.play();
      setStatus('Camera ready — centre one product and tap “Capture photo”.');
    } catch (err) {
      console.error('AI camera error:', err);
      const reason = err && err.name === 'NotAllowedError'
        ? 'Camera permission was denied.'
        : (err && err.message) || 'Camera unavailable.';
      setStatus(`${reason} Use “Upload photo” instead.`);
    }
  }

  function stopCamera() {
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      stream = null;
    }
    if (els.video) els.video.srcObject = null;
  }

  function capturePhoto() {
    if (!stream || !els.video || !els.video.videoWidth) {
      setStatus('The camera is still starting. Wait a moment and try again.');
      return;
    }

    const video = els.video;
    const scale = Math.min(1, MAX_IMAGE_WIDTH / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    capturedDataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);

    showPreview(capturedDataUrl);
    stopCamera();
    if (els.btnCapture) els.btnCapture.style.display = 'none';
    if (els.btnRetake) els.btnRetake.style.display = '';
    if (els.btnUse) els.btnUse.style.display = '';
    setStatus('Photo captured. Tap “Identify product”, or retake for a clearer shot.');
  }

  function handleFileUpload(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      showFeedback('Please choose an image file.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      downscaleImage(String(reader.result)).then(dataUrl => {
        stopCamera();
        capturedDataUrl = dataUrl;
        showPreview(dataUrl);
        if (els.btnCapture) els.btnCapture.style.display = 'none';
        if (els.btnRetake) els.btnRetake.style.display = '';
        if (els.btnUse) els.btnUse.style.display = '';
        setStatus('Photo loaded. Tap “Identify product”.');
        hideFeedback();
      }).catch(() => showFeedback('That image could not be read. Try a different photo.', 'error'));
    };
    reader.onerror = () => showFeedback('That image could not be read. Try a different photo.', 'error');
    reader.readAsDataURL(file);
  }

  // Shrink large phone photos before they are uploaded.
  function downscaleImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, MAX_IMAGE_WIDTH / img.width);
        if (scale === 1 && dataUrl.length < 900000) {
          resolve(dataUrl);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', JPEG_QUALITY));
      };
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  function showPreview(dataUrl) {
    if (!els.preview) return;
    els.preview.src = dataUrl;
    els.preview.style.display = 'block';
    if (els.video) els.video.style.display = 'none';
  }

  async function identifyProduct() {
    if (busy) return;
    if (!capturedDataUrl) {
      showFeedback('Take a photo first.', 'error');
      return;
    }

    hideFeedback();
    setBusy(true, true, 'Reading the product with NVIDIA AI…');

    try {
      const res = await fetch('/api/ai/product-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: capturedDataUrl })
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        const message = data.message || 'The AI could not read that photo. Try again with the product filling the frame.';
        showFeedback(message, 'error');
        if (data.configured === false) aiConfigured = false;
        return;
      }

      aiConfigured = true;
      applyProduct(data.product || {});
    } catch (err) {
      console.error('AI product scan error:', err);
      showFeedback('Could not reach the AI service. Check the connection and try again.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function applyProduct(product) {
    const name = String(product.name || '').trim();
    if (!name) {
      showFeedback('The AI did not return a product name. Try another photo.', 'error');
      return;
    }

    setField('prodFormName', name);
    setField('prodFormCategory', product.category || 'General');
    setField('prodFormUnit', product.unit || 'pcs');

    const price = Number(product.selling_price) || 0;
    if (price > 0) setField('prodFormSellingPrice', String(Math.round(price)));

    const cost = Number(product.cost_price) || 0;
    if (cost > 0) setField('prodFormCostPrice', String(Math.round(cost)));

    const barcode = byId('prodFormBarcode');
    if (barcode && !barcode.value.trim()) {
      barcode.value = '890' + String(Math.floor(100000 + Math.random() * 900000));
    }

    HIGHLIGHT_FIELDS.forEach(id => {
      const el = byId(id);
      if (!el) return;
      el.classList.remove('ai-filled');
      // Force the animation to restart when scanning again.
      void el.offsetWidth;
      el.classList.add('ai-filled');
      setTimeout(() => el.classList.remove('ai-filled'), 1600);
    });

    showFormNote(product, name);
    close();

    const nameInput = byId('prodFormName');
    if (nameInput) setTimeout(() => nameInput.focus(), 120);
  }

  function showFormNote(product, name) {
    if (!els.note) return;

    let message = '';
    let kind = 'is-missing';

    if (product.price_source === 'existing' && product.matched_product) {
      kind = 'is-match';
      message = `Matched “${product.matched_product.name}” already in inventory — price filled at ${formatRwf(product.selling_price)}. Review before saving.`;
    } else if (product.price_source === 'ai') {
      kind = 'is-estimate';
      message = `AI recognised “${name}” and estimated ${formatRwf(product.selling_price)}. Confirm or edit the price before saving.`;
    } else {
      kind = 'is-missing';
      message = `AI recognised “${name}”. Enter the selling price before saving.`;
    }

    els.note.classList.remove('is-match', 'is-estimate', 'is-missing');
    els.note.classList.add(kind);
    els.note.textContent = message;
    els.note.style.display = 'block';
  }

  function setField(id, value) {
    const el = byId(id);
    if (!el) return;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function formatRwf(value) {
    return `${Math.round(Number(value) || 0).toLocaleString('en-US')} RWF`;
  }

  function setStatus(text) {
    if (els.status) els.status.textContent = text;
  }

  function showFeedback(message, kind) {
    if (!els.feedback) return;
    els.feedback.classList.remove('is-error', 'is-busy');
    if (kind) els.feedback.classList.add(`is-${kind}`);
    els.feedback.textContent = message;
    els.feedback.style.display = 'block';
  }

  function hideFeedback() {
    if (!els.feedback) return;
    els.feedback.style.display = 'none';
    els.feedback.textContent = '';
    els.feedback.classList.remove('is-error', 'is-busy');
  }

  function setBusy(isBusy, withSpinner, message) {
    busy = Boolean(isBusy);
    if (els.btnUse) els.btnUse.disabled = busy;
    if (els.btnCapture) els.btnCapture.disabled = busy;
    if (els.btnRetake) els.btnRetake.disabled = busy;

    if (!els.feedback) return;
    if (busy) {
      els.feedback.classList.remove('is-error');
      els.feedback.classList.add('is-busy');
      els.feedback.innerHTML = '';
      if (withSpinner) {
        const spinner = document.createElement('span');
        spinner.className = 'ai-spinner';
        els.feedback.appendChild(spinner);
      }
      els.feedback.appendChild(document.createTextNode(message || 'Working…'));
      els.feedback.style.display = 'block';
    }
  }

  window.ProductAI = { init, open };
})(window);
