// public/js/quick-sell.js - One-tap "Scan & Sell" for the POS register.
// Scan the product with the camera (NVIDIA AI reads the name and price), scan
// or type its barcode, confirm the selling price, then sell it and print the
// ticket. Existing products are reused by barcode or exact name; unknown
// products are added to inventory before the sale.
(function (window) {
  'use strict';

  const MAX_IMAGE_WIDTH = 900;
  const JPEG_QUALITY = 0.82;
  const BARCODE_POLL_MS = 350;
  const BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code', 'itf'];

  let els = {};
  let stream = null;
  let capturedDataUrl = '';
  let busy = false;
  let isOpen = false;
  let lastFocused = null;
  let aiConfigured = null;
  let barcodeDetector = null;
  let barcodeTimer = null;
  let barcodeSeen = false;
  let modalObserver = null;
  let aiMeta = { category: 'General', unit: 'pcs', cost: 0 };

  function byId(id) {
    return document.getElementById(id);
  }

  function init() {
    els = {
      modal: byId('quickSellModal'),
      stage: byId('qsCameraStage'),
      video: byId('qsVideo'),
      preview: byId('qsPreview'),
      status: byId('qsStatus'),
      note: byId('qsNote'),
      feedback: byId('qsFeedback'),
      file: byId('qsFile'),
      btnOpen: byId('btnQuickSellScan'),
      btnScan: byId('btnQsScan'),
      btnRetake: byId('btnQsRetake'),
      btnSell: byId('btnQsSell'),
      btnCancel: byId('btnQsCancel'),
      btnClose: byId('btnCloseQuickSell'),
      btnGenerateBarcode: byId('btnQsGenerateBarcode'),
      name: byId('qsName'),
      barcode: byId('qsBarcode'),
      price: byId('qsPrice'),
      qty: byId('qsQty'),
      total: byId('qsTotal')
    };

    if (!els.modal) return;

    wireEvents();
    watchVisibility();
    checkConfiguration();
  }

  function wireEvents() {
    if (els.btnOpen) els.btnOpen.addEventListener('click', open);
    if (els.btnScan) els.btnScan.addEventListener('click', captureAndScan);
    if (els.btnRetake) els.btnRetake.addEventListener('click', startCamera);
    if (els.btnSell) els.btnSell.addEventListener('click', sell);
    if (els.btnCancel) els.btnCancel.addEventListener('click', close);
    if (els.btnClose) els.btnClose.addEventListener('click', close);
    if (els.file) els.file.addEventListener('change', handleFileUpload);

    if (els.btnGenerateBarcode) {
      els.btnGenerateBarcode.addEventListener('click', () => {
        if (!els.barcode) return;
        els.barcode.value = generateBarcode();
        lookupBarcode(true);
      });
    }

    if (els.price) els.price.addEventListener('input', updateTotal);
    if (els.qty) els.qty.addEventListener('input', updateTotal);

    if (els.barcode) {
      els.barcode.addEventListener('change', () => {
        if (!busy) lookupBarcode(true);
      });
      els.barcode.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          lookupBarcode(true);
        }
      });
    }
  }

  // Stop the camera if the modal is hidden by Escape, a backdrop click or any
  // other code path.
  function watchVisibility() {
    if (!window.MutationObserver) return;
    modalObserver = new MutationObserver(() => {
      if (els.modal.style.display === 'none') {
        isOpen = false;
        stopCamera();
      }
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
    isOpen = true;

    if (aiConfigured === false) {
      showFeedback('AI is not configured on this server. You can still type the product name, barcode and price.', 'error');
    }

    startCamera();
    checkConfiguration().then(() => {
      if (aiConfigured === false && els.modal.style.display === 'flex') {
        showFeedback('AI is not configured on this server. You can still type the product name, barcode and price.', 'error');
      }
    });
  }

  function close() {
    isOpen = false;
    stopCamera();
    if (els.modal) els.modal.style.display = 'none';
    resetFields();
    setBusy(false);
    if (lastFocused && typeof lastFocused.focus === 'function') {
      try { lastFocused.focus(); } catch (e) { /* ignore */ }
    }
  }

  function resetState() {
    stopCamera();
    resetFields();
    setStatus('Starting camera…');
    setBusy(false);
  }

  function resetFields() {
    capturedDataUrl = '';
    aiMeta = { category: 'General', unit: 'pcs', cost: 0 };

    if (els.name) els.name.value = '';
    if (els.barcode) els.barcode.value = '';
    if (els.price) els.price.value = '';
    if (els.qty) els.qty.value = '1';
    if (els.file) els.file.value = '';
    if (els.note) els.note.style.display = 'none';
    if (els.stage) els.stage.style.display = 'flex';
    if (els.video) els.video.style.display = '';
    if (els.preview) {
      els.preview.style.display = 'none';
      els.preview.removeAttribute('src');
    }
    if (els.btnScan) els.btnScan.style.display = '';
    if (els.btnRetake) els.btnRetake.style.display = 'none';
    hideFeedback();
    updateTotal();
  }

  function startCamera() {
    capturedDataUrl = '';
    barcodeSeen = false;

    if (els.stage) els.stage.style.display = 'flex';
    if (els.video) els.video.style.display = '';
    if (els.preview) {
      els.preview.style.display = 'none';
      els.preview.removeAttribute('src');
    }
    if (els.btnScan) els.btnScan.style.display = '';
    if (els.btnRetake) els.btnRetake.style.display = 'none';
    hideFeedback();

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      hideStage();
      setStatus('Camera is not available in this browser. Upload a photo or type the details below.');
      return;
    }
    if (window.isSecureContext === false) {
      hideStage();
      setStatus('Camera needs HTTPS or localhost. Upload a photo or type the details below.');
      return;
    }

    setStatus('Starting camera…');
    stopCamera();

    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    }).then(async (mediaStream) => {
      stream = mediaStream;
      if (els.stage) els.stage.style.display = 'flex';
      els.video.srcObject = stream;
      await els.video.play();
      startBarcodeWatch();
      setStatus('Camera ready — point at the product and tap “Scan product”. The barcode is detected automatically.');
    }).catch((err) => {
      console.error('Quick-sell camera error:', err);
      hideStage();
      const reason = err && err.name === 'NotAllowedError'
        ? 'Camera permission was denied.'
        : (err && err.message) || 'Camera unavailable.';
      setStatus(`${reason} Upload a photo or type the details.`);
    });
  }

  function hideStage() {
    if (els.stage) els.stage.style.display = 'none';
  }

  function stopCamera() {
    stopBarcodeWatch();
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      stream = null;
    }
    if (els.video) els.video.srcObject = null;
  }

  function startBarcodeWatch() {
    if (!('BarcodeDetector' in window) || !els.video) return;
    try {
      barcodeDetector = barcodeDetector || new window.BarcodeDetector({ formats: BARCODE_FORMATS });
    } catch (e) {
      barcodeDetector = null;
      return;
    }

    stopBarcodeWatch();
    barcodeTimer = setInterval(async () => {
      if (!isOpen || barcodeSeen || busy || !stream || !els.video || els.video.readyState < 2) return;
      try {
        const codes = await barcodeDetector.detect(els.video);
        if (codes && codes.length) {
          barcodeSeen = true;
          stopBarcodeWatch();
          const code = String(codes[0].rawValue || '').trim();
          if (!code) return;
          if (els.barcode) els.barcode.value = code;
          if (window.App && window.App.playSound) window.App.playSound('scan');
          setStatus(`Barcode scanned: ${code}`);
          await lookupBarcode(false);
        }
      } catch (e) {
        // Skip frames the detector cannot read.
      }
    }, BARCODE_POLL_MS);
  }

  function stopBarcodeWatch() {
    if (barcodeTimer) {
      clearInterval(barcodeTimer);
      barcodeTimer = null;
    }
  }

  async function captureAndScan() {
    if (busy) return;

    if (!stream || !els.video || !els.video.videoWidth) {
      showFeedback('Camera is not available. Upload a photo or type the product name and price.', 'error');
      if (els.name) els.name.focus();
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
    setStatus('Reading the product…');
    if (els.btnScan) els.btnScan.style.display = 'none';
    if (els.btnRetake) els.btnRetake.style.display = '';

    // A barcode may be readable from the same still frame.
    if (!els.barcode || !els.barcode.value.trim()) {
      const code = await detectBarcodeInCanvas(canvas);
      if (code) {
        if (els.barcode) els.barcode.value = code;
        if (window.App && window.App.playSound) window.App.playSound('scan');
        setStatus(`Barcode scanned: ${code}`);
      }
    }

    const existing = await lookupBarcode(false);
    if (existing) return;

    await recognizeProduct();
  }

  async function detectBarcodeInCanvas(canvas) {
    if (!('BarcodeDetector' in window)) return '';
    try {
      const detector = barcodeDetector || new window.BarcodeDetector({ formats: BARCODE_FORMATS });
      const codes = await detector.detect(canvas);
      if (codes && codes.length) return String(codes[0].rawValue || '').trim();
    } catch (e) {
      // Not readable from this frame.
    }
    return '';
  }

  async function recognizeProduct() {
    if (!capturedDataUrl) {
      showFeedback('Take a product photo first.', 'error');
      return;
    }

    setBusy(true);
    setStatus('Reading the product with NVIDIA AI…');

    try {
      const res = await fetch('/api/ai/product-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: capturedDataUrl })
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        if (data.configured === false) aiConfigured = false;
        showFeedback(data.message || 'The AI could not read that photo. Type the name and price below, or retake.', 'error');
        setStatus('Camera read failed — type the details below or retake.');
        return;
      }

      aiConfigured = true;
      const product = data.product || {};
      aiMeta.category = product.category || 'General';
      aiMeta.unit = product.unit || 'pcs';
      aiMeta.cost = Number(product.cost_price) || 0;

      if (product.name && els.name) els.name.value = product.name;
      if (product.selling_price && els.price) els.price.value = String(Math.round(Number(product.selling_price) || 0));
      updateTotal();
      highlightFields([els.name, els.price]);

      if (product.matched_product) {
        showNote(`Matched “${product.matched_product.name}” already in inventory — price filled at ${formatRwf(product.selling_price)}. Edit it if needed.`, 'is-match');
        // Sell the existing record when no different barcode was scanned.
        if (els.barcode && !els.barcode.value.trim()) {
          const byName = await findProductByName(product.matched_product.name);
          if (byName && byName.barcode) els.barcode.value = byName.barcode;
        }
      } else if (product.price_source === 'ai') {
        showNote(`AI recognised “${product.name}” and estimated ${formatRwf(product.selling_price)}. Confirm or edit the price before selling.`, 'is-estimate');
      } else {
        showNote(`AI recognised “${product.name}”. Add the selling price before selling.`, 'is-missing');
      }

      setStatus('Product read. Scan or type the barcode (tap Retake if it was not in the photo), confirm the price, then sell.');
      if (!els.price || !els.price.value) {
        if (els.price) els.price.focus();
      }
    } catch (err) {
      console.error('Quick-sell AI error:', err);
      showFeedback('Could not reach the AI service. Type the details below and sell.', 'error');
      setStatus('AI unavailable — type the details below.');
    } finally {
      setBusy(false);
    }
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
      downscaleImage(String(reader.result)).then(async (dataUrl) => {
        stopCamera();
        capturedDataUrl = dataUrl;
        showPreview(dataUrl);
        if (els.btnScan) els.btnScan.style.display = 'none';
        if (els.btnRetake) els.btnRetake.style.display = '';

        // A barcode may be visible in the uploaded photo.
        if (els.barcode && !els.barcode.value.trim()) {
          const img = await loadImage(dataUrl);
          const code = img ? await detectBarcodeInCanvas(img) : '';
          if (code) {
            els.barcode.value = code;
            if (window.App && window.App.playSound) window.App.playSound('scan');
          }
        }

        const existing = await lookupBarcode(false);
        if (!existing) await recognizeProduct();
      }).catch(() => showFeedback('That image could not be read. Try a different photo.', 'error'));
    };
    reader.onerror = () => showFeedback('That image could not be read. Try a different photo.', 'error');
    reader.readAsDataURL(file);
  }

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

  function loadImage(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function showPreview(dataUrl) {
    if (!els.preview) return;
    if (els.stage) els.stage.style.display = 'flex';
    els.preview.src = dataUrl;
    els.preview.style.display = 'block';
    if (els.video) els.video.style.display = 'none';
  }

  async function lookupBarcode(showMessages) {
    const code = els.barcode ? els.barcode.value.trim() : '';
    if (!code) return null;

    const product = await findProductByBarcode(code);
    if (!product) {
      if (showMessages) {
        showNote(`No product uses barcode “${code}”. It will be added with the name and price below.`, 'is-missing');
      }
      return null;
    }

    setExistingProduct(product);
    return product;
  }

  function setExistingProduct(product) {
    stopCamera();
    if (els.name) els.name.value = product.name;
    if (els.barcode) els.barcode.value = product.barcode || els.barcode.value;
    if (els.price) els.price.value = String(Math.round(Number(product.selling_price) || 0));
    aiMeta = {
      category: product.category || 'General',
      unit: product.unit || 'pcs',
      cost: Number(product.cost_price) || 0
    };
    if (els.qty) els.qty.value = '1';
    updateTotal();

    if (Number(product.stock) <= 0) {
      showNote(`“${product.name}” is out of stock. Restock it before selling.`, 'is-missing');
      showFeedback(`Only ${product.stock} available in stock.`, 'error');
    } else {
      showNote(`Found “${product.name}” in inventory (${product.stock} in stock). Price loaded — edit it if needed.`, 'is-match');
      hideFeedback();
    }
    setStatus(`Product found: ${product.name}. Confirm the price, then sell.`);
  }

  async function findProductByBarcode(code) {
    if (!code) return null;
    try {
      const res = await fetch(`/api/products/lookup/${encodeURIComponent(code)}`);
      if (!res.ok) return null;
      const data = await res.json();
      return data && data.success && data.product ? data.product : null;
    } catch (e) {
      return null;
    }
  }

  async function findProductByName(name) {
    const target = normalizeName(name);
    if (!target) return null;
    try {
      const res = await fetch(`/api/products?search=${encodeURIComponent(name)}`);
      const data = await res.json();
      if (!data || !data.success) return null;
      return (data.products || []).find(p => normalizeName(p.name) === target) || null;
    } catch (e) {
      return null;
    }
  }

  function normalizeName(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/[.,;:!]+$/g, '')
      .trim();
  }

  async function sell() {
    if (busy) return;

    const name = els.name ? els.name.value.trim() : '';
    const price = Math.round(Number(els.price ? els.price.value : 0) || 0);
    const qty = Math.max(1, parseInt(els.qty ? els.qty.value : '1', 10) || 1);
    let barcode = els.barcode ? els.barcode.value.trim() : '';

    if (!name) {
      showFeedback('Enter the product name before selling.', 'error');
      if (els.name) els.name.focus();
      return;
    }
    if (price <= 0) {
      showFeedback('Enter a selling price greater than 0 before selling.', 'error');
      if (els.price) els.price.focus();
      return;
    }
    if (!barcode) {
      barcode = generateBarcode();
      if (els.barcode) els.barcode.value = barcode;
    }

    setBusy(true);
    showFeedback('Saving the sale and printing the ticket…', 'busy');

    let createdProductId = null;
    try {
      let product = await findProductByBarcode(barcode);
      if (!product) product = await findProductByName(name);

      if (product) {
        if (Number(product.stock) < qty) {
          throw new Error(`Only ${product.stock} of “${product.name}” left in stock. Restock it or lower the quantity.`);
        }
        if (Math.round(Number(product.selling_price) || 0) !== price) {
          const upd = await fetch(`/api/products/${product.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ selling_price: price })
          });
          const updData = await upd.json().catch(() => ({}));
          if (!upd.ok || !updData.success) {
            throw new Error(updData.message || 'Could not update the selling price.');
          }
        }
      } else {
        const createRes = await fetch('/api/products', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            barcode,
            name,
            category: aiMeta.category || 'General',
            cost_price: aiMeta.cost || 0,
            selling_price: price,
            stock: qty,
            low_stock_threshold: 5,
            unit: aiMeta.unit || 'pcs',
            expiry_date: defaultExpiryDate()
          })
        });
        const createData = await createRes.json().catch(() => ({}));
        if (!createRes.ok || !createData.success) {
          throw new Error(createData.message || 'Could not add this product to inventory.');
        }
        createdProductId = createData.id;
        product = { id: createData.id, name, selling_price: price };
      }

      const total = Math.round(price * qty * 100) / 100;
      const orderRes = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ id: product.id, barcode, name, quantity: qty }],
          discount: 0,
          tax: 0,
          payment_method: 'Cash',
          amount_paid: total,
          customer_name: 'Walk-in Customer',
          cashier_name: 'Cashier 1'
        })
      });
      const orderData = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok || !orderData.success) {
        throw new Error(orderData.message || 'The sale could not be completed.');
      }

      if (window.App && window.App.playSound) window.App.playSound('cash');

      // Refresh every screen that shows stock or sales.
      if (window.POS && window.POS.loadProducts) window.POS.loadProducts();
      if (window.Inventory && window.Inventory.loadProducts) window.Inventory.loadProducts();
      if (window.Reports && window.Reports.loadSummary) window.Reports.loadSummary();
      window.dispatchEvent(new CustomEvent('aslan:sale-completed'));

      const settings = (window.POS && typeof window.POS.getSettings === 'function')
        ? window.POS.getSettings()
        : {};

      // Close this modal first, then show the receipt and send it straight to
      // the printer (auto-print on, regardless of the Settings preference).
      close();
      if (window.ReceiptPrinter && window.ReceiptPrinter.preview) {
        window.ReceiptPrinter.preview(orderData.order, settings, true);
      }
    } catch (err) {
      console.error('Quick-sell error:', err);
      // Do not leave a half-created product behind if checkout failed.
      if (createdProductId) {
        fetch(`/api/products/${createdProductId}`, { method: 'DELETE' }).catch(() => {});
      }
      showFeedback(err.message || 'Could not complete the sale. Try again.', 'error');
      setBusy(false);
    }
  }

  function defaultExpiryDate() {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 1);
    return d.toISOString().split('T')[0];
  }

  function generateBarcode() {
    // 13 digit numeric code; unique to the millisecond plus two random digits.
    const tail = String(Math.floor(Math.random() * 100)).padStart(2, '0');
    return `2${String(Date.now()).slice(-10)}${tail}`;
  }

  function updateTotal() {
    if (!els.total) return;
    const price = Math.round(Number(els.price ? els.price.value : 0) || 0);
    const qty = Math.max(1, parseInt(els.qty ? els.qty.value : '1', 10) || 1);
    els.total.textContent = formatRwf(price * qty);
  }

  function formatRwf(value) {
    return `${Math.round(Number(value) || 0).toLocaleString('en-US')} RWF`;
  }

  function highlightFields(fields) {
    fields.forEach(el => {
      if (!el) return;
      el.classList.remove('ai-filled');
      void el.offsetWidth;
      el.classList.add('ai-filled');
      setTimeout(() => el.classList.remove('ai-filled'), 1600);
    });
  }

  function setStatus(text) {
    if (els.status) els.status.textContent = text;
  }

  function showNote(message, kind) {
    if (!els.note) return;
    els.note.classList.remove('is-match', 'is-estimate', 'is-missing');
    if (kind) els.note.classList.add(kind);
    els.note.textContent = message;
    els.note.style.display = 'block';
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

  function setBusy(value) {
    busy = Boolean(value);
    [els.btnScan, els.btnRetake, els.btnSell, els.btnGenerateBarcode].forEach(btn => {
      if (btn) btn.disabled = busy;
    });
    [els.name, els.barcode, els.price, els.qty].forEach(input => {
      if (input) input.disabled = busy;
    });
  }

  // Public API used by the hardware scanner and the POS button.
  window.QuickSell = {
    init,
    open,
    close,
    isOpen: () => isOpen,
    setBarcode: (code) => {
      if (!isOpen) return;
      if (els.barcode) els.barcode.value = String(code || '').trim();
      lookupBarcode(false);
    }
  };
})(window);
