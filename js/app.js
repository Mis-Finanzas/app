/**
 * app.js — Controlador profesional de "Mi Finanzas+" (v3)
 */
(function (global) {
  const App = global.MiFinanzas;
  const {
    store,
    syncManager,
    MONTHS,
    MONTHS_SHORT,
    SECTION_META,
    SECTION_ORDER,
    BUDGET_SECTIONS,
    ICON_GROUPS,
    formatMoney,
    renderDonutChart,
    renderMonthComparisonChart,
    renderBudgetVsActualChart,
    renderAnnualBarChart,
    renderIncomeCategoryTrendsChart,
    renderCashflowTrendChart,
    renderExpenseVsBudgetChart
  } = App;

  let currentView = 'home';
  let reportTab = 'comparativo'; // 'comparativo' | 'trimestral' | 'anual'
  let expVsBudFilter = 'all'; // 'all' | 'facturas' | 'gastos' | 'ahorros_inv' | 'annual12'
  let walletTab = 'accounts'; // 'accounts' | 'cards' | 'loans' | 'other' | 'all'
  let incomeTrendMode = 'real'; // 'real' | 'budget' | 'net'
  const hiddenIncomeSeries = new Set();
  let compareTarget = null; // { year, month }
  let txFilterSection = 'all';
  let txScope = 'month'; // 'month' | 'all'
  let txSearchQuery = '';
  let deferredInstallPrompt = null;

  const viewContainer = document.getElementById('viewContainer');
  const selectMonth = document.getElementById('selectMonth');
  const selectYear = document.getElementById('selectYear');
  const modalBackdrop = document.getElementById('modalBackdrop');
  const modalContent = document.getElementById('modalContent');
  const toastMsg = document.getElementById('toastMsg');
  const btnSyncBadge = document.getElementById('btnSyncBadge');
  const btnForceSync = document.getElementById('btnForceSync');
  const btnForceSyncLabel = document.getElementById('btnForceSyncLabel');
  const syncStatusText = document.getElementById('syncStatusText');
  const btnInstallPwa = document.getElementById('btnInstallPwa');
  const notifBadge = document.getElementById('notifBadge');

  function init() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker
        .register('./sw.js')
        .then((reg) => reg.update())
        .catch(() => {});
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      btnInstallPwa.hidden = false;
    });

    btnInstallPwa.addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        btnInstallPwa.hidden = true;
      } else {
        showInstallInstructionsModal();
      }
    });

    applyTheme(store.state.settings.theme || 'light');

    document.getElementById('btnThemeToggle').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      applyTheme(next);
      store.updateSettings({ theme: next });
    });

    populatePeriodSelectors();
    selectMonth.addEventListener('change', () => {
      compareTarget = null;
      store.setPeriod(selectYear.value, selectMonth.value);
    });
    selectYear.addEventListener('change', () => {
      compareTarget = null;
      store.setPeriod(selectYear.value, selectMonth.value);
    });

    document.getElementById('btnManageYears').addEventListener('click', openManageYearsModal);
    document.getElementById('btnAlertsBell').addEventListener('click', openAlertsCenterModal);

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    document.getElementById('btnDesktopNewTx').addEventListener('click', () => openTransactionModal());
    document.getElementById('btnMobileFab').addEventListener('click', () => openTransactionModal());

    const runManualSync = async () => {
      if (!syncManager.isConfigured()) {
        showToast('Primero vincula tu URL de Google Sheets aquí');
        switchView('profile');
        return;
      }
      showToast('Sincronizando Celular ↔ PC ↔ Google Sheets...');
      const r = await syncManager.forceBidirectionalSync();
      if (r.ok) {
        showToast(`Sincronizado (${store.state.transactions.length} movimientos en total)`);
      } else {
        showToast('Error al sincronizar: revisa Ajustes y Google Sheets');
        switchView('profile');
      }
    };

    btnForceSync?.addEventListener('click', runManualSync);
    btnSyncBadge.addEventListener('click', () => {
      if (syncManager.isConfigured()) runManualSync();
      else switchView('profile');
    });

    syncManager.onStatusChange(updateSyncBadgeUI);
    updateSyncBadgeUI({ status: syncManager.status, sheetName: syncManager.sheetName });

    modalBackdrop.addEventListener('click', (e) => {
      if (e.target === modalBackdrop) closeModal();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    store.subscribe(() => {
      populatePeriodSelectors();
      updateAlertsBellBadge();
      renderCurrentView();
    });

    updateAlertsBellBadge();
    renderCurrentView();

    if (syncManager.isConfigured()) {
      syncManager.forceBidirectionalSync();
    }
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
  }

  function populatePeriodSelectors() {
    const { selectedYear, selectedMonth } = store.state.settings;
    selectMonth.innerHTML = MONTHS.map(
      (m, i) => `<option value="${i}" ${i === Number(selectedMonth) ? 'selected' : ''}>${m}</option>`
    ).join('');

    // Solo mostrar los años activos desde el actual en adelante (sin 2024/2025 ni tope fijo en 2027)
    const years = Array.isArray(store.state.years) && store.state.years.length > 0
      ? [...store.state.years].sort((a, b) => a - b)
      : [new Date().getFullYear()];

    selectYear.innerHTML = years
      .map((y) => `<option value="${y}" ${y === Number(selectedYear) ? 'selected' : ''}>${y}</option>`)
      .join('');
  }

  function updateAlertsBellBadge() {
    const { selectedYear, selectedMonth } = store.state.settings;
    const summary = store.getMonthSummary(selectedYear, selectedMonth);
    const count = summary.alerts.length;
    if (count > 0) {
      notifBadge.hidden = false;
      notifBadge.textContent = String(count);
    } else {
      notifBadge.hidden = true;
    }
  }

  function switchView(viewName) {
    currentView = viewName;
    document.querySelectorAll('[data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === viewName);
    });
    renderCurrentView();
  }

  function updateSyncBadgeUI({ status, sheetName }) {
    btnSyncBadge.setAttribute('data-status', status);
    if (btnForceSync) {
      btnForceSync.classList.toggle('is-syncing', status === 'syncing');
      if (btnForceSyncLabel) {
        btnForceSyncLabel.textContent = status === 'syncing' ? 'Sincronizando...' : 'Actualizar';
      }
    }
    const map = {
      unconfigured: 'Conectar Sheets',
      idle: sheetName ? `Sheets: ${sheetName}` : 'Sheets conectado',
      syncing: 'Sincronizando...',
      synced: sheetName ? `Cloud: ${sheetName}` : 'Sincronizado',
      offline: 'Modo local',
      error: 'Error Sheets'
    };
    syncStatusText.textContent = map[status] || 'Google Sheets';
  }

  function showToast(msg) {
    toastMsg.textContent = msg;
    toastMsg.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastMsg.classList.remove('show'), 3200);
  }

  function openModal(html) {
    modalContent.innerHTML = html;
    modalBackdrop.classList.add('open');
  }

  function closeModal() {
    modalBackdrop.classList.remove('open');
    modalContent.innerHTML = '';
  }

  function renderCurrentView() {
    if (currentView === 'home') renderHomeView();
    else if (currentView === 'transactions') renderTransactionsView();
    else if (currentView === 'accounts') renderAccountsView();
    else if (currentView === 'goals') renderGoalsAndInvestmentsView();
    else if (currentView === 'reports') renderReportsView();
    else if (currentView === 'profile') renderProfileAndSheetsView();
  }

  // ==================== 1. INICIO Y PRESUPUESTO ====================

  function renderHomeView() {
    const { selectedYear, selectedMonth, primaryCurrency, hideBalance } = store.state.settings;
    const userName = store.state.profile.name || 'Bienvenido';
    const summary = store.getMonthSummary(selectedYear, selectedMonth);
    const balances = store.getBalancesOverview();

    const mainAvailable = balances.hasAccounts ? balances.totalRD : summary.availableBalance;
    const criticalAlerts = summary.alerts.filter((a) => a.level === 'danger');
    const warningAlerts = summary.alerts.filter((a) => a.level === 'warning');

    const homeDonutSegments = [
      { label: 'Gastos Fijos', value: summary.sections.facturas.real, color: '#2563eb' },
      { label: 'Gastos Varios', value: summary.sections.gastos.real, color: '#d97706' },
      { label: 'Ahorro e Inversión', value: summary.totalSavingsReal, color: '#059669' },
      { label: 'Abonos a Deudas', value: summary.totalDebtPaymentsReal, color: '#dc2626' }
    ];

    const debtTypeLabel = (t) => (t === 'loan' ? 'Préstamo' : t === 'other' ? 'Otra Deuda' : 'Tarjeta Dual');

    // Detectar si existen movimientos sincronizados en otros meses cuando el mes seleccionado actual está vacío
    const otherMonthTxs = store.state.transactions.filter(
      (t) => Number(t.year) !== Number(selectedYear) || Number(t.month) !== Number(selectedMonth)
    );
    const latestOtherTx = summary.transactions.length === 0 && otherMonthTxs.length > 0 ? otherMonthTxs[0] : null;

    // Solo mostrar las 5 secciones reales de presupuesto (se elimina Créditos y Deudas duplicado)
    const budgetCardsHtml = BUDGET_SECTIONS.map((secKey) => {
      const sec = summary.sections[secKey];
      const isIncome = secKey === 'ingresos';
      const isFixedBill = secKey === 'facturas';

      const rowsHtml =
        sec.items.length === 0
          ? `<div class="empty-hint">Sin categorías en ${escapeHtml(sec.label)}. Pulsa <strong>+ Categoría</strong>.</div>`
          : `<div class="budget-item-list">
              ${sec.items
                .map((item) => {
                  const barWidth = item.isOver ? 100 : Math.min(100, Math.max(0, item.pct));
                  const barClass = item.isOver ? 'bar-exceeded' : 'bar-available';

                  const paidBadge = isFixedBill
                    ? item.paidStatus === 'pagado'
                      ? `<span style="color:var(--income); font-weight:700;">Pagado${item.lastPaidDate ? ` (${item.lastPaidDate})` : ''}${item.lastPaidVia ? ` · ${escapeHtml(item.lastPaidVia)}` : ''}</span> · `
                      : item.paidStatus === 'parcial'
                      ? `<span style="color:var(--warning); font-weight:700;">Parcial (${item.lastPaidDate})</span> · `
                      : `<span style="color:var(--text-muted); font-weight:700;">Pendiente</span> · `
                    : '';

                  const statusMsg = isIncome
                    ? item.budget > 0
                      ? `${item.pct.toFixed(0)}% recibido`
                      : 'Monto variable'
                    : item.isOver
                    ? `Excedido por ${formatMoney(Math.abs(item.diff), primaryCurrency, hideBalance)}`
                    : item.isAtLimit
                    ? '100% completado (en presupuesto)'
                    : item.isUnbudgetedSpend
                    ? 'Sin presupuesto asignado'
                    : isFixedBill && item.paidStatus === 'pagado'
                    ? 'Al día'
                    : `Disponible: ${formatMoney(item.diff, primaryCurrency, hideBalance)}`;

                  return `
                    <div class="budget-row ${item.isOver ? 'over-budget' : ''}">
                      <div class="budget-row-top">
                        <div class="cat-badge">
                          <span class="cat-icon" style="background:${item.pastel || 'var(--primary-soft)'}">${escapeHtml(item.icon)}</span>
                          <div>
                            <div>${escapeHtml(item.name)}</div>
                            ${item.lastNote ? `<div class="kpi-sub">${escapeHtml(item.lastNote)}</div>` : ''}
                          </div>
                        </div>
                        <div class="budget-amounts">
                          <strong class="${item.isOver ? 'text-danger' : ''}">${formatMoney(item.real, primaryCurrency, hideBalance)}</strong>
                          <span>de ${formatMoney(item.budget, primaryCurrency, hideBalance)}</span>
                        </div>
                      </div>
                      <div class="progress-track">
                        <div class="progress-fill ${barClass}" style="width:${barWidth}%"></div>
                      </div>
                      <div class="budget-row-foot">
                        <span class="${item.isOver ? 'text-danger' : 'text-positive'}" style="${!item.isOver && item.real === 0 ? 'color:var(--text-muted) !important;' : ''}">${paidBadge}${statusMsg}</span>
                        <div style="display:flex; gap:5px;">
                          <button class="mini-btn" data-quick-tx="${secKey}" data-cat-id="${item.id}" data-prefill-amt="${item.diff > 0 && isFixedBill ? item.diff : ''}">${isFixedBill && item.paidStatus !== 'pagado' ? 'Pagar' : '+ Mov'}</button>
                          <button class="mini-btn" data-edit-cat="${secKey}" data-cat-id="${item.id}" title="Editar presupuesto">Editar</button>
                          <button class="mini-btn" data-del-cat="${secKey}" data-cat-id="${item.id}" title="Eliminar categoría">✕</button>
                        </div>
                      </div>
                    </div>`;
                })
                .join('')}
            </div>`;

      return `
        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">${sec.icon} ${escapeHtml(sec.label)}</div>
              <div class="kpi-sub">
                Real: <strong>${formatMoney(sec.real, primaryCurrency, hideBalance)}</strong> · Presupuesto: ${formatMoney(sec.budget, primaryCurrency, hideBalance)}
              </div>
            </div>
            <button class="btn" data-add-cat="${secKey}">+ Categoría</button>
          </div>
          ${rowsHtml}
        </section>`;
    }).join('');

    viewContainer.innerHTML = `
      ${
        latestOtherTx
          ? `<div class="alert-banner warning" style="align-items:center;">
              <div>
                <strong>Tienes ${otherMonthTxs.length} movimiento(s) sincronizados en otros meses (ej. ${MONTHS[latestOtherTx.month]} ${latestOtherTx.year})</strong>
                <div style="font-size:0.82rem; margin-top:2px; color:var(--text);">
                  Estás viendo <strong>${summary.monthName} ${selectedYear}</strong>. Cambia al mes donde los registraste o revisa todos tus movimientos juntos.
                </div>
              </div>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button class="btn btn-primary" id="btnJumpLatestTxMonth">Ir a ${MONTHS[latestOtherTx.month]} ${latestOtherTx.year}</button>
                <button class="btn" id="btnSeeAllMonthsTxs">Ver todos</button>
              </div>
            </div>`
          : ''
      }
      ${
        criticalAlerts.length > 0
          ? `<div class="alert-banner danger">
              <div>
                <strong>¡Alerta de Presupuesto Excedido! ${criticalAlerts.length} categoría(s) superaron su límite</strong>
                <div style="font-size:0.82rem; margin-top:3px;">
                  ${criticalAlerts
                    .slice(0, 3)
                    .map((a) => `${escapeHtml(a.category)} (${a.pct.toFixed(0)}% · ${escapeHtml(a.message)})`)
                    .join('  |  ')}
                </div>
              </div>
              <button class="btn" id="btnBannerSeeAlerts">Ver excesos</button>
            </div>`
          : ''
      }

      <!-- Tarjeta Ejecutiva Principal -->
      <section class="hero-blue-card">
        <div class="hero-greeting-row">
          <div class="hero-user" id="btnEditNameQuick" title="Personalizar saludo">
            <span class="hero-avatar">
              <svg class="svg-ico" viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            </span>
            <span>Hola, ${escapeHtml(userName)}</span>
          </div>
          <button class="eye-btn" id="btnToggleHideBalance">
            ${hideBalance ? 'Mostrar saldos' : 'Ocultar saldos'}
          </button>
        </div>

        <div class="hero-grid">
          <div class="hero-balance-box">
            <div class="hero-balance-label">
              <span>${balances.hasAccounts ? 'Liquidez Disponible en Bancos (RD$)' : `Flujo Neto Disponible (${summary.monthName})`}</span>
              <span>${summary.alerts.length > 0 ? `${summary.alerts.length} alerta(s)` : 'En control'}</span>
            </div>
            <div class="hero-balance-amount">${formatMoney(mainAvailable, primaryCurrency, hideBalance)}</div>
            ${balances.totalUS > 0 ? `<div style="margin-top:6px; font-size:0.85rem; color:#93c5fd; font-weight:600;">Disponible en Dólares: ${formatMoney(balances.totalUS, 'US$', hideBalance)}</div>` : ''}
          </div>

          <div class="hero-metrics-side">
            <div class="hero-stat-tile">
              <span>Ingresos (${summary.monthName})</span>
              <strong style="color:#6ee7b7">${formatMoney(summary.totalIncomeReal, primaryCurrency, hideBalance)}</strong>
            </div>
            <div class="hero-stat-tile">
              <span>Gastos Fijos + Varios (${summary.monthName})</span>
              <strong style="color:#fca5a5">${formatMoney(summary.totalExpensesReal, primaryCurrency, hideBalance)}</strong>
            </div>
            <div class="hero-stat-tile">
              <span>Deuda Acumulada RD$</span>
              <strong style="color:#fde68a">${formatMoney(balances.debtRD, 'RD$', hideBalance)}</strong>
            </div>
            <div class="hero-stat-tile">
              <span>Deuda Acumulada US$</span>
              <strong style="color:#fde68a">${formatMoney(balances.debtUS, 'US$', hideBalance)}</strong>
            </div>
          </div>
        </div>
      </section>

      <!-- 4 Botones Ejecutivos de Acción Rápida -->
      <div class="quick-actions-row">
        <button class="quick-circle-btn" id="qaExpense">
          <span class="qc-icon" style="background:var(--danger-soft); color:var(--danger);">
            <svg class="svg-ico" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>
          </span>
          <div>
            <span class="qc-label">Registrar Gasto</span>
            <span class="qc-sub">Gastos Fijos o Gastos Varios</span>
          </div>
        </button>

        <button class="quick-circle-btn" id="qaIncome">
          <span class="qc-icon" style="background:var(--income-soft); color:var(--income);">
            <svg class="svg-ico" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
          </span>
          <div>
            <span class="qc-label">Registrar Ingreso</span>
            <span class="qc-sub">Quincena, sueldo o extra</span>
          </div>
        </button>

        <button class="quick-circle-btn" id="qaPayCard">
          <span class="qc-icon" style="background:var(--primary-soft); color:var(--primary);">
            <svg class="svg-ico" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>
          </span>
          <div>
            <span class="qc-label">Pagar Deuda / Tarjeta</span>
            <span class="qc-sub">Tarjeta, préstamo u otra</span>
          </div>
        </button>

        <button class="quick-circle-btn" id="qaReports">
          <span class="qc-icon" style="background:var(--purple-soft); color:var(--purple);">
            <svg class="svg-ico" viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16v-3"/></svg>
          </span>
          <div>
            <span class="qc-label">Comparativo y Gráficas</span>
            <span class="qc-sub">Análisis entre meses</span>
          </div>
        </button>
      </div>

      <!-- Cuentas Bancarias, Efectivo, Tarjetas, Préstamos y Botones Personalizados -->
      <section class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Cuentas, Efectivo, Tarjetas y Préstamos (Saldos Continuos)</div>
            <div class="kpi-sub">Tus balances y deudas se arrastran continuamente mes tras mes; crea botones personalizados o maneja tu Efectivo aparte.</div>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            <button class="btn" id="btnHomeAddBank">+ Cuenta</button>
            <button class="btn" id="btnHomeAddCash">+ Efectivo</button>
            <button class="btn btn-primary" id="btnHomeAddCard">+ Tarjeta</button>
            <button class="btn" id="btnHomeAddLoan">+ Préstamo</button>
            <button class="btn" id="btnHomeAddOther">+ Otra Deuda</button>
            <button class="btn" id="btnAddWalletGroup">+ Botón</button>
            ${store.state.accounts.length >= 2 ? `<button class="btn" id="btnHomeTransfer">Transferir</button>` : ''}
          </div>
        </div>

        ${(() => {
          const customGroups = Array.isArray(store.state.settings.walletGroups) ? store.state.settings.walletGroups : [];
          const validCustom = customGroups.find((g) => g.id === walletTab);
          if (!['accounts', 'cash', 'cards', 'loans', 'other', 'all'].includes(walletTab) && !validCustom) {
            walletTab = 'accounts';
          }

          const accountsList = store.state.accounts.filter((a) => a.type !== 'cash' && !a.groupId);
          const cashList = store.state.accounts.filter((a) => a.type === 'cash' && !a.groupId);
          const cardsList = store.state.debts.filter((d) => (!d.type || d.type === 'card') && !d.groupId);
          const loansList = store.state.debts.filter((d) => d.type === 'loan' && !d.groupId);
          const otherList = store.state.debts.filter((d) => d.type === 'other' && !d.groupId);

          let visibleAccounts = [];
          let visibleDebts = [];
          if (validCustom) {
            visibleAccounts = store.state.accounts.filter((a) => a.groupId === validCustom.id);
            visibleDebts = store.state.debts.filter((d) => d.groupId === validCustom.id);
          } else if (walletTab === 'all') {
            visibleAccounts = store.state.accounts;
            visibleDebts = store.state.debts;
          } else if (walletTab === 'accounts') {
            visibleAccounts = accountsList;
          } else if (walletTab === 'cash') {
            visibleAccounts = cashList;
          } else if (walletTab === 'cards') {
            visibleDebts = cardsList;
          } else if (walletTab === 'loans') {
            visibleDebts = loansList;
          } else if (walletTab === 'other') {
            visibleDebts = otherList;
          }

          const emptyLabelMap = {
            accounts: 'No tienes cuentas bancarias registradas todavía. Pulsa <strong>+ Cuenta</strong> para agregar una.',
            cash: 'No tienes una cartera de <strong>Efectivo</strong> creada todavía. Pulsa <strong>+ Efectivo</strong> para crearla y luego podrás retirar dinero desde tu banco y pagar gastos en efectivo.',
            cards: 'No tienes tarjetas de crédito registradas todavía. Pulsa <strong>+ Tarjeta</strong> para agregar una.',
            loans: 'No tienes préstamos registrados todavía. Pulsa <strong>+ Préstamo</strong> para agregar uno.',
            other: 'No tienes otras deudas registradas todavía. Pulsa <strong>+ Otra Deuda</strong> para agregar una.',
            all: 'Registra tus <strong>Cuentas de Banco</strong>, <strong>Efectivo</strong>, <strong>Tarjetas de Crédito</strong>, <strong>Préstamos</strong> u <strong>Otras Deudas</strong>.'
          };

          const emptyActionBtn = validCustom
            ? `<button class="btn btn-primary" data-quick-add-custom-group="${validCustom.id}" style="margin-top:10px;">+ Agregar a ${escapeHtml(validCustom.name)}</button>`
            : walletTab === 'cash'
            ? '<button class="btn btn-primary" data-quick-add-wallet="cash" style="margin-top:10px;">+ Agregar Efectivo</button>'
            : walletTab === 'cards'
            ? '<button class="btn btn-primary" data-quick-add-wallet="card" style="margin-top:10px;">+ Agregar Tarjeta</button>'
            : walletTab === 'loans'
            ? '<button class="btn btn-primary" data-quick-add-wallet="loan" style="margin-top:10px;">+ Agregar Préstamo</button>'
            : walletTab === 'other'
            ? '<button class="btn btn-primary" data-quick-add-wallet="other" style="margin-top:10px;">+ Agregar Otra Deuda</button>'
            : walletTab === 'accounts'
            ? '<button class="btn btn-primary" data-quick-add-wallet="account" style="margin-top:10px;">+ Agregar Cuenta</button>'
            : '';

          const canWithdrawToCash = cashList.length > 0 && store.state.accounts.some((a) => a.type !== 'cash');

          return `
            <div class="segmented-tabs" style="margin-bottom:14px; flex-wrap:wrap; gap:6px;">
              <button type="button" class="seg-btn ${walletTab === 'accounts' ? 'active' : ''}" data-wallet-tab="accounts">🏦 Cuentas (${accountsList.length})</button>
              <button type="button" class="seg-btn ${walletTab === 'cash' ? 'active' : ''}" data-wallet-tab="cash">💵 Efectivo (${cashList.length})</button>
              <button type="button" class="seg-btn ${walletTab === 'cards' ? 'active' : ''}" data-wallet-tab="cards">💳 Tarjetas (${cardsList.length})</button>
              <button type="button" class="seg-btn ${walletTab === 'loans' ? 'active' : ''}" data-wallet-tab="loans">📄 Préstamos (${loansList.length})</button>
              <button type="button" class="seg-btn ${walletTab === 'other' ? 'active' : ''}" data-wallet-tab="other">📌 Otras Deudas (${otherList.length})</button>
              ${customGroups
                .map((g) => {
                  const cnt =
                    store.state.accounts.filter((a) => a.groupId === g.id).length +
                    store.state.debts.filter((d) => d.groupId === g.id).length;
                  return `<span style="display:inline-flex; align-items:center; gap:2px;">
                    <button type="button" class="seg-btn ${walletTab === g.id ? 'active' : ''}" data-wallet-tab="${g.id}">${escapeHtml(g.icon || '📁')} ${escapeHtml(g.name)} (${cnt})</button>
                    <button type="button" class="mini-btn text-danger" data-del-wallet-group="${g.id}" title="Eliminar botón ${escapeHtml(g.name)}" style="padding:2px 6px;">✕</button>
                  </span>`;
                })
                .join('')}
              <button type="button" class="seg-btn ${walletTab === 'all' ? 'active' : ''}" data-wallet-tab="all">Todas (${store.state.accounts.length + store.state.debts.length})</button>
            </div>
            ${
              walletTab === 'cash' && cashList.length > 0
                ? `<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding:10px 12px; border-radius:10px; background:var(--bg-soft, #f8fafc); border:1px solid var(--border); margin-bottom:12px;">
                     <div class="kpi-sub" style="margin:0;">Si retiras dinero de tu banco hacia Efectivo, es una transferencia (no suma como gasto). Al pagar un gasto con Efectivo, sí se registra como gasto del mes y se descuenta de aquí.</div>
                     ${canWithdrawToCash ? `<button type="button" class="btn btn-primary" id="btnCashWithdraw" data-cash-target="${cashList[0].id}">💵 Retirar de Banco → Efectivo</button>` : ''}
                   </div>`
                : validCustom
                ? `<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding:8px 12px; border-radius:10px; background:var(--bg-soft, #f8fafc); border:1px solid var(--border); margin-bottom:12px;">
                     <div class="kpi-sub" style="margin:0;">Botón personalizado: <strong>${escapeHtml(validCustom.icon || '📁')} ${escapeHtml(validCustom.name)}</strong></div>
                     <div style="display:flex; gap:6px; flex-wrap:wrap;">
                       <button type="button" class="btn btn-primary" data-quick-add-custom-group="${validCustom.id}">+ Agregar aquí</button>
                       <button type="button" class="btn text-danger" data-del-wallet-group="${validCustom.id}">🗑️ Eliminar botón</button>
                     </div>
                   </div>`
                : ''
            }
            ${
              visibleAccounts.length === 0 && visibleDebts.length === 0
                ? `<div class="empty-hint">
                     <div>${validCustom ? `No tienes elementos en <strong>${escapeHtml(validCustom.name)}</strong> todavía.` : emptyLabelMap[walletTab] || emptyLabelMap.all}</div>
                     ${emptyActionBtn}
                   </div>`
                : `<div class="banks-strip">
                    ${visibleAccounts
                      .map(
                        (a) => `
                      <div class="bank-mini-card">
                        <div class="budget-row-top">
                          <div>
                            <div class="kpi-sub">${a.type === 'cash' ? '💵 Efectivo' : a.type === 'savings' ? 'Cuenta Ahorro' : 'Cuenta Banco'} (${a.currency})</div>
                            <strong>${escapeHtml(a.name)}</strong>
                          </div>
                          <strong class="text-positive" style="font-size:1.02rem;">${formatMoney(a.balance, a.currency, hideBalance)}</strong>
                        </div>
                        <div style="display:flex; justify-content:flex-end; gap:5px;">
                          <button class="mini-btn" data-edit-acc="${a.id}">Editar</button>
                          <button class="mini-btn text-danger" data-del-acc="${a.id}" title="Eliminar cuenta">✕</button>
                        </div>
                      </div>`
                      )
                      .join('')}
                    ${visibleDebts
                      .map(
                        (d) => `
                      <div class="dual-currency-card">
                        <div class="budget-row-top">
                          <div>
                            <div class="kpi-sub">${debtTypeLabel(d.type)}${d.dueDay ? ` · Pago día ${d.dueDay}` : ''}</div>
                            <strong>${escapeHtml(d.name)}</strong>
                          </div>
                          <div style="display:flex; gap:5px;">
                            <button class="mini-btn" data-pay-specific-debt="${d.id}">Abonar</button>
                            <button class="mini-btn" data-edit-debt="${d.id}">Editar</button>
                            <button class="mini-btn text-danger" data-del-debt="${d.id}" title="Eliminar tarjeta o deuda">✕</button>
                          </div>
                        </div>
                        <div class="dual-balances-grid">
                          <div class="currency-box">
                            <small>Deuda RD$</small>
                            <strong class="${d.balanceRD > 0 ? 'text-danger' : 'text-positive'}">${formatMoney(d.balanceRD, 'RD$', hideBalance)}</strong>
                          </div>
                          <div class="currency-box">
                            <small>Deuda US$</small>
                            <strong class="${d.balanceUS > 0 ? 'text-danger' : 'text-positive'}">${formatMoney(d.balanceUS, 'US$', hideBalance)}</strong>
                          </div>
                        </div>
                      </div>`
                      )
                      .join('')}
                  </div>`
            }
          `;
        })()}
      </section>

      <!-- Distribución del Mes + Acciones de Plantilla Excel -->
      <div class="two-col">
        <section class="card">
          <div class="card-header">
            <div class="card-title">Distribución Ejecutada (${summary.monthName})</div>
            <button class="link-btn" id="btnLinkReports">Abrir analítica completa ›</button>
          </div>
          ${renderDonutChart(
            homeDonutSegments,
            'Total Salidas',
            formatMoney(summary.totalOutflowReal, primaryCurrency, hideBalance),
            primaryCurrency,
            hideBalance
          )}
        </section>

        <section class="card">
          <div class="card-header">
            <div class="card-title">Herramientas de Presupuesto (${summary.monthName} ${selectedYear})</div>
            <button class="link-btn" id="btnOpenCopyBudget">Copiar a otros meses ›</button>
          </div>
          <p class="kpi-sub" style="margin-bottom:14px;">
            Cada mes es independiente (los gastos de un mes nunca se mezclan con otro) y puedes variar los montos mes por mes igual que en tu Excel 2026.
          </p>
          <div style="display:flex; flex-wrap:wrap; gap:8px;">
            <button class="btn btn-primary" id="btnNewCatHome">+ Nueva Categoría</button>
            <button class="btn" id="btnApplyExcelBudgets">Cargar montos Excel (${summary.monthName})</button>
            <button class="btn" id="btnApplyExcelYear">Cargar Excel 2026 (12 meses)</button>
          </div>
        </section>
      </div>

      <!-- Gráfica Comparativa Directa: Gasto Real vs. Presupuesto -->
      <section class="card">
        <div class="card-header">
          <div>
            <div class="card-title">📊 Comparativo Gasto Real vs. Presupuesto (${expVsBudFilter === 'annual12' ? `Año ${selectedYear}` : `${summary.monthName} ${selectedYear}`})</div>
            <div class="kpi-sub">Franja verde mientras tengas disponibilidad · Rojo intenso si una categoría supera su presupuesto</div>
          </div>
          <div class="segmented-tabs">
            <button type="button" class="seg-btn ${expVsBudFilter === 'all' ? 'active' : ''}" data-evb-filter="all">Todos los Gastos</button>
            <button type="button" class="seg-btn ${expVsBudFilter === 'facturas' ? 'active' : ''}" data-evb-filter="facturas">Gastos Fijos</button>
            <button type="button" class="seg-btn ${expVsBudFilter === 'gastos' ? 'active' : ''}" data-evb-filter="gastos">Gastos Varios</button>
            <button type="button" class="seg-btn ${expVsBudFilter === 'ahorros_inv' ? 'active' : ''}" data-evb-filter="ahorros_inv">Ahorro e Inv.</button>
            <button type="button" class="seg-btn ${expVsBudFilter === 'annual12' ? 'active' : ''}" data-evb-filter="annual12">12 Meses</button>
          </div>
        </div>
        ${renderExpenseVsBudgetChart(
          summary,
          expVsBudFilter === 'annual12' ? store.getAnnualSummary(selectedYear) : null,
          {
            filter: expVsBudFilter,
            maxItems: 100,
            currency: primaryCurrency,
            masked: hideBalance
          }
        )}
      </section>

      <!-- Las 5 Secciones del Presupuesto -->
      <div class="sections-grid">
        ${budgetCardsHtml}
      </div>
    `;

    document.getElementById('btnJumpLatestTxMonth')?.addEventListener('click', () => {
      if (latestOtherTx) {
        store.setPeriod(latestOtherTx.year, latestOtherTx.month);
      }
    });
    document.getElementById('btnSeeAllMonthsTxs')?.addEventListener('click', () => {
      txScope = 'all';
      switchView('transactions');
    });
    document.getElementById('btnBannerSeeAlerts')?.addEventListener('click', openAlertsCenterModal);
    document.getElementById('btnToggleHideBalance')?.addEventListener('click', () => {
      store.updateSettings({ hideBalance: !hideBalance });
    });
    document.getElementById('btnEditNameQuick')?.addEventListener('click', () => {
      const name = prompt('Escribe tu nombre:', store.state.profile.name || '');
      if (name !== null) store.updateProfile({ name: name.trim() });
    });

    document.getElementById('qaExpense')?.addEventListener('click', () => openTransactionModal({ section: 'gastos' }));
    document.getElementById('qaIncome')?.addEventListener('click', () => openTransactionModal({ section: 'ingresos' }));
    document.getElementById('qaPayCard')?.addEventListener('click', () => openDebtPaymentModal());
    document.getElementById('qaReports')?.addEventListener('click', () => switchView('reports'));

    document.getElementById('btnHomeAddBank')?.addEventListener('click', () => openAccountModal());
    document.getElementById('btnHomeAddCash')?.addEventListener('click', () => openAccountModal(null, 'cash'));
    document.getElementById('btnHomeAddCard')?.addEventListener('click', () => openDebtModal(null, 'card'));
    document.getElementById('btnHomeAddLoan')?.addEventListener('click', () => openDebtModal(null, 'loan'));
    document.getElementById('btnHomeAddOther')?.addEventListener('click', () => openDebtModal(null, 'other'));
    document.getElementById('btnAddWalletGroup')?.addEventListener('click', () => openWalletGroupModal());
    document.getElementById('btnHomeTransfer')?.addEventListener('click', () => openTransactionModal({ section: 'transferencia' }));
    document.getElementById('btnCashWithdraw')?.addEventListener('click', (e) => {
      openTransactionModal({ section: 'transferencia', targetId: e.currentTarget.dataset.cashTarget || '' });
    });
    viewContainer.querySelectorAll('[data-wallet-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        walletTab = b.dataset.walletTab;
        renderHomeView();
      })
    );
    viewContainer.querySelectorAll('[data-del-wallet-group]').forEach((b) =>
      b.addEventListener('click', () => {
        const gid = b.dataset.delWalletGroup;
        if (confirm('¿Eliminar este botón personalizado? (Tus cuentas o deudas dentro de él no se borrarán, solo volverán a su pestaña normal)')) {
          store.deleteWalletGroup(gid);
          if (walletTab === gid) walletTab = 'accounts';
          showToast('Botón eliminado');
        }
      })
    );
    viewContainer.querySelectorAll('[data-quick-add-wallet]').forEach((b) =>
      b.addEventListener('click', () => {
        const t = b.dataset.quickAddWallet;
        if (t === 'account') openAccountModal();
        else if (t === 'cash') openAccountModal(null, 'cash');
        else openDebtModal(null, t);
      })
    );
    viewContainer.querySelectorAll('[data-quick-add-custom-group]').forEach((b) =>
      b.addEventListener('click', () => {
        const gid = b.dataset.quickAddCustomGroup;
        const grp = (store.state.settings.walletGroups || []).find((g) => g.id === gid);
        if (grp && grp.kind === 'debt') openDebtModal(null, 'other', gid);
        else openAccountModal(null, 'bank', gid);
      })
    );
    document.getElementById('btnLinkReports')?.addEventListener('click', () => switchView('reports'));
    document.getElementById('btnOpenCopyBudget')?.addEventListener('click', () => openCopyBudgetModal());
    document.getElementById('btnNewCatHome')?.addEventListener('click', () => openBudgetCategoryModal('facturas'));
    document.getElementById('btnApplyExcelBudgets')?.addEventListener('click', () => {
      if (confirm(`¿Cargar los montos presupuestados de referencia de tu Excel 2026 en ${MONTHS[selectedMonth]} ${selectedYear}?`)) {
        store.loadExcelCategoriesForMonth(selectedYear, selectedMonth, true);
        showToast(`Montos Excel aplicados a ${MONTHS[selectedMonth]}`);
      }
    });
    document.getElementById('btnApplyExcelYear')?.addEventListener('click', () => {
      if (confirm(`¿Cargar el cronograma completo de montos de tu Excel 2026 en los 12 meses de ${selectedYear} (incluyendo variaciones mensuales y extras de diciembre)?`)) {
        store.loadExcelCategoriesForYear(selectedYear, true);
        showToast(`Cronograma Excel 2026 aplicado a los 12 meses de ${selectedYear}`);
      }
    });

    viewContainer.querySelectorAll('[data-evb-filter]').forEach((b) =>
      b.addEventListener('click', () => {
        expVsBudFilter = b.dataset.evbFilter;
        renderHomeView();
      })
    );
    viewContainer.querySelectorAll('[data-JumpMonth]').forEach((col) =>
      col.addEventListener('click', () => {
        expVsBudFilter = 'all';
        store.setPeriod(selectedYear, Number(col.getAttribute('data-JumpMonth')));
      })
    );
    viewContainer.querySelectorAll('[data-pay-specific-debt]').forEach((b) =>
      b.addEventListener('click', () => openDebtPaymentModal(b.dataset.paySpecificDebt))
    );
    viewContainer.querySelectorAll('[data-edit-acc]').forEach((b) =>
      b.addEventListener('click', () => openAccountModal(b.dataset.editAcc))
    );
    viewContainer.querySelectorAll('[data-del-acc]').forEach((b) =>
      b.addEventListener('click', () => openConfirmDeleteEntityModal('account', b.dataset.delAcc))
    );
    viewContainer.querySelectorAll('[data-edit-debt]').forEach((b) =>
      b.addEventListener('click', () => openDebtModal(b.dataset.editDebt))
    );
    viewContainer.querySelectorAll('[data-del-debt]').forEach((b) =>
      b.addEventListener('click', () => openConfirmDeleteEntityModal('debt', b.dataset.delDebt))
    );

    viewContainer.querySelectorAll('[data-add-cat]').forEach((b) =>
      b.addEventListener('click', () => openBudgetCategoryModal(b.dataset.addCat))
    );
    viewContainer.querySelectorAll('[data-edit-cat]').forEach((b) =>
      b.addEventListener('click', () => openBudgetCategoryModal(b.dataset.editCat, b.dataset.catId))
    );
    viewContainer.querySelectorAll('[data-del-cat]').forEach((b) =>
      b.addEventListener('click', () => openDeleteCategoryModal(selectedYear, selectedMonth, b.dataset.delCat, b.dataset.catId))
    );
    viewContainer.querySelectorAll('[data-quick-tx]').forEach((b) =>
      b.addEventListener('click', () =>
        openTransactionModal({
          section: b.dataset.quickTx,
          categoryId: b.dataset.catId,
          amount: b.dataset.prefillAmt || ''
        })
      )
    );
  }

  // ==================== 2. TRANSACCIONES ====================

  function renderTransactionsView() {
    const { selectedYear, selectedMonth, primaryCurrency, hideBalance } = store.state.settings;
    const monthTxs = store.getMonthTransactions(selectedYear, selectedMonth);
    const totalAllTxs = store.state.transactions;
    const baseTxs = txScope === 'all' ? totalAllTxs : monthTxs;

    const filtered = baseTxs.filter((tx) => {
      if (txFilterSection === 'expenses_all' && (tx.section === 'ingresos' || tx.section === 'transferencia' || tx.section === 'creditos')) return false;
      if (txFilterSection !== 'all' && txFilterSection !== 'expenses_all' && tx.section !== txFilterSection) return false;
      if (txSearchQuery) {
        const q = txSearchQuery.toLowerCase();
        return (
          tx.categoryName.toLowerCase().includes(q) ||
          (tx.description || '').toLowerCase().includes(q) ||
          (tx.paymentSourceName || '').toLowerCase().includes(q) ||
          (tx.targetName || '').toLowerCase().includes(q)
        );
      }
      return true;
    });

    const describeFlow = (tx) => {
      const parts = [];
      if (tx.paymentSourceName) parts.push(tx.paymentSourceName);
      if (tx.targetName) parts.push(`→ ${tx.targetName} (${tx.debtCurrency || tx.currency})`);
      return parts.length > 0 ? parts.join(' ') : 'Registro directo';
    };

    viewContainer.innerHTML = `
      <section class="card">
        <div class="card-header">
          <div>
            <div class="card-title">
              Registro de Movimientos — ${txScope === 'all' ? `Todos los Períodos (${totalAllTxs.length})` : `${MONTHS[selectedMonth]} ${selectedYear}`}
            </div>
            <div class="kpi-sub">${filtered.length} registro(s) en vista</div>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:8px;">
            <div class="segmented-tabs">
              <button class="seg-btn ${txScope === 'month' ? 'active' : ''}" data-txscope="month">Este Mes (${monthTxs.length})</button>
              <button class="seg-btn ${txScope === 'all' ? 'active' : ''}" data-txscope="all">Todos los Meses (${totalAllTxs.length})</button>
            </div>
            <button class="btn" id="btnTxPayDebt">Pagar Deuda</button>
            <button class="btn btn-primary" id="btnNewTxFromFeed">+ Registrar Gasto / Ingreso</button>
          </div>
        </div>

        <div class="field" style="margin-bottom:12px;">
          <input type="search" id="txSearchBox" placeholder="Buscar por categoría, nota, banco o tarjeta..." value="${escapeHtml(txSearchQuery)}" />
        </div>

        <div class="segmented-tabs" style="margin-bottom:16px;">
          <button class="seg-btn ${txFilterSection === 'all' ? 'active' : ''}" data-txf="all">Todas</button>
          <button class="seg-btn ${txFilterSection === 'facturas' ? 'active' : ''}" data-txf="facturas">Gastos Fijos</button>
          <button class="seg-btn ${txFilterSection === 'gastos' ? 'active' : ''}" data-txf="gastos">Gastos Varios</button>
          <button class="seg-btn ${txFilterSection === 'ingresos' ? 'active' : ''}" data-txf="ingresos">Ingresos</button>
          <button class="seg-btn ${txFilterSection === 'creditos' ? 'active' : ''}" data-txf="creditos">Pagos de Deuda</button>
          <button class="seg-btn ${txFilterSection === 'ahorros' ? 'active' : ''}" data-txf="ahorros">Ahorros</button>
          <button class="seg-btn ${txFilterSection === 'inversiones' ? 'active' : ''}" data-txf="inversiones">Inversiones</button>
        </div>

        ${
          filtered.length === 0
            ? `<div class="empty-hint">No hay movimientos registrados en ${MONTHS[selectedMonth]} con este filtro.</div>`
            : `<div class="tx-list">
                ${filtered
                  .map((tx) => {
                    const isInc = tx.section === 'ingresos';
                    const isTransfer = tx.section === 'transferencia';
                    return `
                      <div class="tx-item">
                        <div class="tx-left">
                          <span class="cat-icon" style="background:${SECTION_META[tx.section]?.pastel || 'var(--primary-soft)'}">
                            ${escapeHtml(tx.icon || SECTION_META[tx.section]?.icon || '🧾')}
                          </span>
                          <div>
                            <div class="tx-title">
                              ${escapeHtml(tx.categoryName)}
                              ${tx.description ? ` · <span style="font-weight:500; color:var(--text-muted)">${escapeHtml(tx.description)}</span>` : ''}
                            </div>
                            <div class="tx-sub">${tx.date} · ${escapeHtml(SECTION_META[tx.section]?.singular || tx.section)} · ${escapeHtml(describeFlow(tx))}</div>
                          </div>
                        </div>
                        <div class="tx-right">
                          <span class="tx-amount ${isInc ? 'text-positive' : isTransfer ? '' : 'text-danger'}">
                            ${isInc ? '+' : isTransfer ? '⇄ ' : '-'}${formatMoney(tx.amount, tx.currency || primaryCurrency, hideBalance)}
                          </span>
                          <button class="mini-btn" data-edit-tx="${tx.id}" title="Editar monto, fecha o nota">Editar</button>
                          <button class="mini-btn" data-del-tx="${tx.id}" title="Eliminar y revertir saldo">Eliminar</button>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </section>
    `;

    document.getElementById('btnNewTxFromFeed')?.addEventListener('click', () => openTransactionModal());
    document.getElementById('btnTxPayDebt')?.addEventListener('click', () => openDebtPaymentModal());
    document.getElementById('txSearchBox')?.addEventListener('input', (e) => {
      txSearchQuery = e.target.value;
      renderTransactionsView();
    });
    viewContainer.querySelectorAll('[data-txscope]').forEach((b) =>
      b.addEventListener('click', () => {
        txScope = b.dataset.txscope;
        renderTransactionsView();
      })
    );
    viewContainer.querySelectorAll('[data-txf]').forEach((b) =>
      b.addEventListener('click', () => {
        txFilterSection = b.dataset.txf;
        renderTransactionsView();
      })
    );
    viewContainer.querySelectorAll('[data-edit-tx]').forEach((b) =>
      b.addEventListener('click', () => openEditTransactionModal(b.dataset.editTx))
    );
    viewContainer.querySelectorAll('[data-del-tx]').forEach((b) =>
      b.addEventListener('click', () => openConfirmDeleteEntityModal('tx', b.dataset.delTx))
    );
  }

  function openEditTransactionModal(txId) {
    const tx = store.state.transactions.find((t) => t.id === txId);
    if (!tx) return;
    const isDebtPay = tx.section === 'creditos';
    const isTransfer = tx.section === 'transferencia';
    const canEditCategory = !isDebtPay && !isTransfer;
    const isExpense = tx.section === 'facturas' || tx.section === 'gastos';

    function buildEditCategoryOptions(dateStr, selectedId, selectedName) {
      let yr = tx.year;
      let mo = tx.month;
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) {
        const [yS, mS] = dateStr.split('-');
        yr = Number(yS) || yr;
        mo = Math.min(11, Math.max(0, (Number(mS) || 1) - 1));
      }
      store.ensureYear(yr);
      if (isExpense) {
        const fijos = store.state.budgetsByYear[yr]?.[mo]?.facturas || [];
        const varios = store.state.budgetsByYear[yr]?.[mo]?.gastos || [];
        const renderOpts = (arr, secKey) =>
          arr
            .map((c) => {
              const sel = c.id === selectedId || (selectedName && c.name === selectedName);
              return `<option value="${c.id}" data-sec="${secKey}" data-cat-name="${escapeHtml(c.name)}" data-cat-icon="${escapeHtml(c.icon)}" ${sel ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`;
            })
            .join('');
        return (
          (fijos.length ? `<optgroup label="🏠 Gastos Fijos">${renderOpts(fijos, 'facturas')}</optgroup>` : '') +
          (varios.length ? `<optgroup label="🛒 Gastos Varios">${renderOpts(varios, 'gastos')}</optgroup>` : '')
        );
      }
      const list = store.state.budgetsByYear[yr]?.[mo]?.[tx.section] || [];
      return list
        .map((c) => {
          const sel = c.id === selectedId || (selectedName && c.name === selectedName);
          return `<option value="${c.id}" data-sec="${tx.section}" data-cat-name="${escapeHtml(c.name)}" data-cat-icon="${escapeHtml(c.icon)}" ${sel ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`;
        })
        .join('');
    }

    openModal(`
      <div class="card-header">
        <div>
          <div class="card-title">Editar Movimiento</div>
          <div class="kpi-sub">${escapeHtml(tx.categoryName)} · Los saldos de banco, tarjetas y presupuesto se recalcularán automáticamente</div>
        </div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <form id="editTxForm" class="form-grid">
        ${
          canEditCategory
            ? `<div class="field">
                <label>Categoría</label>
                <select id="etxCategory">${buildEditCategoryOptions(tx.date, tx.categoryId, tx.categoryName)}</select>
              </div>`
            : ''
        }
        <div class="form-row-2">
          <div class="field">
            <label>Monto</label>
            <input type="number" step="0.01" min="0.01" id="etxAmount" value="${tx.amount}" required autofocus />
          </div>
          <div class="field">
            <label>Moneda</label>
            <select id="etxCurrency">
              <option value="RD$" ${tx.currency !== 'US$' ? 'selected' : ''}>RD$</option>
              <option value="US$" ${tx.currency === 'US$' ? 'selected' : ''}>US$</option>
            </select>
          </div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>Fecha</label>
            <input type="date" id="etxDate" value="${tx.date}" required />
          </div>
          <div class="field">
            <label>Nota / Comentario</label>
            <input type="text" id="etxDesc" value="${escapeHtml(tx.description || '')}" />
          </div>
        </div>
        <div class="field">
          <label>${isDebtPay ? 'Cuenta de donde salió el pago' : 'Cuenta o Tarjeta utilizada'}</label>
          <select id="etxSource">
            <option value="">-- Sin cuenta ni tarjeta --</option>
            ${store.state.accounts
              .map((a) => `<option value="${a.id}" ${tx.paymentSourceId === a.id ? 'selected' : ''}>Banco: ${escapeHtml(a.name)} (${a.currency})</option>`)
              .join('')}
            ${
              !isDebtPay
                ? store.state.debts
                    .filter((d) => d.type === 'card' || !d.type)
                    .map((d) => `<option value="${d.id}" ${tx.paymentSourceId === d.id ? 'selected' : ''}>Tarjeta: ${escapeHtml(d.name)}</option>`)
                    .join('')
                : ''
            }
          </select>
        </div>
        ${
          isDebtPay
            ? `<div class="form-row-2">
                <div class="field">
                  <label>Tarjeta / Deuda abonada</label>
                  <select id="etxTargetDebt">
                    <option value="">-- Sin tarjeta vinculada --</option>
                    ${store.state.debts
                      .map((d) => `<option value="${d.id}" ${tx.targetId === d.id ? 'selected' : ''}>${escapeHtml(d.name)}</option>`)
                      .join('')}
                  </select>
                </div>
                <div class="field">
                  <label>Saldo de deuda que rebaja</label>
                  <select id="etxDebtCurrency">
                    <option value="RD$" ${(tx.debtCurrency || tx.currency) !== 'US$' ? 'selected' : ''}>Deuda en RD$</option>
                    <option value="US$" ${(tx.debtCurrency || tx.currency) === 'US$' ? 'selected' : ''}>Deuda en US$</option>
                  </select>
                </div>
              </div>`
            : ''
        }
        <button type="submit" class="sidebar-cta" style="width:100%;">Guardar Cambios</button>
      </form>
    `);

    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    const etxCatEl = document.getElementById('etxCategory');
    const etxDateEl = document.getElementById('etxDate');
    if (etxCatEl && etxDateEl) {
      etxDateEl.addEventListener('change', () => {
        const curOpt = etxCatEl.selectedOptions[0];
        const curId = etxCatEl.value;
        const curName = curOpt?.dataset?.catName || tx.categoryName;
        etxCatEl.innerHTML = buildEditCategoryOptions(etxDateEl.value, curId, curName);
      });
    }
    document.getElementById('editTxForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const updates = {
        amount: Number(document.getElementById('etxAmount').value),
        currency: document.getElementById('etxCurrency').value,
        date: document.getElementById('etxDate').value,
        description: document.getElementById('etxDesc').value,
        paymentSourceId: document.getElementById('etxSource').value
      };
      if (etxCatEl && etxCatEl.value) {
        const chosenOpt = etxCatEl.selectedOptions[0];
        updates.categoryId = etxCatEl.value;
        updates.categoryName = chosenOpt?.dataset?.catName || tx.categoryName;
        if (chosenOpt?.dataset?.catIcon) updates.categoryIcon = chosenOpt.dataset.catIcon;
        if (chosenOpt?.dataset?.sec) updates.section = chosenOpt.dataset.sec;
      }
      if (isDebtPay) {
        updates.targetId = document.getElementById('etxTargetDebt').value;
        updates.debtCurrency = document.getElementById('etxDebtCurrency').value;
      }
      const res = store.updateTransaction(tx.id, updates);
      closeModal();
      if (res && res.triggeredAlert) {
        openBudgetAlertNotificationModal(res.triggeredAlert);
      } else {
        showToast('Movimiento actualizado y saldos recalculados');
      }
    });
  }

  // ==================== 3. BANCOS Y TARJETAS UNIFICADAS (RD$ + US$) ====================

  function renderAccountsView() {
    const ov = store.getBalancesOverview();
    const { hideBalance } = store.state.settings;

    viewContainer.innerHTML = `
      <div class="kpi-grid-4">
        <div class="kpi-exec-card">
          <div class="lbl">Disponible Bancos RD$</div>
          <div class="val text-positive">${formatMoney(ov.totalRD, 'RD$', hideBalance)}</div>
          <div class="kpi-sub">Cuentas y efectivo en pesos</div>
        </div>
        <div class="kpi-exec-card">
          <div class="lbl">Disponible Bancos US$</div>
          <div class="val text-positive">${formatMoney(ov.totalUS, 'US$', hideBalance)}</div>
          <div class="kpi-sub">Tasa actual: RD$ ${ov.rate.toFixed(2)}</div>
        </div>
        <div class="kpi-exec-card">
          <div class="lbl">Deuda Total en RD$</div>
          <div class="val text-danger">${formatMoney(ov.debtRD, 'RD$', hideBalance)}</div>
          <div class="kpi-sub">Tarjetas, préstamos y deudas</div>
        </div>
        <div class="kpi-exec-card">
          <div class="lbl">Deuda Total en US$</div>
          <div class="val text-danger">${formatMoney(ov.debtUS, 'US$', hideBalance)}</div>
          <div class="kpi-sub">Patrimonio neto: ${formatMoney(ov.netWorthInPrimary, 'RD$', hideBalance)}</div>
        </div>
      </div>

      <div style="display:flex; flex-wrap:wrap; gap:10px;">
        <button class="btn btn-primary" id="btnAccViewBank">+ Nueva Cuenta de Banco</button>
        <button class="btn btn-primary" id="btnAccViewCard">+ Agregar Tarjeta / Préstamo / Deuda</button>
        <button class="btn" id="btnAccViewPayCard">Pagar Tarjeta / Préstamo</button>
        <button class="btn" id="btnAccViewTransfer">Transferir entre Cuentas</button>
      </div>

      <div class="two-col">
        <!-- Cuentas de Banco -->
        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Cuentas de Banco y Efectivo</div>
              <div class="kpi-sub">Control manual de disponibilidad por entidad bancaria</div>
            </div>
          </div>
          ${
            store.state.accounts.length === 0
              ? `<div class="empty-hint">Agrega tus cuentas de banco en RD$ o US$ con su saldo actual disponible.</div>`
              : `<div class="budget-item-list" style="max-height:none;">
                  ${store.state.accounts
                    .map(
                      (a) => `
                    <div class="budget-row">
                      <div class="budget-row-top">
                        <div class="cat-badge">
                          <span class="cat-icon">${a.type === 'cash' ? '💵' : a.type === 'savings' ? '🐷' : '🏦'}</span>
                          <div>
                            <div>${escapeHtml(a.name)}</div>
                            <div class="kpi-sub">Moneda: ${a.currency}</div>
                          </div>
                        </div>
                        <div class="budget-amounts">
                          <strong class="text-positive">${formatMoney(a.balance, a.currency, hideBalance)}</strong>
                        </div>
                      </div>
                      <div class="budget-row-foot">
                        <span>Saldo disponible</span>
                        <div style="display:flex; gap:6px;">
                          <button class="mini-btn" data-edit-acc="${a.id}">Editar</button>
                          <button class="mini-btn" data-del-acc="${a.id}">Eliminar</button>
                        </div>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>`
          }
        </section>

        <!-- Tarjetas Duales RD$ + US$, Préstamos y Otras Deudas -->
        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Tarjetas (Pesos + Dólares), Préstamos y Deudas</div>
              <div class="kpi-sub">Una sola tarjeta agrupa sus consumos y pagos tanto en RD$ como en US$</div>
            </div>
          </div>
          ${
            store.state.debts.length === 0
              ? `<div class="empty-hint">Agrega tus tarjetas de crédito, préstamos personales u otras deudas. Cada tarjeta mostrará RD$ y US$ unificados.</div>`
              : `<div class="budget-item-list" style="max-height:none;">
                  ${store.state.debts
                    .map((d) => {
                      const pctRD = d.limitRD > 0 ? Math.min(100, (d.balanceRD / d.limitRD) * 100) : 0;
                      const pctUS = d.limitUS > 0 ? Math.min(100, (d.balanceUS / d.limitUS) * 100) : 0;
                      const badgeTxt = d.type === 'loan' ? 'Préstamo' : d.type === 'other' ? 'Otra Deuda' : 'Tarjeta Doble Saldo';

                      return `
                        <div class="dual-currency-card">
                          <div class="budget-row-top">
                            <div>
                              <span class="kpi-sub">${badgeTxt}${d.cutoffDay ? ` · Corte día ${d.cutoffDay}` : ''}${d.dueDay ? ` · Pago día ${d.dueDay}` : ''}</span>
                              <div style="font-weight:800; font-size:1rem;">${escapeHtml(d.name)}</div>
                            </div>
                            <div style="display:flex; gap:6px;">
                              <button class="mini-btn" data-pay-card="${d.id}">Pagar</button>
                              <button class="mini-btn" data-edit-debt="${d.id}">Editar</button>
                              <button class="mini-btn" data-del-debt="${d.id}">✕</button>
                            </div>
                          </div>

                          <div class="dual-balances-grid">
                            <div class="currency-box">
                              <small>Saldo Deuda Pesos (RD$)</small>
                              <strong class="${d.balanceRD > 0 ? 'text-danger' : 'text-positive'}">${formatMoney(d.balanceRD, 'RD$', hideBalance)}</strong>
                              ${
                                d.limitRD > 0
                                  ? `<div class="kpi-sub">Límite: ${formatMoney(d.limitRD, 'RD$', hideBalance)}</div>
                                     <div class="progress-track" style="margin-top:4px;"><div class="progress-fill" style="width:${pctRD}%; background:${pctRD > 80 ? 'var(--danger)' : 'var(--primary)'}"></div></div>`
                                  : ''
                              }
                            </div>

                            <div class="currency-box">
                              <small>Saldo Deuda Dólares (US$)</small>
                              <strong class="${d.balanceUS > 0 ? 'text-danger' : 'text-positive'}">${formatMoney(d.balanceUS, 'US$', hideBalance)}</strong>
                              ${
                                d.limitUS > 0
                                  ? `<div class="kpi-sub">Límite: ${formatMoney(d.limitUS, 'US$', hideBalance)}</div>
                                     <div class="progress-track" style="margin-top:4px;"><div class="progress-fill" style="width:${pctUS}%; background:${pctUS > 80 ? 'var(--danger)' : 'var(--primary)'}"></div></div>`
                                  : ''
                              }
                            </div>
                          </div>
                        </div>`;
                    })
                    .join('')}
                </div>`
          }
        </section>
      </div>
    `;

    document.getElementById('btnAccViewBank')?.addEventListener('click', () => openAccountModal());
    document.getElementById('btnAccViewCard')?.addEventListener('click', () => openDebtModal());
    document.getElementById('btnAccViewPayCard')?.addEventListener('click', () => openDebtPaymentModal());
    document.getElementById('btnAccViewTransfer')?.addEventListener('click', () => openTransactionModal({ section: 'transferencia' }));

    viewContainer.querySelectorAll('[data-edit-acc]').forEach((b) =>
      b.addEventListener('click', () => openAccountModal(b.dataset.editAcc))
    );
    viewContainer.querySelectorAll('[data-del-acc]').forEach((b) =>
      b.addEventListener('click', () => openConfirmDeleteEntityModal('account', b.dataset.delAcc))
    );
    viewContainer.querySelectorAll('[data-edit-debt]').forEach((b) =>
      b.addEventListener('click', () => openDebtModal(b.dataset.editDebt))
    );
    viewContainer.querySelectorAll('[data-del-debt]').forEach((b) =>
      b.addEventListener('click', () => openConfirmDeleteEntityModal('debt', b.dataset.delDebt))
    );
    viewContainer.querySelectorAll('[data-pay-card]').forEach((b) =>
      b.addEventListener('click', () => openDebtPaymentModal(b.dataset.payCard))
    );
  }

  // ==================== 4. METAS, AHORROS E INVERSIONES ====================

  function renderGoalsAndInvestmentsView() {
    const { selectedYear, selectedMonth, primaryCurrency, hideBalance } = store.state.settings;
    const summary = store.getMonthSummary(selectedYear, selectedMonth);
    const goals = store.state.goals;
    const savingsAndInvTxs = summary.transactions.filter(
      (t) => t.section === 'ahorros' || t.section === 'inversiones'
    );

    const renderSecRows = (secKey, list) =>
      list
        .map(
          (i) => `
          <div class="budget-row">
            <div class="budget-row-top">
              <div class="cat-badge"><span class="cat-icon">${escapeHtml(i.icon)}</span><span>${escapeHtml(i.name)}</span></div>
              <strong>${formatMoney(i.real, primaryCurrency, hideBalance)} / ${formatMoney(i.budget, primaryCurrency, hideBalance)}</strong>
            </div>
            <div class="budget-row-foot">
              <span>${i.lastPaidDate ? `Último: ${i.lastPaidDate}` : 'Sin movimientos este mes'}</span>
              <div style="display:flex; gap:5px;">
                <button class="mini-btn" data-goal-quick-tx="${secKey}" data-cat-id="${i.id}">+ Mov</button>
                <button class="mini-btn" data-goal-edit-cat="${secKey}" data-cat-id="${i.id}">Editar</button>
                <button class="mini-btn text-danger" data-goal-del-cat="${secKey}" data-cat-id="${i.id}" title="Eliminar categoría">✕</button>
              </div>
            </div>
          </div>`
        )
        .join('');

    viewContainer.innerHTML = `
      <div class="two-col">
        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Ahorros del Mes (${summary.monthName})</div>
              <div class="kpi-sub">Ejecutado: <strong>${formatMoney(summary.sections.ahorros.real, primaryCurrency, hideBalance)}</strong> / Meta: ${formatMoney(summary.sections.ahorros.budget, primaryCurrency, hideBalance)}</div>
            </div>
            <button class="btn btn-primary" id="btnAddSavingTx">+ Registrar Ahorro</button>
          </div>
          <div class="budget-item-list">
            ${renderSecRows('ahorros', summary.sections.ahorros.items)}
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Inversiones del Mes (${summary.monthName})</div>
              <div class="kpi-sub">Ejecutado: <strong>${formatMoney(summary.sections.inversiones.real, primaryCurrency, hideBalance)}</strong> / Meta: ${formatMoney(summary.sections.inversiones.budget, primaryCurrency, hideBalance)}</div>
            </div>
            <button class="btn btn-primary" id="btnAddInvestTx">+ Registrar Inversión</button>
          </div>
          <div class="budget-item-list">
            ${renderSecRows('inversiones', summary.sections.inversiones.items)}
          </div>
        </section>
      </div>

      <section class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Movimientos de Ahorro e Inversión (${summary.monthName} ${selectedYear})</div>
            <div class="kpi-sub">Edita o elimina cualquier ahorro o inversión registrado este mes</div>
          </div>
        </div>
        ${
          savingsAndInvTxs.length === 0
            ? `<div class="empty-hint">No hay ahorros ni inversiones registrados en ${summary.monthName}.</div>`
            : `<div class="tx-list">
                ${savingsAndInvTxs
                  .map(
                    (tx) => `
                  <div class="tx-item">
                    <div class="tx-left">
                      <span class="cat-icon">${escapeHtml(tx.icon || '🏦')}</span>
                      <div>
                        <div class="tx-title">${escapeHtml(tx.categoryName)}${tx.description ? ` · <span style="font-weight:500; color:var(--text-muted)">${escapeHtml(tx.description)}</span>` : ''}</div>
                        <div class="tx-sub">${tx.date} · ${escapeHtml(SECTION_META[tx.section]?.label || tx.section)}</div>
                      </div>
                    </div>
                    <div class="tx-right">
                      <span class="tx-amount text-positive">${formatMoney(tx.amount, tx.currency || primaryCurrency, hideBalance)}</span>
                      <button class="mini-btn" data-edit-saving-tx="${tx.id}">Editar</button>
                      <button class="mini-btn text-danger" data-del-saving-tx="${tx.id}">Eliminar</button>
                    </div>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Metas Financieras Patrimoniales</div>
            <div class="kpi-sub">Seguimiento de objetivos específicos</div>
          </div>
          <button class="btn btn-primary" id="btnNewGoal">+ Nueva Meta</button>
        </div>

        ${
          goals.length === 0
            ? `<div class="empty-hint">Crea metas financieras (ej. Fondo de Emergencia, Inicial, Viaje) pulsando <strong>+ Nueva Meta</strong>.</div>`
            : `<div class="sections-grid">
                ${goals
                  .map((g) => {
                    const pct = Math.min(100, (g.currentAmount / g.targetAmount) * 100);
                    return `
                      <div class="goal-featured">
                        <div class="budget-row-top" style="margin-bottom:8px;">
                          <div class="cat-badge">
                            <span class="cat-icon">${escapeHtml(g.icon)}</span>
                            <div>
                              <div style="font-weight:800">${escapeHtml(g.name)}</div>
                              ${g.targetDate ? `<div class="kpi-sub">Fecha objetivo: ${g.targetDate}</div>` : ''}
                            </div>
                          </div>
                          <strong>${pct.toFixed(0)}%</strong>
                        </div>
                        <div style="font-weight:700; font-size:0.9rem; margin-bottom:8px;">
                          ${formatMoney(g.currentAmount, primaryCurrency, hideBalance)} de ${formatMoney(g.targetAmount, primaryCurrency, hideBalance)}
                        </div>
                        <div class="progress-track" style="margin-bottom:10px;">
                          <div class="progress-fill" style="width:${pct}%; background:var(--income)"></div>
                        </div>
                        <div style="display:flex; justify-content:flex-end; gap:8px;">
                          <button class="mini-btn" data-contribute-goal="${g.id}">+ Abonar</button>
                          <button class="mini-btn" data-del-goal="${g.id}">Eliminar</button>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </section>
    `;

    document.getElementById('btnAddSavingTx')?.addEventListener('click', () => openTransactionModal({ section: 'ahorros' }));
    document.getElementById('btnAddInvestTx')?.addEventListener('click', () => openTransactionModal({ section: 'inversiones' }));
    document.getElementById('btnNewGoal')?.addEventListener('click', () => openGoalModal());

    viewContainer.querySelectorAll('[data-goal-quick-tx]').forEach((b) =>
      b.addEventListener('click', () => openTransactionModal({ section: b.dataset.goalQuickTx, categoryId: b.dataset.catId }))
    );
    viewContainer.querySelectorAll('[data-goal-edit-cat]').forEach((b) =>
      b.addEventListener('click', () => openBudgetCategoryModal(b.dataset.goalEditCat, b.dataset.catId))
    );
    viewContainer.querySelectorAll('[data-goal-del-cat]').forEach((b) =>
      b.addEventListener('click', () => openDeleteCategoryModal(selectedYear, selectedMonth, b.dataset.goalDelCat, b.dataset.catId))
    );
    viewContainer.querySelectorAll('[data-edit-saving-tx]').forEach((b) =>
      b.addEventListener('click', () => openEditTransactionModal(b.dataset.editSavingTx))
    );
    viewContainer.querySelectorAll('[data-del-saving-tx]').forEach((b) =>
      b.addEventListener('click', () => openConfirmDeleteEntityModal('tx', b.dataset.delSavingTx))
    );

    viewContainer.querySelectorAll('[data-contribute-goal]').forEach((b) =>
      b.addEventListener('click', () => {
        const amt = prompt('Monto a aportar a esta meta:');
        if (amt && Number(amt) > 0) {
          store.contributeToGoal(b.dataset.contributeGoal, Number(amt));
          showToast('Aporte registrado');
        }
      })
    );
    viewContainer.querySelectorAll('[data-del-goal]').forEach((b) =>
      b.addEventListener('click', () => {
        if (confirm('¿Eliminar esta meta?')) store.deleteGoal(b.dataset.delGoal);
      })
    );
  }

  // ==================== 5. ANALÍTICA, DECISIONES Y COMPARATIVO ENTRE MESES ====================

  function renderReportsView() {
    const { selectedYear, selectedMonth, primaryCurrency, hideBalance } = store.state.settings;
    const monthSum = store.getMonthSummary(selectedYear, selectedMonth);
    const annual = store.getAnnualSummary(selectedYear);
    const incomeTrends = store.getAnnualIncomeCategoryTrends(selectedYear);

    // Determinar mes contra el cual comparar (por defecto el mes inmediato anterior dentro de los años disponibles)
    if (!compareTarget) {
      if (Number(selectedMonth) > 0) {
        compareTarget = { year: Number(selectedYear), month: Number(selectedMonth) - 1 };
      } else {
        const prevY = store.state.years.includes(Number(selectedYear) - 1)
          ? Number(selectedYear) - 1
          : Number(selectedYear);
        compareTarget = { year: prevY, month: prevY === Number(selectedYear) ? 11 : 11 };
      }
    }

    const comp = store.getMonthComparison(
      selectedYear,
      selectedMonth,
      compareTarget.year,
      compareTarget.month
    );

    // KPIs para toma de decisiones
    const savingsRate =
      monthSum.totalIncomeReal > 0
        ? ((monthSum.totalSavingsReal / monthSum.totalIncomeReal) * 100).toFixed(1)
        : '0.0';
    const fixedCostRatio =
      monthSum.totalIncomeReal > 0
        ? ((monthSum.sections.facturas.real / monthSum.totalIncomeReal) * 100).toFixed(1)
        : '0.0';
    const budgetExecPct =
      monthSum.totalExpensesBudget > 0
        ? ((monthSum.totalExpensesReal / monthSum.totalExpensesBudget) * 100).toFixed(1)
        : '0.0';

    // Gastos reales por categoría (solo Facturas + Gastos Variables, SIN mezclar pagos de tarjeta)
    const catBreakdown = [];
    const palette = ['#1d4ed8', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#4f46e5'];
    let ci = 0;
    for (const sec of ['facturas', 'gastos']) {
      for (const item of monthSum.sections[sec].items) {
        if (item.real > 0) {
          catBreakdown.push({
            label: item.name,
            value: item.real,
            budget: item.budget,
            color: palette[ci++ % palette.length]
          });
        }
      }
    }
    catBreakdown.sort((a, b) => b.value - a.value);

    // Opciones del selector de mes comparativo
    const compareOptionsHtml = store.state.years
      .flatMap((yr) =>
        MONTHS.map((mName, mIdx) => {
          const isSel = Number(compareTarget.year) === Number(yr) && Number(compareTarget.month) === mIdx;
          return `<option value="${yr}-${mIdx}" ${isSel ? 'selected' : ''}>${mName} ${yr}</option>`;
        })
      )
      .join('');

    viewContainer.innerHTML = `
      <!-- KPIs Ejecutivos para Toma de Decisiones -->
      <div class="kpi-grid-4">
        <div class="kpi-exec-card">
          <div class="lbl">Tasa de Ahorro + Inversión</div>
          <div class="val ${Number(savingsRate) >= 20 ? 'text-positive' : 'text-warning'}">${savingsRate}%</div>
          <div class="kpi-sub">Meta recomendada: ≥ ${store.state.settings.distributionRule.ahorro}% del ingreso</div>
        </div>
        <div class="kpi-exec-card">
          <div class="lbl">Peso de Gastos Fijos</div>
          <div class="val ${Number(fixedCostRatio) > 65 ? 'text-danger' : ''}">${fixedCostRatio}%</div>
          <div class="kpi-sub">Sobre ingresos de ${monthSum.monthName}</div>
        </div>
        <div class="kpi-exec-card">
          <div class="lbl">Ejecución de Presupuesto</div>
          <div class="val ${Number(budgetExecPct) > 100 ? 'text-danger' : 'text-positive'}">${budgetExecPct}%</div>
          <div class="kpi-sub">${formatMoney(monthSum.totalExpensesReal, primaryCurrency, hideBalance)} de ${formatMoney(monthSum.totalExpensesBudget, primaryCurrency, hideBalance)}</div>
        </div>
        <div class="kpi-exec-card">
          <div class="lbl">Variación Gastos vs ${MONTHS_SHORT[compareTarget.month]}</div>
          <div class="val ${comp.gastosTotales.diff > 0 ? 'text-danger' : 'text-positive'}">
            ${comp.gastosTotales.diff > 0 ? '+' : ''}${comp.gastosTotales.pct}%
          </div>
          <div class="kpi-sub">${comp.gastosTotales.diff > 0 ? 'Gastaste más que en ' : 'Ahorraste frente a '}${MONTHS[compareTarget.month]}</div>
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div class="segmented-tabs">
          <button class="seg-btn ${reportTab === 'comparativo' ? 'active' : ''}" data-rtab="comparativo">Análisis del Mes y Comparativo</button>
          <button class="seg-btn ${reportTab === 'trimestral' ? 'active' : ''}" data-rtab="trimestral">Resumen Trimestral</button>
          <button class="seg-btn ${reportTab === 'anual' ? 'active' : ''}" data-rtab="anual">Matriz Anual (${selectedYear})</button>
        </div>
        <button class="btn" id="btnAdjustRule">Regla ${store.state.settings.distributionRule.basicos}/${store.state.settings.distributionRule.personales}/${store.state.settings.distributionRule.ahorro}</button>
      </div>

      ${
        reportTab === 'comparativo'
          ? `
        <!-- Regla de Distribución sobre Ingresos del Mes -->
        <section class="card">
          ${(() => {
            const ruleBaseIncome =
              monthSum.ruleBaseIncome !== undefined
                ? monthSum.ruleBaseIncome
                : monthSum.totalIncomeReal > 0
                ? monthSum.totalIncomeReal
                : monthSum.totalIncomeBudget || 0;
            const ruleBaseSource =
              monthSum.ruleBaseIncomeSource ||
              (monthSum.totalIncomeReal > 0 ? 'Ingresos reales' : 'Presupuesto de ingresos');
            return `
          <div class="card-header">
            <div>
              <div class="card-title">📏 Cumplimiento Regla ${store.state.settings.distributionRule.basicos}/${store.state.settings.distributionRule.personales}/${store.state.settings.distributionRule.ahorro} (Sobre Ingresos)</div>
              <div class="kpi-sub">
                Base de cálculo (${escapeHtml(ruleBaseSource)}): <strong>${formatMoney(ruleBaseIncome, primaryCurrency, hideBalance)}</strong>
                · Asociado directamente a tus categorías de Gastos Fijos, Gastos Varios/Deudas y Ahorro/Inversión
              </div>
            </div>
            <button class="btn" id="btnRuleInlineEdit">Editar Regla (${store.state.settings.distributionRule.basicos}/${store.state.settings.distributionRule.personales}/${store.state.settings.distributionRule.ahorro})</button>
          </div>
          ${
            ruleBaseIncome <= 0
              ? `<div class="empty-hint">Registra tus ingresos de ${monthSum.monthName} (o asigna presupuesto a tus categorías de ingresos) para calcular cuánto puedes destinar según tu regla.</div>`
              : `<div class="budget-item-list">
                  ${(monthSum.ruleBuckets || [])
                    .map((b) => {
                      const isExp = b.isExpenseBucket !== undefined ? b.isExpenseBucket : b.key !== 'ahorro';
                      const diffVal =
                        b.diff !== undefined
                          ? b.diff
                          : isExp
                          ? (b.ideal || 0) - (b.real || 0)
                          : (b.real || 0) - (b.ideal || 0);
                      const isCompliant =
                        b.isCompliant !== undefined && b.isCompliant !== null
                          ? b.isCompliant
                          : isExp
                          ? (b.real || 0) <= (b.ideal || 0)
                          : (b.real || 0) >= (b.ideal || 0);
                      const catsList = Array.isArray(b.categories) ? b.categories : [];
                      const linkedCount = b.totalLinkedCats || 0;
                      const pctOfIdeal = b.ideal > 0 ? (b.real / b.ideal) * 100 : b.real > 0 ? 100 : 0;
                      const barColor = isExp
                        ? isCompliant
                          ? '#10b981'
                          : '#ef4444'
                        : isCompliant
                        ? '#10b981'
                        : '#d97706';
                      const badgeHtml = isCompliant
                        ? '<span style="display:inline-block; padding:2px 8px; border-radius:999px; font-size:0.72rem; font-weight:700; background:#dcfce7; color:#15803d;">✓ Cumpliendo</span>'
                        : isExp
                        ? '<span style="display:inline-block; padding:2px 8px; border-radius:999px; font-size:0.72rem; font-weight:700; background:#fee2e2; color:#b91c1c;">⚠ Excedido</span>'
                        : '<span style="display:inline-block; padding:2px 8px; border-radius:999px; font-size:0.72rem; font-weight:700; background:#fef3c7; color:#b45309;">⚠ Por debajo de meta</span>';
                      const diffLabel = isExp
                        ? diffVal >= 0
                          ? `Disponible dentro de regla: ${formatMoney(diffVal, primaryCurrency, hideBalance)}`
                          : `Excedido por: ${formatMoney(Math.abs(diffVal), primaryCurrency, hideBalance)}`
                        : diffVal >= 0
                        ? `Meta superada por: ${formatMoney(diffVal, primaryCurrency, hideBalance)}`
                        : `Faltan para cumplir meta: ${formatMoney(Math.abs(diffVal), primaryCurrency, hideBalance)}`;
                      const catsPreview =
                        catsList.length > 0
                          ? catsList
                              .slice(0, 5)
                              .map((c) => `${escapeHtml(c.icon)} ${escapeHtml(c.name)} (${formatMoney(c.real, primaryCurrency, hideBalance)})`)
                              .join(' · ') + (catsList.length > 5 ? ` · +${catsList.length - 5} más` : '')
                          : `Sin movimientos aún (${linkedCount} categorías vinculadas)`;

                      return `
                      <div class="budget-row">
                        <div class="budget-row-top">
                          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                            <strong>${escapeHtml(b.label)} (${b.targetPct}% del ingreso)</strong>
                            ${badgeHtml}
                          </div>
                          <strong>${formatMoney(b.real, primaryCurrency, hideBalance)} <span class="kpi-sub">(${Number(b.realPct || 0).toFixed(1)}% real)</span></strong>
                        </div>
                        <div class="kpi-sub" style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px; margin:4px 0;">
                          <span>Límite / Meta ideal (${b.targetPct}%): <strong>${formatMoney(b.ideal, primaryCurrency, hideBalance)}</strong></span>
                          <span style="font-weight:700; color:${isCompliant ? '#15803d' : isExp ? '#b91c1c' : '#b45309'};">${diffLabel}</span>
                        </div>
                        <div class="progress-track">
                          <div class="progress-fill" style="width:${Math.min(100, pctOfIdeal)}%; background:${barColor}"></div>
                        </div>
                        <div class="kpi-sub" style="margin-top:6px; font-size:0.75rem;">
                          <strong>Categorías asociadas:</strong> ${catsPreview}
                        </div>
                      </div>`;
                    })
                    .join('')}
                </div>`
          }`;
          })()}
        </section>

        <!-- Fila Destacada: Gráfica Comparativa Gasto Real vs. Presupuesto -->
        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">📊 Comparativo Gasto Real vs. Presupuesto (${expVsBudFilter === 'annual12' ? `12 Meses ${selectedYear}` : `${monthSum.monthName} ${selectedYear}`})</div>
              <div class="kpi-sub">Comparación directa por categoría y evolución anual de gastos frente al presupuesto asignado</div>
            </div>
            <div class="segmented-tabs">
              <button type="button" class="seg-btn ${expVsBudFilter === 'all' ? 'active' : ''}" data-evb-rep="all">Todos los Gastos</button>
              <button type="button" class="seg-btn ${expVsBudFilter === 'facturas' ? 'active' : ''}" data-evb-rep="facturas">Gastos Fijos</button>
              <button type="button" class="seg-btn ${expVsBudFilter === 'gastos' ? 'active' : ''}" data-evb-rep="gastos">Gastos Varios</button>
              <button type="button" class="seg-btn ${expVsBudFilter === 'ahorros_inv' ? 'active' : ''}" data-evb-rep="ahorros_inv">Ahorro e Inv.</button>
              <button type="button" class="seg-btn ${expVsBudFilter === 'annual12' ? 'active' : ''}" data-evb-rep="annual12">12 Meses (${selectedYear})</button>
            </div>
          </div>
          ${renderExpenseVsBudgetChart(monthSum, annual, {
            filter: expVsBudFilter,
            maxItems: 100,
            currency: primaryCurrency,
            masked: hideBalance
          })}
        </section>

        <!-- Fila 1: Comparativo directo contra otro mes + Presupuesto vs Real por bloque -->
        <div class="two-col">
          <section class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Comparativo entre Meses</div>
                <div class="kpi-sub">${escapeHtml(comp.currentLabel)} frente a otro período</div>
              </div>
              <select id="selectCompareMonth" class="select-pill" aria-label="Comparar contra mes">
                ${compareOptionsHtml}
              </select>
            </div>
            ${renderMonthComparisonChart(comp, primaryCurrency, hideBalance)}
          </section>

          <section class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Presupuesto vs. Ejecución Real (${monthSum.monthName})</div>
                <div class="kpi-sub">Desempeño por cada bloque financiero</div>
              </div>
            </div>
            ${renderBudgetVsActualChart(monthSum, primaryCurrency, hideBalance)}
          </section>
        </div>

        <!-- Fila 2: Dona Gastos por Categoría -->
        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Concentración de Gastos por Categoría (${monthSum.monthName})</div>
              <div class="kpi-sub">Excluye abonos de tarjetas para no duplicar compras</div>
            </div>
          </div>
          ${renderDonutChart(
            catBreakdown,
            'Fijos + Varios',
            formatMoney(monthSum.totalExpensesReal, primaryCurrency, hideBalance),
            primaryCurrency,
            hideBalance
          )}
        </section>

        <!-- Fila 3: Gráfica Multilínea de Tendencia de Ingresos por Categoría Individual + Total -->
        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">
                ${
                  incomeTrendMode === 'net'
                    ? `Tendencia de Ingreso Neto Operativo (${selectedYear})`
                    : `Tendencia de Ingresos por Categoría y Total (${selectedYear})`
                }
              </div>
              <div class="kpi-sub">
                ${
                  incomeTrendMode === 'net'
                    ? 'Evolución mensual (Ingresos menos Gastos Fijos y Gastos Varios)'
                    : 'Una línea por cada categoría de ingreso (1ra Quincena EDESUR, 2da Quincena, Sueldo UNPHU, Otros, Extras...) más la línea del Total'
                }
              </div>
            </div>
            <div class="segmented-tabs">
              <button type="button" class="seg-btn ${incomeTrendMode === 'real' ? 'active' : ''}" data-inc-mode="real">Ingresos Reales</button>
              <button type="button" class="seg-btn ${incomeTrendMode === 'budget' ? 'active' : ''}" data-inc-mode="budget">Presupuesto</button>
              <button type="button" class="seg-btn ${incomeTrendMode === 'net' ? 'active' : ''}" data-inc-mode="net">Ingreso Neto</button>
            </div>
          </div>
          ${
            incomeTrendMode === 'net'
              ? renderCashflowTrendChart(annual, primaryCurrency)
              : renderIncomeCategoryTrendsChart(incomeTrends, {
                  mode: incomeTrendMode,
                  hiddenKeys: hiddenIncomeSeries,
                  currency: primaryCurrency,
                  masked: hideBalance
                })
          }
        </section>

        <!-- Fila 4: Comparativo 12 Meses del Año -->
        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Comparativo Mensual de Ingresos, Gastos y Ahorro (${selectedYear})</div>
              <div class="kpi-sub">Haz clic en cualquier mes para inspeccionar su detalle</div>
            </div>
          </div>
          ${renderAnnualBarChart(annual, primaryCurrency)}
        </section>`
          : reportTab === 'trimestral'
          ? `
        <div class="sections-grid">
          ${annual.quarters
            .map(
              (q) => `
            <section class="card">
              <div class="card-title">${q.label} (${selectedYear})</div>
              <div style="margin-top:12px; display:flex; flex-direction:column; gap:7px;">
                <div>Ingresos Reales: <strong class="text-positive">${formatMoney(q.incomeReal, primaryCurrency, hideBalance)}</strong></div>
                <div>Facturas + Gastos: <strong class="text-danger">${formatMoney(q.expensesReal, primaryCurrency, hideBalance)}</strong></div>
                <div>Ahorro + Inversión: <strong style="color:var(--primary)">${formatMoney(q.savingsReal, primaryCurrency, hideBalance)}</strong></div>
                <div>Flujo de Efectivo Trimestral: <strong class="${q.cashflowReal < 0 ? 'text-danger' : 'text-positive'}">${formatMoney(q.cashflowReal, primaryCurrency, hideBalance)}</strong></div>
              </div>
            </section>`
            )
            .join('')}
        </div>`
          : `
        <section class="card">
          <div class="card-header"><div class="card-title">Matriz Anual de Flujo de Efectivo (${selectedYear})</div></div>
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Categoría</th>
                  <th>Presupuesto Anual</th>
                  <th>Real Anual</th>
                  ${MONTHS_SHORT.map((m) => `<th>${m}</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${SECTION_ORDER.map(
                  (sec) => `
                  <tr>
                    <td>${SECTION_META[sec].icon} ${SECTION_META[sec].label}</td>
                    <td>${formatMoney(annual.sectionTotals[sec].budget, primaryCurrency, hideBalance)}</td>
                    <td>${formatMoney(annual.sectionTotals[sec].real, primaryCurrency, hideBalance)}</td>
                    ${annual.sectionTotals[sec].monthlyReal.map((v) => `<td>${v === 0 ? '-' : formatMoney(v, '', hideBalance)}</td>`).join('')}
                  </tr>`
                ).join('')}
                <tr class="total-row">
                  <td>SALDO FLUJO DE EFECTIVO</td>
                  <td>${formatMoney(annual.cashflowBudget, primaryCurrency, hideBalance)}</td>
                  <td>${formatMoney(annual.cashflowReal, primaryCurrency, hideBalance)}</td>
                  ${annual.months.map((m) => `<td>${m.cashflowReal === 0 ? '-' : formatMoney(m.cashflowReal, '', hideBalance)}</td>`).join('')}
                </tr>
              </tbody>
            </table>
          </div>
        </section>`
      }
    `;

    document.getElementById('selectCompareMonth')?.addEventListener('change', (e) => {
      const [y, m] = e.target.value.split('-').map(Number);
      compareTarget = { year: y, month: m };
      renderReportsView();
    });

    viewContainer.querySelectorAll('[data-evb-rep]').forEach((b) =>
      b.addEventListener('click', () => {
        expVsBudFilter = b.dataset.evbRep;
        renderReportsView();
      })
    );
    viewContainer.querySelectorAll('[data-rtab]').forEach((b) =>
      b.addEventListener('click', () => {
        reportTab = b.dataset.rtab;
        renderReportsView();
      })
    );
    viewContainer.querySelectorAll('[data-inc-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        incomeTrendMode = b.dataset.incMode;
        renderReportsView();
      })
    );
    viewContainer.querySelectorAll('[data-toggle-inc-line]').forEach((pill) =>
      pill.addEventListener('click', () => {
        const key = pill.dataset.toggleIncLine;
        if (hiddenIncomeSeries.has(key)) hiddenIncomeSeries.delete(key);
        else hiddenIncomeSeries.add(key);
        renderReportsView();
      })
    );
    document.getElementById('btnAdjustRule')?.addEventListener('click', openRuleModal);
    document.getElementById('btnRuleInlineEdit')?.addEventListener('click', openRuleModal);
    viewContainer.querySelectorAll('[data-JumpMonth]').forEach((col) => {
      col.addEventListener('click', () => {
        store.setPeriod(selectedYear, Number(col.getAttribute('data-JumpMonth')));
        switchView('home');
      });
    });
  }

  // ==================== 6. AJUSTES Y GOOGLE SHEETS AUTOMÁTICO ESTILO EXCEL ====================

  let cachedScriptCode = '';

  async function renderProfileAndSheetsView() {
    const cfg = syncManager.config;
    const lastSync = store.state.syncMeta?.lastSyncedAt
      ? new Date(store.state.syncMeta.lastSyncedAt).toLocaleString('es-DO')
      : 'Pendiente de vincular';

    let scriptCode = cachedScriptCode || 'Abre el archivo google-apps-script/Code.gs en tu carpeta App Gasto Personales.';
    if (!cachedScriptCode) {
      try {
        const res = await fetch('./google-apps-script/Code.gs');
        if (res.ok) {
          cachedScriptCode = await res.text();
          scriptCode = cachedScriptCode;
        }
      } catch {}
    }
    if (currentView !== 'profile') return;

    viewContainer.innerHTML = `
      <div class="two-col">
        <section class="card">
          <div class="card-header">
            <div class="card-title">Preferencias Generales</div>
          </div>

          <div class="settings-list">
            <div class="settings-row" id="rowEditProfile">
              <span>Nombre para saludo</span><span>${escapeHtml(store.state.profile.name || 'Configurar')} ›</span>
            </div>
            <div class="settings-row" id="rowManageYears">
              <span>Años habilitados (${store.state.years.join(', ')})</span><span>+ Crear año ›</span>
            </div>
            <div class="settings-row" id="rowAlertThreshold">
              <span>Alarmas al exceder presupuesto (&gt; 100%)</span>
              <span>${store.state.settings.notifications !== false ? 'Activadas ›' : 'Desactivadas ›'}</span>
            </div>
            <div class="settings-row" id="rowCurrencyRate">
              <span>Tasa de cambio US$ a RD$</span><span>1 US$ = RD$ ${store.state.settings.exchangeRate} ›</span>
            </div>
            <div class="settings-row" id="rowCopyBudget">
              <span>Copiar presupuesto entre meses</span><span>Abrir ›</span>
            </div>
            <div class="settings-row" id="rowExportJson">
              <span>Descargar respaldo local (.json)</span><span>Descargar ›</span>
            </div>
            <div class="settings-row text-danger" id="rowResetBlank">
              <span>Reiniciar montos y movimientos a cero</span><span>Reiniciar ›</span>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Vincular con Google Sheets (Formato Excel Automático)</div>
              <div class="kpi-sub">Última sincronización: ${escapeHtml(lastSync)}</div>
            </div>
            ${
              cfg.sheetUrl
                ? `<a class="btn btn-primary" href="${escapeHtml(cfg.sheetUrl)}" target="_blank" rel="noopener" style="text-decoration:none;">Abrir Google Sheet ↗</a>`
                : ''
            }
          </div>

          <div class="form-grid">
            <div class="kpi-sub" style="background:var(--primary-soft); color:var(--text); padding:10px 12px; border-radius:10px;">
              Al vincular tu URL, la aplicación construye y actualiza automáticamente las pestañas <strong>PRESUPUESTO_ANUAL</strong> y <strong>VISTA_MENSUAL_EXCEL</strong> con la misma estructura visual, colores y cuadros de tu plantilla Excel.
            </div>
            <div class="field">
              <label>URL de implementación Web App (Google Apps Script)</label>
              <input type="url" id="inputWebAppUrl" placeholder="https://script.google.com/macros/s/.../exec" value="${escapeHtml(cfg.webAppUrl)}" />
            </div>
            <div class="field">
              <label>PIN Secreto (Opcional)</label>
              <input type="password" id="inputSyncPin" placeholder="Vacío por defecto" value="${escapeHtml(cfg.pin)}" />
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:8px;">
              <button class="btn btn-primary" id="btnConnectSheets">Vincular y Crear Hojas Estilo Excel</button>
              <button class="btn" id="btnPushNow">Subir cambios</button>
              <button class="btn" id="btnPullNow">Traer de Sheets</button>
            </div>
          </div>
        </section>
      </div>

      <section class="card">
        <div class="card-header">
          <div>
            <div class="card-title">¿Qué necesitas para vincular Google Sheets? (Solo 3 pasos en 2 minutos)</div>
            <div class="kpi-sub">
              1) Crea una hoja vacía en <a href="https://sheets.new" target="_blank" rel="noopener" style="color:var(--primary)">sheets.new</a> y entra a <strong>Extensiones → Apps Script</strong>.<br/>
              2) Pulsa <strong>Copiar código</strong> aquí a la derecha, pégalo reemplazando todo y guarda (Ctrl+S).<br/>
              3) Haz clic en <strong>Implementar → Nueva implementación → Aplicación web</strong> (Ejecutar como: <em>Yo</em> · Acceso: <em>Cualquier persona</em>). Si Google muestra <em>"Google no ha verificado esta aplicación"</em> (porque el script es tuyo privado), haz clic en <strong>Configuración avanzada → Ir a Proyecto sin título (inseguro) → Permitir</strong>, copia la URL generada (terminada en <code>/exec</code>) y pégala arriba.
            </div>
          </div>
          <button class="btn btn-primary" id="btnCopyGsCode">Copiar código Code.gs</button>
        </div>
        <pre class="code-box">${escapeHtml(scriptCode)}</pre>
      </section>
    `;

    document.getElementById('rowEditProfile')?.addEventListener('click', () => {
      const name = prompt('Tu nombre:', store.state.profile.name || '');
      if (name !== null) store.updateProfile({ name: name.trim() });
    });
    document.getElementById('rowManageYears')?.addEventListener('click', openManageYearsModal);
    document.getElementById('rowAlertThreshold')?.addEventListener('click', () => {
      const next = store.state.settings.notifications === false;
      store.updateSettings({ notifications: next });
      showToast(next ? 'Alarmas por exceso de presupuesto activadas' : 'Alarmas desactivadas');
    });
    document.getElementById('rowCurrencyRate')?.addEventListener('click', () => {
      const r = prompt('Tasa RD$ por 1 US$:', String(store.state.settings.exchangeRate));
      if (r && Number(r) > 0) store.updateSettings({ exchangeRate: Number(r) });
    });
    document.getElementById('rowCopyBudget')?.addEventListener('click', openCopyBudgetModal);
    document.getElementById('rowExportJson')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(store.state, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `mi-finanzas-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    });
    document.getElementById('rowResetBlank')?.addEventListener('click', () => {
      if (confirm('¿Reiniciar saldos, movimientos y presupuestos a cero (manteniendo todas las categorías de tu Excel 2026)?')) {
        store.resetAllBlank();
        showToast('Datos reiniciados en limpio');
      }
    });

    document.getElementById('btnCopyGsCode')?.addEventListener('click', async () => {
      await navigator.clipboard.writeText(scriptCode);
      showToast('Código Apps Script copiado');
    });

    document.getElementById('btnConnectSheets')?.addEventListener('click', async () => {
      const webAppUrl = document.getElementById('inputWebAppUrl').value.trim();
      const pin = document.getElementById('inputSyncPin').value.trim();
      try {
        showToast('Conectando y creando hojas estilo Excel...');
        const ping = await syncManager.testConnection(webAppUrl, pin);
        syncManager.saveConfig({ webAppUrl, pin, sheetName: ping.sheetName, sheetUrl: ping.sheetUrl });
        await syncManager.pushToCloud();
        showToast(`¡Vinculado y estructurado en "${ping.sheetName}"!`);
        renderProfileAndSheetsView();
      } catch (err) {
        alert('Error al conectar: ' + err.message);
      }
    });

    document.getElementById('btnPushNow')?.addEventListener('click', async () => {
      const r = await syncManager.forceBidirectionalSync();
      showToast(r.ok ? 'Sincronización bidireccional completada con Google Sheets' : 'Error: ' + (r.error || r.reason));
      renderProfileAndSheetsView();
    });

    document.getElementById('btnPullNow')?.addEventListener('click', async () => {
      const r = await syncManager.pullFromCloud(false);
      showToast(
        r.ok
          ? `Datos traídos de Google Sheets (${store.state.transactions.length} movimientos)`
          : 'Error: ' + (r.error || r.reason)
      );
      renderProfileAndSheetsView();
    });
  }

  // ==================== MODAL PAGO DIRECTO DE TARJETA, PRÉSTAMO U OTRA DEUDA (SIN CATEGORÍA ASOCIADA) ====================

  function openDebtPaymentModal(preselectedDebtId = '', fallbackConcept = '') {
    const { selectedYear, selectedMonth } = store.state.settings;
    const today = new Date();
    const defaultDate =
      today.getFullYear() === Number(selectedYear) && today.getMonth() === Number(selectedMonth)
        ? today.toISOString().slice(0, 10)
        : `${selectedYear}-${String(Number(selectedMonth) + 1).padStart(2, '0')}-01`;

    const defaultDebt = preselectedDebtId
      ? store.state.debts.find((d) => d.id === preselectedDebtId)
      : store.state.debts[0] || null;
    const defaultDebtCurr =
      defaultDebt && defaultDebt.balanceRD <= 0 && defaultDebt.balanceUS > 0 ? 'US$' : 'RD$';

    openModal(`
      <div class="card-header">
        <div>
          <div class="card-title">Pago de Tarjeta, Préstamo u Otra Deuda</div>
          <div class="kpi-sub">Rebaja automáticamente la deuda de tu tarjeta y el saldo de la cuenta bancaria seleccionada</div>
        </div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>

      <form id="debtPayForm" class="form-grid">
        <div class="field">
          <label>¿Qué tarjeta o deuda vas a pagar?</label>
          <select id="dpTargetDebt">
            ${
              store.state.debts.length > 0
                ? store.state.debts
                    .map(
                      (d) =>
                        `<option value="${d.id}" ${preselectedDebtId === d.id ? 'selected' : ''}>${escapeHtml(d.name)} — RD$: ${formatMoney(d.balanceRD, 'RD$')} | US$: ${formatMoney(d.balanceUS, 'US$')}</option>`
                    )
                    .join('')
                : ''
            }
            <option value="__unregistered__" ${store.state.debts.length === 0 ? 'selected' : ''}>-- Otra deuda o préstamo puntual --</option>
          </select>
        </div>

        <div class="field" id="dpCustomNameWrap" style="display:${store.state.debts.length === 0 ? 'block' : 'none'};">
          <label>Concepto de la deuda o préstamo</label>
          <input type="text" id="dpCustomName" placeholder="Ej. Abono préstamo familiar, cuota..." value="${escapeHtml(fallbackConcept)}" />
        </div>

        <div class="form-row-2">
          <div class="field">
            <label>¿A cuál saldo de la tarjeta abonas?</label>
            <select id="dpDebtCurrency">
              <option value="RD$" ${defaultDebtCurr === 'RD$' ? 'selected' : ''}>Saldo en Pesos (RD$)</option>
              <option value="US$" ${defaultDebtCurr === 'US$' ? 'selected' : ''}>Saldo en Dólares (US$)</option>
            </select>
          </div>
          <div class="field">
            <label>Moneda con la que pagas</label>
            <select id="dpPayCurrency">
              <option value="RD$" ${defaultDebtCurr === 'RD$' ? 'selected' : ''}>Pago en RD$</option>
              <option value="US$" ${defaultDebtCurr === 'US$' ? 'selected' : ''}>Pago en US$</option>
            </select>
          </div>
        </div>

        <div class="big-amount-box">
          <input type="number" step="0.01" min="0.01" id="dpAmount" class="big-amount-input" placeholder="0.00" required autofocus />
        </div>

        <div class="field">
          <label>¿De qué Cuenta de Banco sale el pago?</label>
          <select id="dpSourceAccount">
            ${store.state.accounts
              .map(
                (a, idx) =>
                  `<option value="${a.id}" ${idx === 0 ? 'selected' : ''}>🏦 Cuenta: ${escapeHtml(a.name)} (Saldo: ${formatMoney(a.balance, a.currency)})</option>`
              )
              .join('')}
            <option value="" ${store.state.accounts.length === 0 ? 'selected' : ''}>-- Pago con dinero externo (sin descontar cuenta registrada) --</option>
          </select>
          <div id="dpImpactPreview" class="kpi-sub" style="margin-top:5px; color:var(--primary); font-weight:600;"></div>
        </div>

        <div class="form-row-2">
          <div class="field">
            <label>Fecha del pago</label>
            <input type="date" id="dpDate" value="${defaultDate}" required />
          </div>
          <div class="field">
            <label>Nota / Comentario (opcional)</label>
            <input type="text" id="dpNote" placeholder="Ej. Pago corte mensual..." />
          </div>
        </div>

        <button type="submit" class="sidebar-cta" style="width:100%;">Aplicar Pago de Deuda</button>
      </form>
    `);

    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    const targetSel = document.getElementById('dpTargetDebt');
    const customWrap = document.getElementById('dpCustomNameWrap');
    const sourceSel = document.getElementById('dpSourceAccount');
    const debtCurrSel = document.getElementById('dpDebtCurrency');
    const impactEl = document.getElementById('dpImpactPreview');

    function refreshDebtPayPreview() {
      const accObj = store.state.accounts.find((a) => a.id === sourceSel.value);
      const debtObj = targetSel.value !== '__unregistered__' ? store.state.debts.find((d) => d.id === targetSel.value) : null;
      const parts = [];
      if (accObj) parts.push(`Se restará de tu cuenta "${accObj.name}"`);
      else parts.push('No descontará ninguna cuenta bancaria');
      if (debtObj) parts.push(`rebajará la deuda en ${debtCurrSel.value} de "${debtObj.name}"`);
      impactEl.textContent = parts.join(' y ') + '.';
    }

    targetSel.addEventListener('change', () => {
      customWrap.style.display = targetSel.value === '__unregistered__' ? 'block' : 'none';
      const d = store.state.debts.find((x) => x.id === targetSel.value);
      if (d && d.balanceRD <= 0 && d.balanceUS > 0) {
        debtCurrSel.value = 'US$';
      }
      refreshDebtPayPreview();
    });
    sourceSel.addEventListener('change', refreshDebtPayPreview);
    debtCurrSel.addEventListener('change', refreshDebtPayPreview);
    refreshDebtPayPreview();

    document.getElementById('debtPayForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const isCustom = targetSel.value === '__unregistered__';
      const chosenDebt = !isCustom ? store.state.debts.find((d) => d.id === targetSel.value) : null;
      const concept = chosenDebt
        ? chosenDebt.name
        : document.getElementById('dpCustomName').value.trim() || 'Pago de Deuda';

      store.addTransaction({
        date: document.getElementById('dpDate').value,
        section: 'creditos',
        categoryName: concept,
        amount: Number(document.getElementById('dpAmount').value),
        currency: document.getElementById('dpPayCurrency').value,
        debtCurrency: document.getElementById('dpDebtCurrency').value,
        paymentSourceId: document.getElementById('dpSourceAccount').value,
        targetId: chosenDebt ? chosenDebt.id : '',
        description: document.getElementById('dpNote').value,
        unassociatedDebtPayment: true
      });

      closeModal();
      showToast('Pago de deuda aplicado correctamente');
    });
  }

  // ==================== MODAL GENERAL DE MOVIMIENTOS (GASTO, FACTURA, INGRESO, TRANSFERENCIA, AHORRO, INVERSIÓN) ====================

  function openTransactionModal(prefill = {}) {
    if (prefill.section === 'creditos') {
      openDebtPaymentModal(prefill.targetId || '', prefill.categoryName || '');
      return;
    }

    const { selectedYear, selectedMonth, primaryCurrency } = store.state.settings;
    const today = new Date();
    const defaultDate =
      today.getFullYear() === Number(selectedYear) && today.getMonth() === Number(selectedMonth)
        ? today.toISOString().slice(0, 10)
        : `${selectedYear}-${String(Number(selectedMonth) + 1).padStart(2, '0')}-01`;

    let activeSection = prefill.section || 'gastos';

    openModal(`
      <div class="card-header">
        <div class="card-title">Registrar Movimiento</div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>

      <form id="txForm" class="form-grid">
        <div class="segmented-tabs">
          <button type="button" class="seg-btn" data-sec-pill="facturas">🏠 Gasto Fijo</button>
          <button type="button" class="seg-btn" data-sec-pill="gastos">🛒 Gasto Vario</button>
          <button type="button" class="seg-btn" data-sec-pill="ingresos">💼 Ingreso</button>
          <button type="button" class="seg-btn" data-sec-pill="ahorros">🏦 Ahorro</button>
          <button type="button" class="seg-btn" data-sec-pill="inversiones">📈 Inversión</button>
          <button type="button" class="seg-btn" data-sec-pill="transferencia">🔄 Transferir</button>
          <button type="button" class="seg-btn" data-sec-pill="creditos_jump">💳 Pagar Deuda</button>
        </div>

        <div class="big-amount-box">
          <div style="display:flex; justify-content:center; align-items:center; gap:8px; margin-bottom:4px;">
            <select id="txCurrency" class="mini-btn" style="font-size:0.82rem;">
              <option value="RD$" ${primaryCurrency === 'RD$' ? 'selected' : ''}>RD$ (Pesos)</option>
              <option value="US$">US$ (Dólares)</option>
            </select>
            <span class="kpi-sub" style="font-size:0.74rem;">Tasa: 1 US$ = RD$ ${Number(store.state.settings.exchangeRate || 60).toFixed(2)}</span>
          </div>
          <input type="text" inputmode="decimal" id="txAmount" class="big-amount-input" placeholder="0.00" value="${escapeHtml(prefill.amount || '')}" required />
        </div>

        <div class="field" id="expenseTypeSwitchWrap" style="display:none;">
          <label>Tipo de Gasto (selecciona para filtrar sus categorías)</label>
          <div class="segmented-tabs" style="display:grid; grid-template-columns:1fr 1fr;">
            <button type="button" class="seg-btn" data-exp-tab="facturas">🏠 Gastos Fijos</button>
            <button type="button" class="seg-btn" data-exp-tab="gastos">🛒 Gastos Varios</button>
          </div>
        </div>

        <div class="field" id="catFieldWrap">
          <label id="catSelectLabel">Categoría del Presupuesto</label>
          <select id="txCategorySelect"></select>
          <input type="text" id="txNewCategoryName" placeholder="Nombre de la nueva categoría..." style="margin-top:6px; display:none;" />
        </div>

        <div class="field">
          <label id="paymentMethodLabel">Cuenta Bancaria o Tarjeta utilizada</label>
          <select id="txPaymentSource"></select>
          <div id="paymentEffectHint" class="kpi-sub" style="margin-top:4px; color:var(--primary); font-weight:600;"></div>
        </div>

        <div class="field" id="txTargetField" style="display:none;">
          <label id="txTargetLabel">Cuenta destino</label>
          <select id="txTargetSelect"></select>
        </div>

        <div class="form-row-2">
          <div class="field">
            <label>Fecha</label>
            <input type="date" id="txDate" value="${defaultDate}" required />
          </div>
          <div class="field">
            <label>Nota / Comentario</label>
            <input type="text" id="txDesc" placeholder="Detalle opcional..." />
          </div>
        </div>

        <button type="submit" class="sidebar-cta" style="width:100%;">Guardar Movimiento</button>

        <div class="keypad-grid" id="numKeypad">
          ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫']
            .map((k) => `<button type="button" class="key-btn" data-key="${k}">${k}</button>`)
            .join('')}
        </div>
      </form>
    `);

    document.getElementById('closeModalBtn').addEventListener('click', closeModal);

    const amountInput = document.getElementById('txAmount');
    const currSel = document.getElementById('txCurrency');
    const dateInput = document.getElementById('txDate');
    const expSwitchWrap = document.getElementById('expenseTypeSwitchWrap');
    const catWrap = document.getElementById('catFieldWrap');
    const catLabel = document.getElementById('catSelectLabel');
    const catSel = document.getElementById('txCategorySelect');
    const newCatInput = document.getElementById('txNewCategoryName');
    const paySel = document.getElementById('txPaymentSource');
    const payHint = document.getElementById('paymentEffectHint');
    const payLabel = document.getElementById('paymentMethodLabel');
    const targetField = document.getElementById('txTargetField');
    const targetSel = document.getElementById('txTargetSelect');
    const targetLabel = document.getElementById('txTargetLabel');

    function getActiveFormPeriod() {
      const raw = dateInput?.value || '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        const [yS, mS] = raw.split('-');
        const yN = Number(yS) || Number(selectedYear);
        const mN = Math.min(11, Math.max(0, (Number(mS) || 1) - 1));
        store.ensureYear(yN);
        return { yr: yN, mo: mN };
      }
      store.ensureYear(selectedYear);
      return { yr: Number(selectedYear), mo: Number(selectedMonth) };
    }

    function buildPaymentSourceOptions() {
      const prevVal = paySel.value;
      const bankOpts = store.state.accounts
        .map((a) => `<option value="${a.id}">🏦 Banco: ${escapeHtml(a.name)} (${formatMoney(a.balance, a.currency)})</option>`)
        .join('');
      const cardOpts = store.state.debts
        .filter((d) => d.type === 'card' || !d.type)
        .map((d) => `<option value="${d.id}">💳 Tarjeta: ${escapeHtml(d.name)} (Deuda RD$: ${formatMoney(d.balanceRD, '')} | US$: ${formatMoney(d.balanceUS, '')})</option>`)
        .join('');

      if (activeSection === 'ingresos' || activeSection === 'transferencia') {
        paySel.innerHTML =
          `<option value="">-- Selecciona Cuenta de Banco --</option>` +
          (bankOpts ? `<optgroup label="Cuentas de Banco y Efectivo">${bankOpts}</optgroup>` : '');
      } else {
        paySel.innerHTML =
          `<option value="">-- Sin descontar cuenta ni cargar tarjeta --</option>` +
          (bankOpts ? `<optgroup label="Debitar de Cuenta de Banco (resta de tu saldo)">${bankOpts}</optgroup>` : '') +
          (cardOpts ? `<optgroup label="Pagar con Tarjeta de Crédito (incrementa su deuda)">${cardOpts}</optgroup>` : '');
      }
      if (prevVal && Array.from(paySel.options).some((o) => o.value === prevVal)) {
        paySel.value = prevVal;
      }
    }

    function updatePaymentHint() {
      const val = paySel.value;
      if (!val) {
        payHint.textContent =
          activeSection === 'transferencia'
            ? ''
            : 'Selecciona tu cuenta o tarjeta arriba si deseas actualizar su saldo/deuda automáticamente.';
        return;
      }
      const bankObj = store.state.accounts.find((a) => a.id === val);
      const cardObj = store.state.debts.find((d) => d.id === val);
      const curr = currSel.value;
      if (activeSection === 'ingresos') {
        payHint.textContent = bankObj ? `Se sumará al saldo de "${bankObj.name}".` : '';
      } else if (activeSection === 'transferencia') {
        payHint.textContent = 'Se restará de la cuenta origen y se sumará a la cuenta destino.';
      } else if (bankObj) {
        payHint.textContent = `Se restará del saldo disponible de tu cuenta "${bankObj.name}".`;
      } else if (cardObj) {
        payHint.textContent = `Incrementará la deuda en ${curr} de tu tarjeta "${cardObj.name}".`;
      }
    }

    function updateTopPillsHighlight() {
      modalContent.querySelectorAll('[data-sec-pill]').forEach((btn) => {
        const s = btn.dataset.secPill;
        btn.className = 'seg-btn';
        if (s === activeSection) {
          btn.classList.add(s === 'ingresos' ? 'active-income' : s === 'gastos' || s === 'facturas' ? 'active-danger' : 'active');
        }
      });
      modalContent.querySelectorAll('[data-exp-tab]').forEach((btn) => {
        const s = btn.dataset.expTab;
        btn.className = 'seg-btn';
        if (s === activeSection) {
          btn.classList.add('active-danger');
        }
      });
    }

    function syncSectionUI() {
      updateTopPillsHighlight();
      buildPaymentSourceOptions();

      const isExpenseSec = activeSection === 'facturas' || activeSection === 'gastos';
      expSwitchWrap.style.display = isExpenseSec ? 'block' : 'none';

      if (activeSection === 'transferencia') {
        catWrap.style.display = 'none';
        newCatInput.required = false;
        payLabel.textContent = 'Cuenta Origen';
        targetField.style.display = 'block';
        targetLabel.textContent = 'Cuenta Destino';
        targetSel.innerHTML = store.state.accounts
          .map((a) => `<option value="${a.id}">${escapeHtml(a.name)} (${formatMoney(a.balance, a.currency)})</option>`)
          .join('');
        if (prefill.targetId && Array.from(targetSel.options).some((o) => o.value === prefill.targetId)) {
          targetSel.value = prefill.targetId;
        }
      } else {
        catWrap.style.display = 'block';
        catLabel.textContent = `Categoría de ${SECTION_META[activeSection]?.label || 'Presupuesto'}`;
        payLabel.textContent =
          activeSection === 'ingresos'
            ? '¿A qué Cuenta de Banco entra este ingreso?'
            : '¿Con qué pagaste? (Cuenta de Banco o Tarjeta de Crédito)';

        const prevCatVal = catSel.value;
        const prevCatName = catSel.selectedOptions[0]?.dataset?.catName || '';
        const prevNewCatText = newCatInput.value;

        const { yr, mo } = getActiveFormPeriod();
        // Mostrar ESTRICTAMENTE las categorías que pertenecen a la pestaña seleccionada (sin mezclar Gastos Fijos con Gastos Varios)
        const list = store.state.budgetsByYear[yr]?.[mo]?.[activeSection] || [];

        const matchedByPrev =
          prevCatVal && prevCatVal !== '__new__'
            ? list.find((c) => c.id === prevCatVal || (prevCatName && c.name === prevCatName))
            : null;
        const targetSelectedId = matchedByPrev ? matchedByPrev.id : prefill.categoryId;

        catSel.innerHTML =
          list
            .map(
              (c) =>
                `<option value="${c.id}" data-cat-name="${escapeHtml(c.name)}" ${targetSelectedId === c.id ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)} (Presup.: ${formatMoney(c.budget, primaryCurrency)})</option>`
            )
            .join('') + `<option value="__new__">+ Crear nueva categoría en ${SECTION_META[activeSection].label}...</option>`;

        if (list.length === 0 || prefill.categoryName || prevCatVal === '__new__') {
          catSel.value = '__new__';
          newCatInput.style.display = 'block';
          newCatInput.value = prefill.categoryName || prevNewCatText || '';
          newCatInput.required = true;
        } else {
          newCatInput.style.display = 'none';
          newCatInput.required = false;
        }

        if ((activeSection === 'ahorros' || activeSection === 'inversiones') && store.state.accounts.length > 0) {
          targetField.style.display = 'block';
          targetLabel.textContent = 'Cuenta destino donde entra este ahorro/inversión (Opcional)';
          targetSel.innerHTML =
            `<option value="">-- Ninguna --</option>` +
            store.state.accounts.map((a) => `<option value="${a.id}">${escapeHtml(a.name)} (${a.currency})</option>`).join('');
        } else {
          targetField.style.display = 'none';
          targetSel.innerHTML = '';
        }
      }

      updatePaymentHint();
    }

    modalContent.querySelectorAll('[data-sec-pill]').forEach((btn) =>
      btn.addEventListener('click', () => {
        if (btn.dataset.secPill === 'creditos_jump') {
          openDebtPaymentModal();
          return;
        }
        prefill.categoryId = '';
        activeSection = btn.dataset.secPill;
        syncSectionUI();
      })
    );

    modalContent.querySelectorAll('[data-exp-tab]').forEach((btn) =>
      btn.addEventListener('click', () => {
        prefill.categoryId = '';
        activeSection = btn.dataset.expTab;
        syncSectionUI();
      })
    );

    dateInput.addEventListener('change', () => {
      syncSectionUI();
    });

    catSel.addEventListener('change', () => {
      const isNew = catSel.value === '__new__';
      newCatInput.style.display = isNew ? 'block' : 'none';
      newCatInput.required = isNew;
    });

    paySel.addEventListener('change', updatePaymentHint);
    currSel.addEventListener('change', updatePaymentHint);

    document.querySelectorAll('#numKeypad .key-btn').forEach((btn) =>
      btn.addEventListener('click', () => {
        const k = btn.dataset.key;
        if (k === '⌫') amountInput.value = amountInput.value.slice(0, -1);
        else if (k === '.') {
          if (!amountInput.value.includes('.')) amountInput.value = (amountInput.value || '0') + '.';
        } else amountInput.value += k;
      })
    );

    syncSectionUI();

    document.getElementById('txForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const numericAmt = parseFloat(String(amountInput.value).replace(/,/g, ''));
      if (!numericAmt || numericAmt <= 0) {
        alert('Ingresa un monto mayor a 0.');
        return;
      }

      if (activeSection === 'transferencia') {
        if (!paySel.value || !targetSel.value || paySel.value === targetSel.value) {
          alert('Selecciona cuentas origen y destino distintas.');
          return;
        }
        store.addTransaction({
          date: document.getElementById('txDate').value,
          section: 'transferencia',
          categoryName: 'Transferencia Bancaria',
          icon: '🔄',
          amount: numericAmt,
          currency: currSel.value,
          paymentSourceId: paySel.value,
          targetId: targetSel.value,
          description: document.getElementById('txDesc').value
        });
        closeModal();
        showToast('Transferencia aplicada');
        return;
      }

      const isNew = catSel.value === '__new__';
      const { yr: submitYr, mo: submitMo } = getActiveFormPeriod();
      const list = store.state.budgetsByYear[submitYr]?.[submitMo]?.[activeSection] || [];
      const chosenCat = !isNew ? list.find((c) => c.id === catSel.value) : null;

      const result = store.addTransaction({
        date: document.getElementById('txDate').value,
        section: activeSection,
        categoryId: chosenCat ? chosenCat.id : '',
        categoryName: chosenCat ? chosenCat.name : newCatInput.value.trim(),
        icon: chosenCat ? chosenCat.icon : SECTION_META[activeSection].icon,
        amount: numericAmt,
        currency: currSel.value,
        paymentSourceId: paySel.value,
        targetId: targetSel.value || '',
        description: document.getElementById('txDesc').value
      });

      closeModal();

      if (result && result.triggeredAlert) {
        openBudgetAlertNotificationModal(result.triggeredAlert);
      } else {
        showToast('Movimiento registrado');
      }
    });
  }

  // ==================== MODAL TARJETA DUAL RD$ + US$ / PRÉSTAMO / DEUDA ====================

  function openDebtModal(editId = null, defaultType = 'card', defaultGroupId = '') {
    const existing = editId ? store.state.debts.find((d) => d.id === editId) : null;
    const activeType = existing?.type || defaultType || 'card';
    const activeGroupId = existing ? (existing.groupId || '') : (defaultGroupId || '');
    const customGroups = Array.isArray(store.state.settings.walletGroups) ? store.state.settings.walletGroups : [];
    openModal(`
      <div class="card-header">
        <div>
          <div class="card-title">${existing ? 'Editar Tarjeta o Deuda' : 'Registrar Tarjeta (RD$ y US$), Préstamo o Deuda'}</div>
          <div class="kpi-sub">Maneja pesos y dólares en una sola tarjeta unificada</div>
        </div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>

      <form id="debtForm" class="form-grid">
        <div class="form-row-2">
          <div class="field">
            <label>Nombre (ej. Tarjeta BSC, Préstamo...)</label>
            <input type="text" id="debtName" placeholder="Ej. Tarjeta BSC" value="${escapeHtml(existing?.name || '')}" required autofocus />
          </div>
          <div class="field">
            <label>Tipo de obligación</label>
            <select id="debtType">
              <option value="card" ${activeType === 'card' ? 'selected' : ''}>Tarjeta de Crédito (RD$ y US$)</option>
              <option value="loan" ${activeType === 'loan' ? 'selected' : ''}>Préstamo Personal / Hipotecario</option>
              <option value="other" ${activeType === 'other' ? 'selected' : ''}>Otra Deuda</option>
            </select>
          </div>
        </div>

        <div class="dual-balances-grid" style="border-top:none; padding-top:0;">
          <div class="currency-box">
            <small>Sección en Pesos (RD$)</small>
            <div class="field" style="margin-top:6px;">
              <label>Deuda actual RD$</label>
              <input type="number" step="0.01" min="0" id="debtBalRD" value="${existing ? existing.balanceRD : '0'}" required />
            </div>
            <div class="field" style="margin-top:6px;">
              <label>Límite RD$ (opcional)</label>
              <input type="number" step="0.01" min="0" id="debtLimRD" value="${existing ? existing.limitRD : '0'}" />
            </div>
          </div>

          <div class="currency-box">
            <small>Sección en Dólares (US$)</small>
            <div class="field" style="margin-top:6px;">
              <label>Deuda actual US$</label>
              <input type="number" step="0.01" min="0" id="debtBalUS" value="${existing ? existing.balanceUS : '0'}" required />
            </div>
            <div class="field" style="margin-top:6px;">
              <label>Límite US$ (opcional)</label>
              <input type="number" step="0.01" min="0" id="debtLimUS" value="${existing ? existing.limitUS : '0'}" />
            </div>
          </div>
        </div>

        <div class="form-row-2">
          <div class="field">
            <label>Día de corte (1-31)</label>
            <input type="number" min="1" max="31" id="debtCutoff" value="${existing?.cutoffDay || ''}" />
          </div>
          <div class="field">
            <label>Día límite de pago (1-31)</label>
            <input type="number" min="1" max="31" id="debtDue" value="${existing?.dueDay || ''}" />
          </div>
        </div>

        ${
          customGroups.length > 0
            ? `<div class="field">
                <label>Botón / Pestaña personalizada (opcional)</label>
                <select id="debtGroup">
                  <option value="">-- Automático (según Tipo) --</option>
                  ${customGroups.map((g) => `<option value="${g.id}" ${activeGroupId === g.id ? 'selected' : ''}>${escapeHtml(g.icon || '📁')} ${escapeHtml(g.name)}</option>`).join('')}
                </select>
              </div>`
            : ''
        }

        <button type="submit" class="sidebar-cta" style="width:100%;">Guardar en una sola ficha</button>
      </form>
    `);

    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('debtForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const groupEl = document.getElementById('debtGroup');
      const payload = {
        name: document.getElementById('debtName').value,
        type: document.getElementById('debtType').value,
        balanceRD: Number(document.getElementById('debtBalRD').value) || 0,
        limitRD: Number(document.getElementById('debtLimRD').value) || 0,
        balanceUS: Number(document.getElementById('debtBalUS').value) || 0,
        limitUS: Number(document.getElementById('debtLimUS').value) || 0,
        cutoffDay: document.getElementById('debtCutoff').value,
        dueDay: document.getElementById('debtDue').value,
        groupId: groupEl ? groupEl.value : activeGroupId
      };
      if (existing) store.updateDebt(existing.id, payload);
      else store.addDebt(payload);
      closeModal();
      showToast('Tarjeta / deuda guardada unificadamente');
    });
  }

  // ==================== MODAL DE CATEGORÍA CON 90+ ICONOS AGRUPADOS ====================

  function openBudgetCategoryModal(defaultSection = 'gastos', editItemId = null) {
    const { selectedYear, selectedMonth, primaryCurrency } = store.state.settings;
    store.ensureYear(selectedYear);
    const existing = editItemId
      ? store.state.budgetsByYear[selectedYear][selectedMonth][defaultSection].find((i) => i.id === editItemId)
      : null;

    let selectedIcon = existing?.icon || SECTION_META[defaultSection]?.icon || '🍽️';
    let activeGroupIdx = 0;

    openModal(`
      <div class="card-header">
        <div class="card-title">${existing ? 'Editar Categoría y Presupuesto' : 'Nueva Categoría de Presupuesto'}</div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <form id="catForm" class="form-grid">
        <div class="field">
          <label>Bloque del Presupuesto</label>
          <select id="catSection" ${existing ? 'disabled' : ''}>
            ${BUDGET_SECTIONS.map(
              (s) => `<option value="${s}" ${s === defaultSection ? 'selected' : ''}>${SECTION_META[s].icon} ${SECTION_META[s].label}</option>`
            ).join('')}
          </select>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>Nombre de la Categoría</label>
            <input type="text" id="catName" placeholder="Ej. Luz Casa, Internet..." value="${escapeHtml(existing?.name || '')}" required autofocus />
          </div>
          <div class="field">
            <label>Monto Presupuestado (${primaryCurrency})</label>
            <input type="number" step="0.01" min="0" id="catBudget" placeholder="0.00" value="${existing ? existing.budget : ''}" required />
          </div>
        </div>
        <div class="field">
          <label>Nota o comentario fijo (opcional)</label>
          <input type="text" id="catNotes" placeholder="Ej. Vence los días 20..." value="${escapeHtml(existing?.notes || '')}" />
        </div>
        <div class="field">
          <label>Ícono seleccionado: <strong id="lblChosenIco" style="font-size:1.2rem;">${selectedIcon}</strong> (Más de 90 iconos disponibles)</label>
          <div class="icon-group-tabs" id="icoGroupTabs">
            ${ICON_GROUPS.map((g, idx) => `<button type="button" class="mini-btn ${idx === 0 ? 'btn-primary' : ''}" data-ig="${idx}">${escapeHtml(g.label)}</button>`).join('')}
          </div>
          <div class="icon-picker" id="iconPicker"></div>
        </div>
        <button type="submit" class="sidebar-cta" style="width:100%;">Guardar en Presupuesto</button>
      </form>
    `);

    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    const pickerEl = document.getElementById('iconPicker');
    const lblIco = document.getElementById('lblChosenIco');

    function renderIconsGroup() {
      const icons = ICON_GROUPS[activeGroupIdx].icons;
      pickerEl.innerHTML = icons
        .map((ico) => `<button type="button" class="icon-choice ${ico === selectedIcon ? 'selected' : ''}" data-ico="${ico}">${ico}</button>`)
        .join('');
      pickerEl.querySelectorAll('.icon-choice').forEach((btn) =>
        btn.addEventListener('click', () => {
          selectedIcon = btn.dataset.ico;
          lblIco.textContent = selectedIcon;
          renderIconsGroup();
        })
      );
    }

    document.querySelectorAll('#icoGroupTabs [data-ig]').forEach((tab) =>
      tab.addEventListener('click', () => {
        activeGroupIdx = Number(tab.dataset.ig);
        document.querySelectorAll('#icoGroupTabs [data-ig]').forEach((t) =>
          t.classList.toggle('btn-primary', t === tab)
        );
        renderIconsGroup();
      })
    );

    renderIconsGroup();

    document.getElementById('catForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const sec = document.getElementById('catSection').value;
      const name = document.getElementById('catName').value.trim();
      const budget = Number(document.getElementById('catBudget').value) || 0;
      const notes = document.getElementById('catNotes').value.trim();
      if (existing) store.updateBudgetItem(selectedYear, selectedMonth, defaultSection, existing.id, { name, budget, icon: selectedIcon, notes });
      else store.addBudgetItem(selectedYear, selectedMonth, sec, { name, budget, icon: selectedIcon, notes });
      closeModal();
      showToast('Categoría actualizada');
    });
  }

  // ==================== GESTIÓN DINÁMICA DE AÑOS (SIN LÍMITE EN 2027) ====================

  function openManageYearsModal() {
    const { selectedYear } = store.state.settings;
    const maxExisting = Math.max(...store.state.years);
    const suggestedNext = maxExisting + 1;

    openModal(`
      <div class="card-header">
        <div>
          <div class="card-title">Gestión de Años Presupuestarios</div>
          <div class="kpi-sub">Crea todos los años futuros que necesites (2027, 2028, 2030...) sin límite</div>
        </div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>

      <form id="newYearForm" class="form-grid" style="margin-bottom:16px;">
        <div class="form-row-2">
          <div class="field">
            <label>Nuevo año a crear</label>
            <input type="number" min="2026" max="2150" id="inputNewYear" value="${suggestedNext}" required />
          </div>
          <div class="field">
            <label>Estructura inicial</label>
            <select id="copyYearSource">
              <option value="${selectedYear}">Copiar categorías/presupuesto de ${selectedYear}</option>
              <option value="">Iniciar con categorías del Excel en $0</option>
            </select>
          </div>
        </div>
        <button type="submit" class="sidebar-cta" style="width:100%;">+ Crear y Abrir Año</button>
      </form>

      <div class="field">
        <label>Años creados actualmente</label>
        <div class="budget-item-list">
          ${store.state.years
            .map(
              (yr) => `
            <div class="budget-row">
              <div class="budget-row-top">
                <strong>Año ${yr} ${Number(yr) === Number(selectedYear) ? '(Activo)' : ''}</strong>
                <div style="display:flex; gap:6px;">
                  <button type="button" class="mini-btn" data-open-yr="${yr}">Abrir</button>
                  ${
                    store.state.years.length > 1
                      ? `<button type="button" class="mini-btn text-danger" data-del-yr="${yr}">Eliminar</button>`
                      : ''
                  }
                </div>
              </div>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `);

    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('newYearForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const yr = Number(document.getElementById('inputNewYear').value);
      const copySrc = document.getElementById('copyYearSource').value;
      store.createYear(yr, copySrc ? Number(copySrc) : null);
      closeModal();
      showToast(`Año ${yr} creado y listo para usar`);
    });

    modalContent.querySelectorAll('[data-open-yr]').forEach((b) =>
      b.addEventListener('click', () => {
        store.setPeriod(Number(b.dataset.openYr), store.state.settings.selectedMonth);
        closeModal();
      })
    );
    modalContent.querySelectorAll('[data-del-yr]').forEach((b) =>
      b.addEventListener('click', () => {
        const y = Number(b.dataset.delYr);
        if (confirm(`¿Eliminar el año ${y} y sus registros?`)) {
          store.deleteYear(y);
          openManageYearsModal();
        }
      })
    );
  }

  // ==================== MODALES DE ALERTAS DE PRESUPUESTO ====================

  function openBudgetAlertNotificationModal(alertObj) {
    openModal(`
      <div class="alert-banner ${alertObj.level}" style="margin-bottom:14px;">
        <div>
          <strong style="font-size:1rem;">${escapeHtml(alertObj.title)}</strong>
          <p style="margin-top:6px; font-size:0.88rem; color:var(--text);">${escapeHtml(alertObj.detail)}</p>
        </div>
      </div>
      <button class="sidebar-cta" id="btnAckAlert" style="width:100%;">Entendido</button>
    `);
    document.getElementById('btnAckAlert').addEventListener('click', closeModal);
  }

  function openAlertsCenterModal() {
    const { selectedYear, selectedMonth } = store.state.settings;
    const summary = store.getMonthSummary(selectedYear, selectedMonth);

    openModal(`
      <div class="card-header">
        <div>
          <div class="card-title">Alarmas de Presupuesto Excedido (${summary.monthName})</div>
          <div class="kpi-sub">Solo se notifican las categorías que superaron el 100% de su presupuesto</div>
        </div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      ${
        summary.alerts.length === 0
          ? `<div class="empty-hint">Ninguna categoría ha excedido su presupuesto este mes.</div>`
          : `<div class="budget-item-list">
              ${summary.alerts
                .map(
                  (a) => `
                <div class="budget-row over-budget">
                  <div class="budget-row-top">
                    <strong>${escapeHtml(a.category)} <span class="kpi-sub">(${escapeHtml(a.section)})</span></strong>
                    <strong class="text-danger">${a.pct.toFixed(0)}%</strong>
                  </div>
                  <div class="kpi-sub">${escapeHtml(a.message)}</div>
                </div>`
                )
                .join('')}
            </div>`
      }
    `);
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
  }

  function openConfirmDeleteEntityModal(entityType, entityId) {
    let title = 'Confirmar eliminación';
    let detail = '¿Seguro que deseas eliminar este elemento?';
    if (entityType === 'debt') {
      const d = store.state.debts.find((x) => x.id === entityId);
      title = `Eliminar "${d?.name || 'Tarjeta / Deuda'}"`;
      detail = 'Esta tarjeta o deuda se eliminará de forma permanente en la app y en Google Sheets.';
    } else if (entityType === 'account') {
      const a = store.state.accounts.find((x) => x.id === entityId);
      title = `Eliminar "${a?.name || 'Cuenta Bancaria'}"`;
      detail = 'Esta cuenta bancaria se eliminará de forma permanente en la app y en Google Sheets.';
    } else if (entityType === 'tx') {
      const t = store.state.transactions.find((x) => x.id === entityId);
      title = `Eliminar movimiento "${t?.categoryName || ''}"`;
      detail = 'Se eliminará este registro y se revertirá automáticamente su efecto en tus cuentas y tarjetas.';
    }

    openModal(`
      <div class="card-header">
        <div class="card-title">${escapeHtml(title)}</div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <p class="kpi-sub" style="margin-bottom:16px; font-size:0.88rem; color:var(--text);">${escapeHtml(detail)}</p>
      <div style="display:flex; gap:10px; justify-content:flex-end;">
        <button type="button" class="btn" id="btnCancelDelEntity">Cancelar</button>
        <button type="button" class="btn btn-danger" id="btnConfirmDelEntity" style="background:var(--danger); color:#fff;">Sí, eliminar</button>
      </div>
    `);

    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('btnCancelDelEntity').addEventListener('click', closeModal);
    document.getElementById('btnConfirmDelEntity').addEventListener('click', () => {
      if (entityType === 'debt') {
        store.deleteDebt(entityId);
        showToast('Tarjeta / deuda eliminada permanentemente');
      } else if (entityType === 'account') {
        store.deleteAccount(entityId);
        showToast('Cuenta eliminada permanentemente');
      } else if (entityType === 'tx') {
        store.deleteTransaction(entityId);
        showToast('Registro eliminado y saldos revertidos');
      }
      closeModal();
    });
  }

  function openDeleteCategoryModal(year, month, section, catId) {
    const item = (store.state.budgetsByYear[year]?.[month]?.[section] || []).find((c) => c.id === catId);
    const catName = item?.name || 'esta categoría';

    openModal(`
      <div class="card-header">
        <div class="card-title">Eliminar categoría "${escapeHtml(catName)}"</div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <p class="kpi-sub" style="margin-bottom:14px; font-size:0.86rem; color:var(--text);">
        ¿Deseas quitarla de todos los meses de ${year} (para que tampoco aparezca al registrar movimientos) o solo de ${MONTHS[month]}?
      </p>
      <div class="form-grid">
        <button type="button" class="sidebar-cta" id="btnDelCatAllMonths" style="width:100%; background:var(--danger);">
          Eliminar de todos los meses de ${year}
        </button>
        <button type="button" class="btn" id="btnDelCatOneMonth" style="width:100%; justify-content:center;">
          Quitar solo de ${MONTHS[month]} ${year}
        </button>
        <button type="button" class="btn" id="btnCancelDelCat" style="width:100%; justify-content:center;">
          Cancelar
        </button>
      </div>
    `);

    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('btnCancelDelCat').addEventListener('click', closeModal);
    document.getElementById('btnDelCatAllMonths').addEventListener('click', () => {
      store.deleteBudgetItem(year, month, section, catId, true);
      closeModal();
      showToast(`"${catName}" eliminada de todos los meses`);
    });
    document.getElementById('btnDelCatOneMonth').addEventListener('click', () => {
      store.deleteBudgetItem(year, month, section, catId, false);
      closeModal();
      showToast(`"${catName}" quitada de ${MONTHS[month]}`);
    });
  }

  // ==================== CUENTA, META, COPIAR MES, REGLA, INSTALACIÓN ====================

  function openAccountModal(editId = null, defaultType = 'bank', defaultGroupId = '') {
    const existing = editId ? store.state.accounts.find((a) => a.id === editId) : null;
    const activeType = existing?.type || defaultType || 'bank';
    const activeGroupId = existing ? (existing.groupId || '') : (defaultGroupId || '');
    const customGroups = Array.isArray(store.state.settings.walletGroups) ? store.state.settings.walletGroups : [];
    openModal(`
      <div class="card-header">
        <div class="card-title">${existing ? 'Editar Cuenta o Efectivo' : activeType === 'cash' ? 'Nuevo Efectivo / Billetera' : 'Nueva Cuenta de Banco o Efectivo'}</div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <form id="accForm" class="form-grid">
        <div class="field">
          <label>Nombre de la Cuenta</label>
          <input type="text" id="accName" placeholder="${activeType === 'cash' ? 'Ej. Efectivo, Caja Chica, Billetera...' : 'Ej. Banco de Reservas, Banco BHD, Efectivo...'}" value="${escapeHtml(existing?.name || (activeType === 'cash' && !existing ? 'Efectivo' : ''))}" required autofocus />
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>Tipo</label>
            <select id="accType">
              <option value="bank" ${activeType === 'bank' ? 'selected' : ''}>Cuenta Bancaria</option>
              <option value="savings" ${activeType === 'savings' ? 'selected' : ''}>Cuenta de Ahorro</option>
              <option value="cash" ${activeType === 'cash' ? 'selected' : ''}>Efectivo</option>
            </select>
          </div>
          <div class="field">
            <label>Moneda</label>
            <select id="accCurrency">
              <option value="RD$" ${existing?.currency !== 'US$' ? 'selected' : ''}>RD$ (Pesos)</option>
              <option value="US$" ${existing?.currency === 'US$' ? 'selected' : ''}>US$ (Dólares)</option>
            </select>
          </div>
        </div>
        ${
          customGroups.length > 0
            ? `<div class="field">
                <label>Botón / Pestaña personalizada (opcional)</label>
                <select id="accGroup">
                  <option value="">-- Automático (según Tipo) --</option>
                  ${customGroups.map((g) => `<option value="${g.id}" ${activeGroupId === g.id ? 'selected' : ''}>${escapeHtml(g.icon || '📁')} ${escapeHtml(g.name)}</option>`).join('')}
                </select>
              </div>`
            : ''
        }
        <div class="field">
          <label>Saldo disponible actual</label>
          <input type="number" step="0.01" id="accBalance" placeholder="0.00" value="${existing ? existing.balance : '0'}" required />
        </div>
        <button type="submit" class="sidebar-cta" style="width:100%;">Guardar Cuenta</button>
      </form>
    `);
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('accForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const groupEl = document.getElementById('accGroup');
      const payload = {
        name: document.getElementById('accName').value,
        type: document.getElementById('accType').value,
        currency: document.getElementById('accCurrency').value,
        balance: Number(document.getElementById('accBalance').value) || 0,
        groupId: groupEl ? groupEl.value : activeGroupId
      };
      if (existing) store.updateAccount(existing.id, payload);
      else store.addAccount(payload);
      if (!existing && payload.groupId) walletTab = payload.groupId;
      else if (!existing && payload.type === 'cash') walletTab = 'cash';
      closeModal();
      showToast('Cuenta guardada');
    });
  }

  function openWalletGroupModal() {
    const presetIcons = ['💵', '🏦', '💳', '🪙', '📱', '💼', '🏠', '📁'];
    let chosenIcon = '💵';
    openModal(`
      <div class="card-header">
        <div>
          <div class="card-title">Crear Nuevo Botón / Pestaña</div>
          <div class="kpi-sub">Organiza cuentas o deudas en un botón propio (ej. Caja Chica, Efectivo Extra, Socios)</div>
        </div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <form id="wgrpForm" class="form-grid">
        <div class="field">
          <label>Nombre del botón</label>
          <input type="text" id="wgrpName" placeholder="Ej. Caja Chica, Billetera, Préstamo Familiar..." required autofocus />
        </div>
        <div class="field">
          <label>Tipo principal de elementos dentro de este botón</label>
          <select id="wgrpKind">
            <option value="account">Cuentas / Efectivo (saldo a favor)</option>
            <option value="debt">Tarjetas / Préstamos / Deudas</option>
          </select>
        </div>
        <div class="field">
          <label>Ícono: <span id="wgrpIconPreview">${chosenIcon}</span></label>
          <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;">
            ${presetIcons.map((ico) => `<button type="button" class="icon-choice ${ico === chosenIcon ? 'selected' : ''}" data-wg-ico="${ico}">${ico}</button>`).join('')}
          </div>
        </div>
        <button type="submit" class="sidebar-cta" style="width:100%;">Crear Botón</button>
      </form>
      ${(() => {
        const existingGroups = Array.isArray(store.state.settings.walletGroups) ? store.state.settings.walletGroups : [];
        if (existingGroups.length === 0) return '';
        return `
          <div style="margin-top:18px; padding-top:14px; border-top:1px solid var(--border);">
            <div style="font-weight:700; font-size:0.88rem; margin-bottom:8px;">Botones Personalizados Creados (${existingGroups.length})</div>
            <div style="display:flex; flex-direction:column; gap:6px;">
              ${existingGroups
                .map((g) => {
                  const cnt =
                    store.state.accounts.filter((a) => a.groupId === g.id).length +
                    store.state.debts.filter((d) => d.groupId === g.id).length;
                  return `<div style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border:1px solid var(--border); border-radius:8px;">
                    <span>${escapeHtml(g.icon || '📁')} <strong>${escapeHtml(g.name)}</strong> <span class="kpi-sub">(${cnt} elementos)</span></span>
                    <button type="button" class="mini-btn text-danger" data-modal-del-wg="${g.id}">🗑️ Eliminar</button>
                  </div>`;
                })
                .join('')}
            </div>
          </div>`;
      })()}
    `);
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.querySelectorAll('[data-modal-del-wg]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const gid = btn.dataset.modalDelWg;
        store.deleteWalletGroup(gid);
        if (walletTab === gid) walletTab = 'accounts';
        showToast('Botón eliminado');
        openWalletGroupModal();
      })
    );
    document.querySelectorAll('[data-wg-ico]').forEach((btn) =>
      btn.addEventListener('click', () => {
        chosenIcon = btn.dataset.wgIco;
        document.getElementById('wgrpIconPreview').textContent = chosenIcon;
        document.querySelectorAll('[data-wg-ico]').forEach((b) => b.classList.toggle('selected', b === btn));
      })
    );
    document.getElementById('wgrpForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('wgrpName').value.trim();
      const kind = document.getElementById('wgrpKind').value;
      const grp = store.addWalletGroup({ name, icon: chosenIcon, kind });
      if (grp) walletTab = grp.id;
      closeModal();
      showToast(`Botón "${name}" creado`);
    });
  }

  function openGoalModal() {
    openModal(`
      <div class="card-header">
        <div class="card-title">Nueva Meta Financiera</div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <form id="goalForm" class="form-grid">
        <div class="field">
          <label>Nombre de la meta</label>
          <input type="text" id="goalName" placeholder="Ej. Fondo de Emergencia, Viaje..." required autofocus />
        </div>
        <div class="form-row-2">
          <div class="field"><label>Monto objetivo</label><input type="number" step="0.01" min="1" id="goalTarget" required /></div>
          <div class="field"><label>Ahorrado inicial</label><input type="number" step="0.01" min="0" id="goalCurrent" value="0" /></div>
        </div>
        <div class="field"><label>Fecha objetivo (opcional)</label><input type="date" id="goalDate" /></div>
        <button type="submit" class="sidebar-cta" style="width:100%;">Crear Meta</button>
      </form>
    `);
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('goalForm').addEventListener('submit', (e) => {
      e.preventDefault();
      store.addGoal({
        name: document.getElementById('goalName').value,
        targetAmount: Number(document.getElementById('goalTarget').value),
        currentAmount: Number(document.getElementById('goalCurrent').value) || 0,
        targetDate: document.getElementById('goalDate').value
      });
      closeModal();
      showToast('Meta creada');
    });
  }

  function openCopyBudgetModal() {
    const { selectedYear, selectedMonth } = store.state.settings;
    const nextMonth = (Number(selectedMonth) + 1) % 12;
    openModal(`
      <div class="card-header">
        <div class="card-title">Copiar Presupuesto de ${MONTHS[selectedMonth]} ${selectedYear}</div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <form id="copyForm" class="form-grid">
        <div class="field">
          <label>Destino</label>
          <select id="copyMode">
            <option value="next">Al mes siguiente (${MONTHS[nextMonth]})</option>
            <option value="rest">A todos los meses restantes de ${selectedYear}</option>
            <option value="all">A los 12 meses de ${selectedYear}</option>
          </select>
        </div>
        <button type="submit" class="sidebar-cta" style="width:100%;">Copiar Presupuesto</button>
      </form>
    `);
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('copyForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const mode = document.getElementById('copyMode').value;
      let targetMonths = [];
      if (mode === 'next') targetMonths = [nextMonth];
      else if (mode === 'rest') for (let m = Number(selectedMonth) + 1; m < 12; m++) targetMonths.push(m);
      else for (let m = 0; m < 12; m++) if (m !== Number(selectedMonth)) targetMonths.push(m);
      store.copyMonthBudget({ fromYear: selectedYear, fromMonth: selectedMonth, toYear: selectedYear, targetMonths });
      closeModal();
      showToast('Presupuesto copiado');
    });
  }

  function openRuleModal() {
    const r = store.state.settings.distributionRule;
    openModal(`
      <div class="card-header">
        <div>
          <div class="card-title">Regla de Distribución (%)</div>
          <div class="kpi-sub">Se calcula sobre el total de ingresos del mes y se compara contra tus categorías reales</div>
        </div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <form id="ruleForm" class="form-grid">
        <div class="field"><label>% Gastos Fijos (Esenciales)</label><input type="number" id="rBas" value="${r.basicos}" required /></div>
        <div class="field"><label>% Gastos Varios y Deudas / Créditos</label><input type="number" id="rPer" value="${r.personales}" required /></div>
        <div class="field"><label>% Ahorro e Inversión</label><input type="number" id="rAho" value="${r.ahorro}" required /></div>
        <button type="submit" class="sidebar-cta" style="width:100%;">Guardar</button>
      </form>
    `);
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
    document.getElementById('ruleForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const basicos = Number(document.getElementById('rBas').value) || 0;
      const personales = Number(document.getElementById('rPer').value) || 0;
      const ahorro = Number(document.getElementById('rAho').value) || 0;
      if (basicos + personales + ahorro !== 100) {
        alert('Los porcentajes deben sumar 100%.');
        return;
      }
      store.updateSettings({ distributionRule: { basicos, personales, ahorro } });
      closeModal();
      showToast('Regla actualizada');
    });
  }

  function showInstallInstructionsModal() {
    openModal(`
      <div class="card-header">
        <div class="card-title">Instalar App en Celular y PC</div>
        <button class="mini-btn" id="closeModalBtn">✕</button>
      </div>
      <div class="form-grid" style="font-size:0.88rem; color:var(--text-muted);">
        <p><strong style="color:var(--text)">1. En PC (Chrome / Edge):</strong> Haz clic en el botón superior "Instalar App" o en el icono de instalación de la barra de direcciones.</p>
        <p><strong style="color:var(--text)">2. En iPhone / Android:</strong> Sube esta carpeta gratis a <strong>app.netlify.com/drop</strong>, abre el enlace en tu celular y pulsa <strong>"Agregar a pantalla de inicio"</strong> (iPhone) o <strong>"Instalar aplicación"</strong> (Android).</p>
      </div>
    `);
    document.getElementById('closeModalBtn').addEventListener('click', closeModal);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  init();
})(window);
