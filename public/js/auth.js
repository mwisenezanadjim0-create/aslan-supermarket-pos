// public/js/auth.js - Login, Google Sign-In, & New-User Store Setup Wizard

(function(window) {
  'use strict';

  const STORAGE_KEY = 'aslan_pos_user';
  let authMode = 'login'; // 'login' | 'register'
  let setupStep = 1;
  let currentUser = null;

  function init() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) currentUser = JSON.parse(saved);
    } catch (e) {
      currentUser = null;
    }

    bindAuthEvents();
    bindSetupEvents();
    updateUserUI();

    if (!currentUser) {
      openAuthModal();
    } else if (Number(currentUser.is_new_user) === 1) {
      openSetupWizard();
    }
  }

  function showAuthError(msg) {
    const el = document.getElementById('authErrorMsg');
    if (!el) return;
    if (!msg) {
      el.style.display = 'none';
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.style.display = 'block';
    }
  }

  function openAuthModal() {
    showAuthError('');
    const m = document.getElementById('authModal');
    if (m) m.style.display = 'flex';
  }

  function closeAuthModal() {
    const m = document.getElementById('authModal');
    if (m) m.style.display = 'none';
  }

  function updateUserUI() {
    const nameEl = document.getElementById('userMenuDisplayName');
    const emailEl = document.getElementById('userMenuDisplayEmail');
    const avatarEl = document.getElementById('userAvatarInitial');
    const cashierEl = document.getElementById('cartCashierName');

    const name = currentUser?.name || 'Aslan Admin';
    const email = currentUser?.email || 'Cashier 1 • Kigali';
    const initial = name.trim().charAt(0).toUpperCase() || 'A';

    if (nameEl) nameEl.textContent = name;
    if (emailEl) emailEl.textContent = email;
    if (avatarEl) avatarEl.textContent = initial;
    if (cashierEl && currentUser?.name) cashierEl.textContent = currentUser.name;
  }

  function setAuthMode(mode) {
    authMode = mode;
    showAuthError('');
    const tabLogin = document.getElementById('tabAuthLogin');
    const tabReg = document.getElementById('tabAuthRegister');
    const nameField = document.getElementById('authNameField');
    const nameInput = document.getElementById('authNameInput');
    const submitBtn = document.getElementById('btnAuthSubmit');
    const subtitle = document.getElementById('authSubtitle');
    const defaultHint = document.getElementById('authDefaultLogin');

    if (tabLogin) tabLogin.classList.toggle('active', mode === 'login');
    if (tabReg) tabReg.classList.toggle('active', mode === 'register');
    if (nameField) nameField.style.display = mode === 'register' ? 'block' : 'none';
    if (nameInput) nameInput.required = mode === 'register';
    if (submitBtn) submitBtn.textContent = mode === 'register' ? 'Create Account' : 'Sign In';
    if (defaultHint) defaultHint.style.display = mode === 'login' ? 'flex' : 'none';
    if (subtitle) {
      subtitle.textContent = mode === 'register'
        ? 'Create your account to set up your supermarket POS'
        : 'Sign in to manage your store, inventory, and register';
    }
  }

  function bindAuthEvents() {
    const tabLogin = document.getElementById('tabAuthLogin');
    const tabReg = document.getElementById('tabAuthRegister');
    if (tabLogin) tabLogin.addEventListener('click', () => setAuthMode('login'));
    if (tabReg) tabReg.addEventListener('click', () => setAuthMode('register'));

    const btnGoogle = document.getElementById('btnGoogleSignIn');
    const googleQuick = document.getElementById('googleQuickForm');
    if (btnGoogle && googleQuick) {
      btnGoogle.addEventListener('click', () => {
        showAuthError('');
        const isVis = googleQuick.style.display === 'block';
        googleQuick.style.display = isVis ? 'none' : 'block';
        if (!isVis) {
          const emailInp = document.getElementById('googleEmailInput');
          if (emailInp) setTimeout(() => emailInp.focus(), 50);
        }
      });
    }

    const btnConfirmGoogle = document.getElementById('btnConfirmGoogleSignIn');
    if (btnConfirmGoogle) {
      btnConfirmGoogle.addEventListener('click', async () => {
        const name = document.getElementById('googleNameInput')?.value.trim() || '';
        const email = document.getElementById('googleEmailInput')?.value.trim() || '';
        if (!email || !email.includes('@')) {
          showAuthError('Please enter a valid Google email address.');
          return;
        }
        await performAuth('/api/auth/google', { name, email });
      });
    }

    const authForm = document.getElementById('authForm');
    if (authForm) {
      authForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('authNameInput')?.value.trim() || '';
        const email = document.getElementById('authEmailInput')?.value.trim() || '';
        const password = document.getElementById('authPasswordInput')?.value || '';

        if (authMode === 'register') {
          await performAuth('/api/auth/register', { name, email, password });
        } else {
          await performAuth('/api/auth/login', { email, password });
        }
      });
    }

    const btnSkipDemo = document.getElementById('btnSkipAuthDemo');
    if (btnSkipDemo) {
      btnSkipDemo.addEventListener('click', () => {
        currentUser = {
          id: 0,
          name: 'Aslan Admin',
          email: 'cashier@aslansupermarket.rw',
          provider: 'demo',
          role: 'admin',
          is_new_user: 0
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(currentUser));
        updateUserUI();
        closeAuthModal();
      });
    }

    const btnSignOut = document.getElementById('btnSignOut');
    if (btnSignOut) {
      btnSignOut.addEventListener('click', () => {
        const drop = document.getElementById('userDropdownMenu');
        if (drop) drop.classList.remove('open');
        localStorage.removeItem(STORAGE_KEY);
        currentUser = null;
        openAuthModal();
      });
    }

    const btnOpenSetup = document.getElementById('btnOpenSetupWizard');
    if (btnOpenSetup) {
      btnOpenSetup.addEventListener('click', () => {
        const drop = document.getElementById('userDropdownMenu');
        if (drop) drop.classList.remove('open');
        openSetupWizard();
      });
    }
  }

  async function performAuth(endpoint, payload) {
    showAuthError('');
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!data.success) {
        showAuthError(data.message || 'Authentication failed.');
        return;
      }

      currentUser = data.user;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(currentUser));
      updateUserUI();
      closeAuthModal();

      if (data.isNewUser) {
        openSetupWizard();
      }
    } catch (err) {
      showAuthError('Network error while signing in.');
    }
  }

  // ==================== STORE SETUP WIZARD ====================
  function openSetupWizard() {
    setupStep = 1;
    renderSetupStep();
    const m = document.getElementById('storeSetupModal');
    if (m) m.style.display = 'flex';

    // Pre-fill cashier name from logged-in user if available
    const cashierInp = document.getElementById('setupCashierName');
    if (cashierInp && currentUser?.name) {
      cashierInp.value = currentUser.name;
    }
  }

  function closeSetupWizard() {
    const m = document.getElementById('storeSetupModal');
    if (m) m.style.display = 'none';
  }

  function renderSetupStep() {
    [1, 2, 3].forEach(n => {
      const stepEl = document.getElementById(`setupStep${n}`);
      const pillEl = document.getElementById(`setupPill${n}`);
      if (stepEl) stepEl.style.display = n === setupStep ? 'block' : 'none';
      if (pillEl) {
        pillEl.classList.remove('active', 'done');
        if (n < setupStep) pillEl.classList.add('done');
        if (n === setupStep) pillEl.classList.add('active');
      }
    });

    const btnPrev = document.getElementById('btnSetupPrev');
    const btnNext = document.getElementById('btnSetupNext');
    const btnFinish = document.getElementById('btnSetupFinish');

    if (btnPrev) btnPrev.style.visibility = setupStep > 1 ? 'visible' : 'hidden';
    if (btnNext) btnNext.style.display = setupStep < 3 ? 'inline-flex' : 'none';
    if (btnFinish) btnFinish.style.display = setupStep === 3 ? 'inline-flex' : 'none';
  }

  function bindSetupEvents() {
    const btnPrev = document.getElementById('btnSetupPrev');
    const btnNext = document.getElementById('btnSetupNext');
    const btnSkip = document.getElementById('btnSetupSkip');
    const form = document.getElementById('storeSetupForm');

    if (btnPrev) {
      btnPrev.addEventListener('click', () => {
        if (setupStep > 1) {
          setupStep--;
          renderSetupStep();
        }
      });
    }

    if (btnNext) {
      btnNext.addEventListener('click', () => {
        if (setupStep === 1) {
          const storeName = document.getElementById('setupStoreName')?.value.trim();
          if (!storeName) {
            document.getElementById('setupStoreName')?.focus();
            return;
          }
        }
        if (setupStep < 3) {
          setupStep++;
          renderSetupStep();
        }
      });
    }

    if (btnSkip) {
      btnSkip.addEventListener('click', async () => {
        await markSetupComplete();
        closeSetupWizard();
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const storeName = document.getElementById('setupStoreName')?.value.trim() || 'Aslan Supermarket';
        const storeTagline = document.getElementById('setupStoreTagline')?.value.trim() || 'Freshness & Quality Daily';
        const storeAddress = document.getElementById('setupStoreAddress')?.value.trim() || 'Kigali, Rwanda';
        const storePhone = document.getElementById('setupStorePhone')?.value.trim() || '';
        const currency = document.getElementById('setupCurrency')?.value || 'RWF';
        const taxRate = document.getElementById('setupTaxRate')?.value || '18.0';
        const paperWidth = document.getElementById('setupPaperWidth')?.value || '80mm';
        const autoPrint = document.getElementById('setupAutoPrint')?.value || 'true';
        const cashierName = document.getElementById('setupCashierName')?.value.trim() || 'Admin';

        const payload = {
          store_name: storeName,
          store_tagline: storeTagline,
          store_address: storeAddress,
          store_phone: storePhone,
          currency_symbol: currency,
          tax_rate: taxRate,
          epson_paper_width: paperWidth,
          auto_print_receipt: autoPrint
        };

        try {
          await fetch('/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });

          if (currentUser) {
            currentUser.name = cashierName;
            currentUser.is_new_user = 0;
            localStorage.setItem(STORAGE_KEY, JSON.stringify(currentUser));
            updateUserUI();
          }

          await markSetupComplete();

          // Update live UI immediately
          const dashName = document.getElementById('dashStoreName');
          if (dashName) dashName.textContent = storeName.toUpperCase();
          const dashLoc = document.getElementById('dashStoreLocation');
          if (dashLoc) dashLoc.textContent = storeAddress;
          if (window.POS && window.POS.setSettings) window.POS.setSettings(payload);
          if (window.Dashboard && window.Dashboard.load) window.Dashboard.load();

          closeSetupWizard();
        } catch (err) {
          console.error('Setup save error:', err);
        }
      });
    }
  }

  async function markSetupComplete() {
    if (!currentUser) return;
    currentUser.is_new_user = 0;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentUser));
    if (currentUser.id) {
      try {
        await fetch('/api/auth/complete-setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: currentUser.id })
        });
      } catch (e) {}
    }
  }

  window.Auth = {
    init,
    openAuthModal,
    openSetupWizard
  };
})(window);
