/**
 * store.js — Motor financiero auditado de "Mi Finanzas+" (v4 QA-Hardened)
 * Mejoras de Auditoría de Calidad (QA):
 * 1. Libro Mayor Determinista (recalculateAllBalances): los saldos de bancos (RD$/US$), deudas de tarjetas/préstamos
 *    (RD$/US$) y avances de metas financieras se recalculan exactamente desde sus saldos iniciales + historial de
 *    movimientos, eliminando cualquier desfase al editar, borrar, sobrepagar o sincronizar entre PC y celular.
 * 2. Registro de Tombstones (deletedIds): cada elemento borrado (transacción, categoría, cuenta, deuda, meta, año)
 *    guarda su sello de borrado para que al sincronizar entre celular, PC y Google Sheets nunca revivan datos eliminados.
 * 3. Ciclo CRUD completo: soporte para Crear, Leer, Editar y Eliminar transacciones, cuentas, deudas, metas y categorías.
 * 4. Fusión inteligente multi-dispositivo (mergeRemoteState) sin pérdida de registros creados en otro equipo.
 */
(function (global) {
  const App = (global.MiFinanzas = global.MiFinanzas || {});

  const STORAGE_KEY = 'mi_finanzas_plus_state_v2';

  const MONTHS = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  const MONTHS_SHORT = [
    'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
    'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'
  ];

  const SECTION_META = {
    ingresos: { id: 'ingresos', label: 'Ingresos', singular: 'Ingreso', icon: '💼', color: '#059669', pastel: '#d1fae5' },
    facturas: { id: 'facturas', label: 'Gastos Fijos', singular: 'Gasto Fijo', icon: '🏠', color: '#2563eb', pastel: '#dbeafe' },
    gastos: { id: 'gastos', label: 'Gastos Varios', singular: 'Gasto Vario', icon: '🛒', color: '#d97706', pastel: '#fef3c7' },
    creditos: { id: 'creditos', label: 'Créditos y Deudas', singular: 'Abono a Deuda', icon: '💳', color: '#dc2626', pastel: '#fee2e2' },
    ahorros: { id: 'ahorros', label: 'Ahorros', singular: 'Ahorro', icon: '🏦', color: '#0d9488', pastel: '#ccfbf1' },
    inversiones: { id: 'inversiones', label: 'Inversiones', singular: 'Inversión', icon: '📈', color: '#7c3aed', pastel: '#ede9fe' },
    transferencia: { id: 'transferencia', label: 'Transferencia Bancaria', singular: 'Transferencia', icon: '🔄', color: '#0284c7', pastel: '#e0f2fe' }
  };

  const SECTION_ORDER = ['ingresos', 'facturas', 'gastos', 'creditos', 'ahorros', 'inversiones'];
  // Secciones editables de presupuesto en Inicio (se elimina "creditos" como bloque duplicado porque las tarjetas y préstamos reales viven en Bancos y Tarjetas)
  const BUDGET_SECTIONS = ['ingresos', 'facturas', 'gastos', 'ahorros', 'inversiones'];
  const OUTFLOW_SECTIONS = ['facturas', 'gastos', 'creditos', 'ahorros', 'inversiones'];

  // Claves heredadas reemplazadas o retiradas para evitar duplicidad con Tarjetas/Préstamos reales
  const LEGACY_2024_CAT_KEYS = [
    'gas_ropa_jhael', 'gas_ropa_gym', 'aho_bhd', 'aho_banreservas',
    'cre_visa', 'cre_max', 'cre_bsc', 'cre_visa_gold', 'cre_prestamo'
  ];

  // Categorías exactas y cronograma mensual de referencia del Excel Control_de_Gasto_2026
  const EXCEL_CATEGORIES = {
    ingresos: [
      {
        key: 'ing_edesur_1',
        name: '1ra Quincena EDESUR',
        icon: '⚡',
        refBudget: 20000,
        monthlyBudgets: [20000, 20000, 20000, 34000, 34000, 20000, 35000, 20000, 20000, 20000, 20000, 20000]
      },
      {
        key: 'ing_edesur_2',
        name: '2da Quincena EDESUR',
        icon: '⚡',
        refBudget: 21000,
        monthlyBudgets: [21000, 21000, 21000, 35000, 35000, 21000, 35000, 21000, 21000, 21000, 21000, 21000]
      },
      {
        key: 'ing_unphu',
        name: 'Sueldo UNPHU',
        icon: '🎓',
        refBudget: 55000,
        monthlyBudgets: [55000, 55000, 55000, 60000, 60000, 58000, 62000, 46000, 55000, 55000, 55000, 42000]
      },
      { key: 'ing_aporte_luz', name: 'Aporte Luz Común', icon: '💡', refBudget: 0 },
      { key: 'ing_extra_edesur', name: 'Pago Extra EDESUR', icon: '⚡', refBudget: 0 },
      { key: 'ing_otros', name: 'Otros', icon: '💵', refBudget: 0 },
      { key: 'ing_doble_edesur', name: 'Doble EDESUR', icon: '🎁', refBudget: 55000, decOnly: true },
      { key: 'ing_prima_edesur', name: 'Prima EDESUR', icon: '🏆', refBudget: 75000, decOnly: true },
      { key: 'ing_doble_unphu', name: 'Doble UNPHU', icon: '🎁', refBudget: 55000, decOnly: true }
    ],
    facturas: [
      {
        key: 'fac_internet',
        name: 'Internet',
        icon: '🌐',
        refBudget: 1850,
        monthlyBudgets: [1850, 1850, 1850, 1850, 1850, 1850, 1850, 1900, 1850, 1850, 1850, 1850]
      },
      { key: 'fac_celular', name: 'Celular', icon: '📱', refBudget: 680 },
      { key: 'fac_luz_casa', name: 'Luz Casa', icon: '💡', refBudget: 1200 },
      { key: 'fac_luz_comun', name: 'Luz Común', icon: '🏢', refBudget: 500 },
      { key: 'fac_agua', name: 'Agua', icon: '🚿', refBudget: 290 },
      { key: 'fac_agua_tomar', name: 'Agua de Tomar', icon: '💧', refBudget: 350 },
      { key: 'fac_gas', name: 'Gas Doméstico', icon: '🔥', refBudget: 1700 },
      { key: 'fac_mant', name: 'Mantenimiento Res.', icon: '🏘️', refBudget: 1050 },
      { key: 'fac_hipoteca', name: 'Préstamo Hipotecario', icon: '🏠', refBudget: 12000 },
      {
        key: 'fac_aporte_casa',
        name: 'Aporte Casa',
        icon: '🏡',
        refBudget: 17000,
        monthlyBudgets: [17000, 17000, 17000, 18000, 17000, 17000, 19000, 17000, 18000, 17000, 17000, 17000]
      },
      {
        key: 'fac_gasolina_1',
        name: 'Gasolina 1ra Quinc.',
        icon: '⛽',
        refBudget: 3000,
        monthlyBudgets: [3000, 5000, 4000, 3000, 3000, 3000, 4000, 3000, 3000, 3000, 3000, 3000]
      },
      {
        key: 'fac_gasolina_2',
        name: 'Gasolina 2da Quinc.',
        icon: '⛽',
        refBudget: 3000,
        monthlyBudgets: [3000, 5000, 4000, 3000, 3000, 3000, 4000, 3000, 3000, 3000, 3000, 3000]
      },
      { key: 'fac_mens_jhael', name: 'Mensualidad Jhael', icon: '🎒', refBudget: 11000 },
      {
        key: 'fac_mens_ma',
        name: 'Mensualidad Ma',
        icon: '❤️',
        refBudget: 500,
        monthlyBudgets: [500, 1000, 1000, 500, 500, 500, 500, 500, 500, 500, 500, 500]
      },
      {
        key: 'fac_mens_alin',
        name: 'Mensualidad Alin',
        icon: '📚',
        refBudget: 1000,
        monthlyBudgets: [1000, 500, 500, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000]
      },
      { key: 'fac_ingles', name: 'Inglés', icon: '🗣️', refBudget: 5000 },
      { key: 'fac_seguro_ma', name: 'Seguro de Ma', icon: '🛡️', refBudget: 1600 }
    ],
    gastos: [
      {
        key: 'gas_gym',
        name: 'Gym',
        icon: '🏋️',
        refBudget: 1500,
        monthlyBudgets: [1700, 1500, 1500, 1700, 1900, 1500, 1500, 1700, 1500, 1500, 1500, 1500]
      },
      { key: 'gas_merienda', name: 'Merienda Jhael', icon: '🥪', refBudget: 3000 },
      { key: 'gas_personales', name: 'Cosas Personales', icon: '🧴', refBudget: 1300 },
      { key: 'gas_sabado', name: 'Comida Sábado', icon: '🍽️', refBudget: 1200 },
      { key: 'gas_vario', name: 'Gasto Vario', icon: '🧾', refBudget: 5000 },
      {
        key: 'gas_peluqueria',
        name: 'Peluquería',
        icon: '💈',
        refBudget: 1200,
        monthlyBudgets: [1200, 1200, 1200, 1300, 1200, 1200, 1200, 1200, 1200, 1200, 1200, 1200]
      },
      { key: 'gas_medico', name: 'Médico', icon: '🩺', refBudget: 0 },
      { key: 'gas_medicamento', name: 'Medicamento', icon: '💊', refBudget: 0 },
      { key: 'gas_cargo_td', name: 'Cargo Bancario TD', icon: '🏦', refBudget: 0 },
      { key: 'gas_interes_tc', name: 'Interés TC', icon: '💳', refBudget: 0 }
    ],
    creditos: [],
    ahorros: [
      { key: 'aho_ma', name: 'Cuenta Ma', icon: '🐷', refBudget: 5000 },
      { key: 'aho_bsc', name: 'Cuenta BSC', icon: '🏦', refBudget: 15000 },
      { key: 'aho_apap', name: 'Cuenta APAP', icon: '🏦', refBudget: 5000 },
      { key: 'aho_emergencias', name: 'Emergencias', icon: '🛟', refBudget: 0 },
      { key: 'aho_efectivo', name: 'Efectivo', icon: '💵', refBudget: 0 }
    ],
    inversiones: [
      { key: 'inv_dolares', name: 'Dólares', icon: '💲', refBudget: 0 },
      { key: 'inv_acciones', name: 'Acciones', icon: '📈', refBudget: 0 },
      { key: 'inv_terrenos', name: 'Terrenos', icon: '🌍', refBudget: 0 }
    ]
  };

  const ICON_GROUPS = [
    {
      label: 'Hogar y Servicios',
      icons: ['🏠', '🏡', '🏢', '🏘️', '💡', '🔌', '⚡', '💧', '🚿', '🔥', '🌐', '📱', '☎️', '📺', '🛠️', '🧹', '🛋️', '🔑']
    },
    {
      label: 'Comida y Compras',
      icons: ['🍽️', '🛒', '🥪', '🍕', '🍔', '🥗', '☕', '🍦', '🎂', '🍎', '🥩', '🛍️', '👕', '👟', '👗', '🎒', '🧴', '🎁']
    },
    {
      label: 'Transporte y Salud',
      icons: ['🚗', '⛽', '🚌', '🚕', '🛠️', '🛞', '🅿️', '🛣️', '🩺', '🏥', '💊', '🦷', '👓', '🏋️', '💈', '🧘', '🛡️', '❤️']
    },
    {
      label: 'Familia y Educación',
      icons: ['🎓', '📚', '🗣️', '✏️', '💻', '🖥️', '🖨️', '👨‍👩‍👦', '👶', '🐾', '🎉', '🎬', '🎭', '🎮', '🎵', '⚽', '🏖️', '✈️']
    },
    {
      label: 'Ingresos, Bancos y Deudas',
      icons: ['💼', '💵', '💰', '🪙', '🏦', '💳', '📄', '🧾', '📊', '📈', '📉', '💲', '💱', '🐷', '🛟', '🌍', '🏗️', '🏆']
    }
  ];

  const CATEGORY_ICONS = ICON_GROUPS.flatMap((g) => g.icons);

  function uid(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  // Genera un sello de tiempo monótono superior a cualquier sello previo (inmune a diferencias de fecha/reloj entre PC y Celular)
  function nextTimestamp(...prevIsos) {
    let maxMs = Date.now();
    for (const iso of prevIsos) {
      if (iso) {
        const parsed = Date.parse(iso);
        if (Number.isFinite(parsed) && parsed >= maxMs) {
          maxMs = parsed + 1000;
        }
      }
    }
    return new Date(maxMs).toISOString();
  }

  function round2(num) {
    const n = Number(num);
    if (!Number.isFinite(n)) return 0;
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  function formatMoney(amount, currency = 'RD$', masked = false) {
    if (masked) return `${currency ? currency + ' ' : ''}••••••`;
    const val = round2(amount);
    const formatted = new Intl.NumberFormat('es-DO', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(Math.abs(val));
    const prefix = currency ? `${currency} ` : '';
    return val < 0 ? `-${prefix}${formatted}` : `${prefix}${formatted}`;
  }

  // ID determinista para categorías base del Excel para que PC y Celular nunca dupliquen categorías al fusionar
  function deterministicCatId(year, month, key) {
    return `cat_${year}_${month}_${key}`;
  }

  function getExcelRefBudget(item, monthIndex = 0) {
    if (Array.isArray(item.monthlyBudgets) && item.monthlyBudgets[monthIndex] !== undefined) {
      return Number(item.monthlyBudgets[monthIndex]) || 0;
    }
    return Number(item.refBudget) || 0;
  }

  function buildMonthSectionsFromExcel(year, monthIndex = 0, useRefBudgets = false, deletedIds = {}) {
    const nowIso = new Date().toISOString();
    const res = {
      ingresos: [],
      facturas: [],
      gastos: [],
      creditos: [],
      ahorros: [],
      inversiones: []
    };
    for (const sec of SECTION_ORDER) {
      const meta = SECTION_META[sec];
      for (const item of EXCEL_CATEGORIES[sec] || []) {
        if (item.decOnly && monthIndex !== 11) continue;
        const detId = deterministicCatId(year, monthIndex, item.key);
        if (deletedIds && deletedIds[detId]) continue;
        res[sec].push({
          id: detId,
          name: item.name,
          icon: item.icon,
          color: meta.color,
          pastel: meta.pastel,
          budget: useRefBudgets ? getExcelRefBudget(item, monthIndex) : 0,
          notes: '',
          updatedAt: nowIso
        });
      }
    }
    return res;
  }

  function createYearWithExcelCategories(year, useRefBudgets = false, deletedIds = {}) {
    const yr = {};
    for (let m = 0; m < 12; m++) {
      yr[m] = buildMonthSectionsFromExcel(year, m, useRefBudgets, deletedIds);
    }
    return yr;
  }

  function createBlankState() {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    return {
      version: 6,
      updatedAt: now.toISOString(),
      deviceId: uid('dev'),
      profile: {
        name: '',
        email: ''
      },
      years: [currentYear],
      // Mapa de tombstones { [entityId]: isoDeletedTimestamp } para propagar borrados a Google Sheets y otros dispositivos
      deletedIds: {},
      settings: {
        primaryCurrency: 'RD$',
        secondaryCurrency: 'US$',
        exchangeRate: 60.0,
        selectedYear: currentYear,
        selectedMonth: currentMonth,
        theme: 'light',
        hideBalance: false,
        notifications: true,
        alertThresholdPct: 85,
        distributionRule: {
          basicos: 65,
          personales: 15,
          ahorro: 20
        },
        walletGroups: []
      },
      budgetsByYear: {
        [currentYear]: createYearWithExcelCategories(currentYear, false, {})
      },
      accounts: [],
      debts: [],
      goals: [],
      transactions: [],
      syncMeta: {
        lastSyncedAt: null,
        pendingChanges: false,
        lastSyncAction: null
      }
    };
  }

  class Store {
    constructor() {
      this.listeners = new Set();
      this.state = this.load();
      this.recalculateAllBalances();
    }

    load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return createBlankState();
        const parsed = JSON.parse(raw);
        return this.migrateState(parsed);
      } catch {
        return createBlankState();
      }
    }

    migrateState(parsed) {
      const blank = createBlankState();
      const currentYear = new Date().getFullYear();
      const prevVer = Number(parsed.version) || 0;
      const isUpgradingTo2026 = prevVer < 5;
      const isRemovingDuplicateCreditCats = prevVer < 6;
      const deletedIds = parsed.deletedIds && typeof parsed.deletedIds === 'object' ? { ...parsed.deletedIds } : {};

      const merged = {
        ...blank,
        ...parsed,
        version: 6,
        deletedIds,
        profile: { ...blank.profile, ...(parsed.profile || {}) },
        settings: {
          ...blank.settings,
          ...(parsed.settings || {}),
          distributionRule: {
            ...blank.settings.distributionRule,
            ...(parsed.settings?.distributionRule || {})
          },
          walletGroups: Array.isArray(parsed.settings?.walletGroups)
            ? parsed.settings.walletGroups.filter((g) => g && g.id && g.name)
            : []
        },
        accounts: (Array.isArray(parsed.accounts) ? parsed.accounts : [])
          .filter((a) => a && a.id && !deletedIds[a.id])
          .map((a) => ({
            ...a,
            initialBalance: a.initialBalance !== undefined ? round2(a.initialBalance) : round2(a.balance || 0),
            balance: round2(a.balance || 0),
            updatedAt: a.updatedAt || blank.updatedAt
          })),
        debts: Array.isArray(parsed.debts) ? parsed.debts.filter((d) => d && d.id && !deletedIds[d.id]) : [],
        goals: (Array.isArray(parsed.goals) ? parsed.goals : [])
          .filter((g) => g && g.id && !deletedIds[g.id])
          .map((g) => ({
            ...g,
            initialAmount: g.initialAmount !== undefined ? round2(g.initialAmount) : round2(g.currentAmount || 0),
            currentAmount: round2(g.currentAmount || 0),
            updatedAt: g.updatedAt || blank.updatedAt
          })),
        transactions: (Array.isArray(parsed.transactions) ? parsed.transactions : [])
          .filter((t) => t && t.id && !deletedIds[t.id])
          .map((t) => ({
            ...t,
            updatedAt: t.updatedAt || t.createdAt || blank.updatedAt
          }))
      };

      // 1. Limpiar años anteriores vacíos, pero conservar SIEMPRE cualquier año que tenga transacciones
      const validYears = new Set([currentYear]);
      if (Array.isArray(parsed.years)) {
        parsed.years
          .filter((y) => Number(y) >= currentYear && !deletedIds[`year_${y}`])
          .forEach((y) => validYears.add(Number(y)));
      }
      merged.transactions.forEach((t) => {
        const ty = Number(t.year);
        if (ty >= 2000 && ty <= 2150 && !deletedIds[`year_${ty}`]) {
          validYears.add(ty);
        }
      });
      Object.keys(merged.budgetsByYear || {}).forEach((y) => {
        const yn = Number(y);
        if (deletedIds[`year_${yn}`]) {
          delete merged.budgetsByYear[y];
          return;
        }
        if (yn < currentYear) {
          const hasTx = merged.transactions.some((t) => Number(t.year) === yn);
          if (!hasTx) delete merged.budgetsByYear[y];
          else validYears.add(yn);
        } else {
          validYears.add(yn);
        }
      });
      merged.years = Array.from(validYears).sort((a, b) => a - b);
      if (!merged.years.includes(Number(merged.settings.selectedYear))) {
        merged.settings.selectedYear = merged.years[0] || currentYear;
      }

      // 2. Unificar tarjetas/deudas duplicadas en una sola tarjeta con saldos iniciales RD$ y US$
      const unifiedDebtsMap = new Map();
      for (const d of merged.debts) {
        const key = String(d.name || '').trim().toLowerCase();
        if (!key) continue;

        const initRD = d.initialBalanceRD !== undefined
          ? round2(d.initialBalanceRD)
          : (d.balanceRD !== undefined ? round2(d.balanceRD) : (d.currency !== 'US$' ? round2(d.balance || 0) : 0));
        const initUS = d.initialBalanceUS !== undefined
          ? round2(d.initialBalanceUS)
          : (d.balanceUS !== undefined ? round2(d.balanceUS) : (d.currency === 'US$' ? round2(d.balance || 0) : 0));
        const limRD = d.limitRD !== undefined ? round2(d.limitRD) : (d.currency !== 'US$' ? round2(d.limit || 0) : 0);
        const limUS = d.limitUS !== undefined ? round2(d.limitUS) : (d.currency === 'US$' ? round2(d.limit || 0) : 0);

        if (unifiedDebtsMap.has(key)) {
          const ex = unifiedDebtsMap.get(key);
          const dIsNewer = String(d.updatedAt || '') >= String(ex.updatedAt || '');
          // Si una ficha traía solo RD$ y la otra solo US$, combinarlas; si ambas traían la misma moneda (ej. creadas en 2 equipos), tomar la más reciente sin duplicar la deuda
          if (ex.initialBalanceRD === 0 && initRD > 0) ex.initialBalanceRD = initRD;
          else if (ex.initialBalanceRD > 0 && initRD > 0 && dIsNewer) ex.initialBalanceRD = initRD;

          if (ex.initialBalanceUS === 0 && initUS > 0) ex.initialBalanceUS = initUS;
          else if (ex.initialBalanceUS > 0 && initUS > 0 && dIsNewer) ex.initialBalanceUS = initUS;

          ex.limitRD = Math.max(ex.limitRD, limRD);
          ex.limitUS = Math.max(ex.limitUS, limUS);
          if (dIsNewer && d.updatedAt) ex.updatedAt = d.updatedAt;
          merged.transactions.forEach((tx) => {
            if (tx.paymentSourceId === d.id) tx.paymentSourceId = ex.id;
            if (tx.targetId === d.id) tx.targetId = ex.id;
          });
        } else {
          unifiedDebtsMap.set(key, {
            id: d.id || uid('debt'),
            name: String(d.name).trim(),
            type: d.type || 'card',
            initialBalanceRD: initRD,
            balanceRD: initRD,
            limitRD: limRD,
            initialBalanceUS: initUS,
            balanceUS: initUS,
            limitUS: limUS,
            cutoffDay: d.cutoffDay || '',
            dueDay: d.dueDay || '',
            updatedAt: d.updatedAt || blank.updatedAt
          });
        }
      }
      merged.debts = Array.from(unifiedDebtsMap.values());

      // 3. Asegurar categorías base del Excel 2026 y eliminar categorías duplicadas de Créditos y Deudas
      for (const yr of merged.years) {
        if (!merged.budgetsByYear[yr]) {
          merged.budgetsByYear[yr] = createYearWithExcelCategories(yr, false, deletedIds);
        } else {
          for (let m = 0; m < 12; m++) {
            if (!merged.budgetsByYear[yr][m]) {
              merged.budgetsByYear[yr][m] = buildMonthSectionsFromExcel(yr, m, false, deletedIds);
            } else {
              for (const sec of SECTION_ORDER) {
                if (sec === 'creditos' && isRemovingDuplicateCreditCats) {
                  (merged.budgetsByYear[yr][m].creditos || []).forEach((c) => {
                    if (c && c.id) deletedIds[c.id] = blank.updatedAt;
                  });
                  merged.budgetsByYear[yr][m].creditos = [];
                  continue;
                }
                let list = (merged.budgetsByYear[yr][m][sec] || []).filter(
                  (c) => c && c.id && !deletedIds[c.id]
                );

                // Al actualizar al Excel 2026: retirar categorías obsoletas de 2024 sin uso y agregar las nuevas de 2026
                if (isUpgradingTo2026) {
                  list = list.filter((c) => {
                    const isLegacyId = LEGACY_2024_CAT_KEYS.some((lk) => c.id === deterministicCatId(yr, m, lk));
                    if (!isLegacyId) return true;
                    const used =
                      (Number(c.budget) || 0) > 0 ||
                      merged.transactions.some(
                        (t) =>
                          Number(t.year) === Number(yr) &&
                          Number(t.month) === m &&
                          (t.categoryId === c.id || String(t.categoryName || '').toLowerCase() === c.name.toLowerCase())
                      );
                    if (!used) deletedIds[c.id] = blank.updatedAt;
                    return used;
                  });

                  for (const excelCat of EXCEL_CATEGORIES[sec] || []) {
                    if (excelCat.decOnly && m !== 11) continue;
                    const detId = deterministicCatId(yr, m, excelCat.key);
                    if (deletedIds[detId]) continue;
                    const already = list.some(
                      (c) => c.id === detId || String(c.name || '').toLowerCase() === excelCat.name.toLowerCase()
                    );
                    if (!already) {
                      list.push({
                        id: detId,
                        name: excelCat.name,
                        icon: excelCat.icon,
                        color: SECTION_META[sec].color,
                        pastel: SECTION_META[sec].pastel,
                        budget: 0,
                        notes: '',
                        updatedAt: blank.updatedAt
                      });
                    }
                  }
                }

                merged.budgetsByYear[yr][m][sec] = list;
              }
            }
          }
        }
      }

      return merged;
    }

    /**
     * LIBRO MAYOR DETERMINISTA:
     * Recalcula todos los saldos actuales de bancos, tarjetas/préstamos y metas desde sus saldos base + transacciones activas.
     * Garantiza 0% de error o desfase al borrar o editar movimientos desde PC o Celular.
     */
    recalculateAllBalances() {
      const deleted = this.state.deletedIds || {};

      for (const acc of this.state.accounts) {
        if (acc.initialBalance === undefined) acc.initialBalance = round2(acc.balance || 0);
        acc.balance = round2(acc.initialBalance);
        acc._netTx = 0;
      }

      for (const d of this.state.debts) {
        if (d.initialBalanceRD === undefined) d.initialBalanceRD = round2(d.balanceRD || 0);
        if (d.initialBalanceUS === undefined) d.initialBalanceUS = round2(d.balanceUS || 0);
        d.rawBalanceRD = round2(d.initialBalanceRD);
        d.rawBalanceUS = round2(d.initialBalanceUS);
        d._netTxRD = 0;
        d._netTxUS = 0;
      }

      for (const g of this.state.goals) {
        if (g.initialAmount === undefined) g.initialAmount = round2(g.currentAmount || 0);
        g.currentAmount = round2(g.initialAmount);
      }

      const resolveAccountOrDebt = (id, fallbackName, preferDebt = false) => {
        if (id) {
          if (preferDebt) {
            const debtById = this.state.debts.find((d) => d.id === id);
            if (debtById) return { kind: 'debt', entity: debtById };
            const accById = this.state.accounts.find((a) => a.id === id);
            if (accById) return { kind: 'account', entity: accById };
          } else {
            const accById = this.state.accounts.find((a) => a.id === id);
            if (accById) return { kind: 'account', entity: accById };
            const debtById = this.state.debts.find((d) => d.id === id);
            if (debtById) return { kind: 'debt', entity: debtById };
          }
          // Si fue borrado explícitamente, no reasignar por nombre
          if (deleted[id]) return null;
        }
        const cleanFallback = String(fallbackName || '').trim().toLowerCase();
        if (!cleanFallback || !id) return null;
        if (preferDebt) {
          const debtByName = this.state.debts.find((d) => d.name.trim().toLowerCase() === cleanFallback);
          if (debtByName) return { kind: 'debt', entity: debtByName };
          const accByName = this.state.accounts.find((a) => a.name.trim().toLowerCase() === cleanFallback);
          if (accByName) return { kind: 'account', entity: accByName };
        } else {
          const accByName = this.state.accounts.find((a) => a.name.trim().toLowerCase() === cleanFallback);
          if (accByName) return { kind: 'account', entity: accByName };
          const debtByName = this.state.debts.find((d) => d.name.trim().toLowerCase() === cleanFallback);
          if (debtByName) return { kind: 'debt', entity: debtByName };
        }
        return null;
      };

      // Aplicar transacciones en orden cronológico (más antigua a más reciente)
      const chronological = [...this.state.transactions].reverse();
      for (const tx of chronological) {
        const amt = round2(tx.amount);
        if (amt <= 0) continue;
        const txCurr = tx.currency || 'RD$';

        // 1. Origen (Cuenta de Banco o Tarjeta de Crédito)
        if (tx.paymentSourceId) {
          const srcMatch = resolveAccountOrDebt(tx.paymentSourceId, tx.paymentSourceName, false);
          if (srcMatch) {
            tx.paymentSourceId = srcMatch.entity.id;
            tx.paymentSourceName = srcMatch.entity.name;
            if (srcMatch.kind === 'account') {
              const acc = srcMatch.entity;
              const delta = this.convertAmount(amt, txCurr, acc.currency);
              if (tx.section === 'ingresos') {
                acc.balance = round2(acc.balance + delta);
                acc._netTx = round2(acc._netTx + delta);
              } else {
                // Cualquier gasto, factura, pago de tarjeta, ahorro o transferencia RESTA de la cuenta bancaria
                acc.balance = round2(acc.balance - delta);
                acc._netTx = round2(acc._netTx - delta);
              }
            } else if (srcMatch.kind === 'debt' && tx.section !== 'ingresos') {
              // Cualquier gasto o cargo pagado con Tarjeta de Crédito INCREMENTA la deuda de la tarjeta
              const card = srcMatch.entity;
              if (txCurr === 'US$') {
                card.rawBalanceUS = round2(card.rawBalanceUS + amt);
                card._netTxUS = round2(card._netTxUS + amt);
              } else {
                card.rawBalanceRD = round2(card.rawBalanceRD + amt);
                card._netTxRD = round2(card._netTxRD + amt);
              }
            }
          } else if (deleted[tx.paymentSourceId]) {
            tx.paymentSourceName = '';
          }
        } else {
          tx.paymentSourceName = '';
        }

        // 2. Destino (Tarjeta/Préstamo abonado o Cuenta receptora)
        if (tx.targetId) {
          const preferDebt = tx.section === 'creditos';
          const tgtMatch = resolveAccountOrDebt(tx.targetId, tx.targetName, preferDebt);
          if (tgtMatch) {
            tx.targetId = tgtMatch.entity.id;
            tx.targetName = tgtMatch.entity.name;
            if (tx.section === 'creditos' && tgtMatch.kind === 'debt') {
              // El pago a una tarjeta/préstamo RESTA de la deuda de esa tarjeta/préstamo
              const targetDebt = tgtMatch.entity;
              const debtCurr = tx.debtCurrency || txCurr;
              const deltaDebt = this.convertAmount(amt, txCurr, debtCurr);
              if (debtCurr === 'US$') {
                targetDebt.rawBalanceUS = round2(targetDebt.rawBalanceUS - deltaDebt);
                targetDebt._netTxUS = round2(targetDebt._netTxUS - deltaDebt);
              } else {
                targetDebt.rawBalanceRD = round2(targetDebt.rawBalanceRD - deltaDebt);
                targetDebt._netTxRD = round2(targetDebt._netTxRD - deltaDebt);
              }
            } else if (
              (tx.section === 'ahorros' || tx.section === 'inversiones' || tx.section === 'transferencia') &&
              tgtMatch.kind === 'account'
            ) {
              const destAcc = tgtMatch.entity;
              if (destAcc.id !== tx.paymentSourceId) {
                const delta = this.convertAmount(amt, txCurr, destAcc.currency);
                destAcc.balance = round2(destAcc.balance + delta);
                destAcc._netTx = round2(destAcc._netTx + delta);
              }
            }
          } else if (deleted[tx.targetId]) {
            tx.targetName = '';
          }
        } else {
          tx.targetName = '';
        }

        // 3. Vínculo con Metas Financieras
        if (tx.goalId) {
          const goal = this.state.goals.find((g) => g.id === tx.goalId);
          if (goal) {
            const deltaGoal = this.convertAmount(amt, txCurr, this.state.settings.primaryCurrency);
            goal.currentAmount = round2(goal.currentAmount + deltaGoal);
          }
        }
      }

      for (const acc of this.state.accounts) {
        acc.rawNetTx = round2(acc._netTx || 0);
        delete acc._netTx;
      }

      for (const d of this.state.debts) {
        d.rawNetTxRD = round2(d._netTxRD || 0);
        d.rawNetTxUS = round2(d._netTxUS || 0);
        d.balanceRD = round2(Math.max(0, d.rawBalanceRD));
        d.balanceUS = round2(Math.max(0, d.rawBalanceUS));
        delete d._netTxRD;
        delete d._netTxUS;
        delete d.rawBalanceRD;
        delete d.rawBalanceUS;
      }
    }

    recordDeletion(entityId, prevItemTs = '') {
      if (!entityId) return;
      if (!this.state.deletedIds) this.state.deletedIds = {};
      const existingDelTs = this.state.deletedIds[entityId] || '';
      this.state.deletedIds[entityId] = nextTimestamp(prevItemTs, existingDelTs, this.state.updatedAt);
    }

    save(markPendingSync = true, actionType = 'update') {
      this.recalculateAllBalances();
      if (markPendingSync) {
        this.state.updatedAt = nextTimestamp(this.state.updatedAt);
        this.state.syncMeta = {
          ...this.state.syncMeta,
          pendingChanges: true,
          lastSyncAction: actionType
        };
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch (e) {
        console.error(e);
      }
      this.notify();
    }

    subscribe(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    notify() {
      for (const fn of this.listeners) {
        try { fn(this.state); } catch (e) { console.error(e); }
      }
    }

    // ==================== GESTIÓN DINÁMICA DE AÑOS ====================

    ensureYear(year) {
      const y = Number(year);
      if (this.state.deletedIds) delete this.state.deletedIds[`year_${y}`];
      if (!this.state.years.includes(y)) {
        this.state.years.push(y);
        this.state.years.sort((a, b) => a - b);
      }
      if (!this.state.budgetsByYear[y]) {
        this.state.budgetsByYear[y] = createYearWithExcelCategories(y, false, this.state.deletedIds);
      }
      for (let m = 0; m < 12; m++) {
        if (!this.state.budgetsByYear[y][m]) {
          this.state.budgetsByYear[y][m] = buildMonthSectionsFromExcel(y, m, false, this.state.deletedIds);
        }
        for (const sec of SECTION_ORDER) {
          if (!Array.isArray(this.state.budgetsByYear[y][m][sec])) {
            this.state.budgetsByYear[y][m][sec] = [];
          }
        }
      }
    }

    createYear(newYear, copyFromYear = null) {
      const y = Number(newYear);
      if (!y || y < 2000 || y > 2150) return false;
      this.ensureYear(y);
      const nowIso = new Date().toISOString();

      if (copyFromYear && this.state.budgetsByYear[copyFromYear]) {
        for (let m = 0; m < 12; m++) {
          const srcMonth = this.state.budgetsByYear[copyFromYear][m];
          if (!srcMonth) continue;
          const cloned = {};
          for (const sec of SECTION_ORDER) {
            cloned[sec] = (srcMonth[sec] || []).map((item) => ({
              ...item,
              id: uid('cat'),
              budget: Number(item.budget) || 0,
              updatedAt: nowIso
            }));
          }
          this.state.budgetsByYear[y][m] = cloned;
        }
      }
      this.state.settings.selectedYear = y;
      this.save(true, 'create');
      return true;
    }

    deleteYear(yearToDelete) {
      const y = Number(yearToDelete);
      if (this.state.years.length <= 1) return false;
      this.recordDeletion(`year_${y}`);
      this.state.transactions
        .filter((t) => Number(t.year) === y)
        .forEach((t) => this.recordDeletion(t.id));
      this.state.years = this.state.years.filter((yr) => yr !== y);
      delete this.state.budgetsByYear[y];
      this.state.transactions = this.state.transactions.filter((t) => Number(t.year) !== y);
      if (Number(this.state.settings.selectedYear) === y) {
        this.state.settings.selectedYear = this.state.years[0];
      }
      this.save(true, 'delete');
      return true;
    }

    setPeriod(year, month) {
      const y = Number(year);
      const m = Number(month);
      this.ensureYear(y);
      this.state.settings.selectedYear = y;
      this.state.settings.selectedMonth = m;
      this.save(false);
    }

    updateProfile(partial) {
      this.state.profile = { ...this.state.profile, ...partial };
      this.save(true);
    }

    updateSettings(partial) {
      this.state.settings = {
        ...this.state.settings,
        ...partial,
        distributionRule: {
          ...this.state.settings.distributionRule,
          ...(partial.distributionRule || {})
        }
      };
      this.save(true);
    }

    addWalletGroup({ name, icon = '📁', kind = 'account' }) {
      const cleanName = String(name || '').trim();
      if (!cleanName) return null;
      const groups = Array.isArray(this.state.settings.walletGroups) ? [...this.state.settings.walletGroups] : [];
      const grp = {
        id: uid('wgrp'),
        name: cleanName,
        icon: icon || '📁',
        kind: kind === 'debt' ? 'debt' : 'account'
      };
      groups.push(grp);
      this.updateSettings({ walletGroups: groups });
      return grp;
    }

    deleteWalletGroup(groupId) {
      const groups = (this.state.settings.walletGroups || []).filter((g) => g.id !== groupId);
      this.state.accounts.forEach((a) => {
        if (a.groupId === groupId) {
          a.groupId = '';
          a.updatedAt = nextTimestamp(a.updatedAt, this.state.updatedAt);
        }
      });
      this.state.debts.forEach((d) => {
        if (d.groupId === groupId) {
          d.groupId = '';
          d.updatedAt = nextTimestamp(d.updatedAt, this.state.updatedAt);
        }
      });
      this.updateSettings({ walletGroups: groups });
    }

    loadExcelCategoriesForMonth(year, month, applyRefAmounts = false) {
      this.ensureYear(year);
      const mIdx = Number(month);
      const nowIso = new Date().toISOString();
      const monthObj = this.state.budgetsByYear[year][mIdx];
      for (const sec of SECTION_ORDER) {
        const list = monthObj[sec];
        for (const excelCat of EXCEL_CATEGORIES[sec] || []) {
          if (excelCat.decOnly && mIdx !== 11) continue;
          const detId = deterministicCatId(year, mIdx, excelCat.key);
          if (this.state.deletedIds) delete this.state.deletedIds[detId];
          const refVal = getExcelRefBudget(excelCat, mIdx);
          const existing = list.find((c) => c.name.toLowerCase() === excelCat.name.toLowerCase());
          if (existing) {
            if (applyRefAmounts) {
              existing.budget = refVal;
              existing.updatedAt = nowIso;
            }
          } else {
            list.push({
              id: detId,
              name: excelCat.name,
              icon: excelCat.icon,
              color: SECTION_META[sec].color,
              pastel: SECTION_META[sec].pastel,
              budget: applyRefAmounts ? refVal : 0,
              notes: '',
              updatedAt: nowIso
            });
          }
        }
      }
      this.save(true);
    }

    loadExcelCategoriesForYear(year, applyRefAmounts = true) {
      this.ensureYear(year);
      for (let m = 0; m < 12; m++) {
        this.loadExcelCategoriesForMonth(year, m, applyRefAmounts);
      }
    }

    // ==================== PRESUPUESTO ====================

    addBudgetItem(year, month, section, { name, icon, budget = 0, notes = '' }) {
      this.ensureYear(year);
      const cleanName = String(name || '').trim();
      if (!cleanName) return null;
      const nowIso = new Date().toISOString();

      const list = this.state.budgetsByYear[year][month][section];
      const existing = list.find((i) => i.name.toLowerCase() === cleanName.toLowerCase());
      if (existing) {
        existing.budget = Math.max(0, round2(budget));
        if (icon) existing.icon = icon;
        if (notes !== undefined) existing.notes = String(notes || '').trim();
        existing.updatedAt = nowIso;
        this.save(true, 'create');
        return existing;
      }

      const meta = SECTION_META[section] || SECTION_META.gastos;
      const item = {
        id: uid('cat'),
        name: cleanName,
        icon: icon || meta.icon,
        color: meta.color,
        pastel: meta.pastel,
        budget: Math.max(0, round2(budget)),
        notes: String(notes || '').trim(),
        updatedAt: nowIso
      };
      list.push(item);
      this.save(true, 'create');
      return item;
    }

    updateBudgetItem(year, month, section, itemId, updates) {
      this.ensureYear(year);
      const list = this.state.budgetsByYear[year][month][section];
      const item = list.find((i) => i.id === itemId);
      if (!item) return;

      const oldName = item.name;
      if (updates.name !== undefined && String(updates.name).trim()) item.name = String(updates.name).trim();
      if (updates.budget !== undefined) item.budget = Math.max(0, round2(updates.budget));
      if (updates.icon !== undefined) item.icon = updates.icon;
      if (updates.notes !== undefined) item.notes = String(updates.notes || '').trim();
      item.updatedAt = nextTimestamp(item.updatedAt, this.state.updatedAt);

      if (oldName !== item.name) {
        for (const tx of this.state.transactions) {
          if (tx.categoryId === item.id || (tx.section === section && tx.categoryName === oldName)) {
            tx.categoryName = item.name;
            tx.updatedAt = item.updatedAt;
          }
        }
      }
      this.save(true, 'update');
    }

    deleteBudgetItem(year, month, section, itemId, allMonths = false) {
      this.ensureYear(year);
      const target = (this.state.budgetsByYear[year]?.[month]?.[section] || []).find((i) => i.id === itemId);
      const targetNameLow = target ? target.name.trim().toLowerCase() : '';

      if (allMonths && targetNameLow) {
        for (let m = 0; m < 12; m++) {
          const list = this.state.budgetsByYear[year][m][section] || [];
          const matches = list.filter((i) => i.id === itemId || i.name.trim().toLowerCase() === targetNameLow);
          matches.forEach((mItem) => this.recordDeletion(mItem.id, mItem.updatedAt));
          this.state.budgetsByYear[year][m][section] = list.filter(
            (i) => i.id !== itemId && i.name.trim().toLowerCase() !== targetNameLow
          );
        }
      } else {
        this.recordDeletion(itemId, target?.updatedAt);
        this.state.budgetsByYear[year][month][section] =
          (this.state.budgetsByYear[year][month][section] || []).filter((i) => i.id !== itemId);
      }
      this.save(true, 'delete');
    }

    copyMonthBudget({ fromYear, fromMonth, toYear, targetMonths, includeExtraBonus = false, extraItems = [] }) {
      this.ensureYear(fromYear);
      this.ensureYear(toYear);
      const nowIso = new Date().toISOString();
      const source = this.state.budgetsByYear[fromYear][fromMonth];

      for (const m of targetMonths) {
        if (fromYear === toYear && Number(m) === Number(fromMonth)) continue;
        // Marcar categorías reemplazadas como eliminadas para sincronización limpia
        for (const sec of SECTION_ORDER) {
          (this.state.budgetsByYear[toYear][m][sec] || []).forEach((old) => this.recordDeletion(old.id));
        }
        const cloned = {};
        for (const sec of SECTION_ORDER) {
          cloned[sec] = (source[sec] || []).map((item) => ({
            ...item,
            id: uid('cat'),
            budget: Number(item.budget) || 0,
            updatedAt: nowIso
          }));
        }
        if (includeExtraBonus && Number(m) === 11 && extraItems.length > 0) {
          for (const extra of extraItems) {
            if (extra.name && Number(extra.budget) > 0) {
              cloned.ingresos.push({
                id: uid('cat'),
                name: extra.name.trim(),
                icon: '🎁',
                color: '#059669',
                pastel: '#d1fae5',
                budget: Number(extra.budget) || 0,
                notes: 'Ingreso extraordinario diciembre',
                updatedAt: nowIso
              });
            }
          }
        }
        this.state.budgetsByYear[toYear][m] = cloned;
      }
      this.save(true, 'update');
    }

    // ==================== CUENTAS BANCARIAS Y TARJETAS DOBLE MONEDA ====================

    addAccount({ name, type = 'bank', currency = 'RD$', balance = 0, groupId = '' }) {
      const cleanName = String(name || '').trim();
      if (!cleanName) return null;
      const nowIso = new Date().toISOString();
      const bal = round2(balance);
      const acc = {
        id: uid('acc'),
        name: cleanName,
        type,
        currency,
        initialBalance: bal,
        balance: bal,
        groupId: groupId || '',
        updatedAt: nowIso
      };
      this.state.accounts.push(acc);
      this.save(true, 'create');
      return acc;
    }

    updateAccount(accountId, updates) {
      const acc = this.state.accounts.find((a) => a.id === accountId);
      if (!acc) return;
      this.recalculateAllBalances();
      if (updates.name !== undefined && String(updates.name).trim()) acc.name = String(updates.name).trim();
      if (updates.type !== undefined) acc.type = updates.type;
      if (updates.currency !== undefined) acc.currency = updates.currency;
      if (updates.groupId !== undefined) acc.groupId = updates.groupId || '';
      if (updates.balance !== undefined) {
        const desired = round2(updates.balance);
        const netTxDelta = acc.rawNetTx !== undefined ? round2(acc.rawNetTx) : round2(acc.balance - (acc.initialBalance || 0));
        acc.initialBalance = round2(desired - netTxDelta);
      }
      acc.updatedAt = nextTimestamp(acc.updatedAt, this.state.updatedAt);
      this.save(true, 'update');
    }

    deleteAccount(accountId) {
      const target = this.state.accounts.find((a) => a.id === accountId);
      this.recordDeletion(accountId, target?.updatedAt);
      // Desvincular transacciones huérfanas para que no fallen referencias
      this.state.transactions.forEach((tx) => {
        if (tx.paymentSourceId === accountId) {
          tx.paymentSourceId = '';
          tx.paymentSourceName = '';
          tx.updatedAt = nextTimestamp(tx.updatedAt, this.state.updatedAt);
        }
        if (tx.targetId === accountId) {
          tx.targetId = '';
          tx.targetName = '';
          tx.updatedAt = nextTimestamp(tx.updatedAt, this.state.updatedAt);
        }
      });
      this.state.accounts = this.state.accounts.filter((a) => a.id !== accountId);
      this.save(true, 'delete');
    }

    addDebt({
      name,
      type = 'card',
      balanceRD = 0,
      limitRD = 0,
      balanceUS = 0,
      limitUS = 0,
      cutoffDay = '',
      dueDay = '',
      groupId = ''
    }) {
      const cleanName = String(name || '').trim();
      if (!cleanName) return null;
      const nowIso = new Date().toISOString();

      const existing = this.state.debts.find(
        (d) => d.name.toLowerCase() === cleanName.toLowerCase()
      );
      if (existing) {
        this.recalculateAllBalances();
        if (Number(balanceRD) > 0) {
          const netRD = existing.rawNetTxRD !== undefined ? round2(existing.rawNetTxRD) : round2(existing.balanceRD - (existing.initialBalanceRD || 0));
          existing.initialBalanceRD = round2(Number(balanceRD) - netRD);
        }
        if (Number(balanceUS) > 0) {
          const netUS = existing.rawNetTxUS !== undefined ? round2(existing.rawNetTxUS) : round2(existing.balanceUS - (existing.initialBalanceUS || 0));
          existing.initialBalanceUS = round2(Number(balanceUS) - netUS);
        }
        if (Number(limitRD) > 0) existing.limitRD = round2(limitRD);
        if (Number(limitUS) > 0) existing.limitUS = round2(limitUS);
        if (cutoffDay) existing.cutoffDay = Number(cutoffDay);
        if (dueDay) existing.dueDay = Number(dueDay);
        if (groupId !== undefined && groupId) existing.groupId = groupId;
        existing.type = type || existing.type;
        existing.updatedAt = nowIso;
        this.save(true, 'update');
        return existing;
      }

      const initRD = Math.max(0, round2(balanceRD));
      const initUS = Math.max(0, round2(balanceUS));
      const debt = {
        id: uid('debt'),
        name: cleanName,
        type,
        initialBalanceRD: initRD,
        balanceRD: initRD,
        limitRD: Math.max(0, round2(limitRD)),
        initialBalanceUS: initUS,
        balanceUS: initUS,
        limitUS: Math.max(0, round2(limitUS)),
        cutoffDay: cutoffDay ? Number(cutoffDay) : '',
        dueDay: dueDay ? Number(dueDay) : '',
        groupId: groupId || '',
        updatedAt: nowIso
      };
      this.state.debts.push(debt);
      this.save(true, 'create');
      return debt;
    }

    updateDebt(debtId, updates) {
      const d = this.state.debts.find((x) => x.id === debtId);
      if (!d) return;
      this.recalculateAllBalances();
      if (updates.name !== undefined && String(updates.name).trim()) d.name = String(updates.name).trim();
      if (updates.type !== undefined) d.type = updates.type;
      if (updates.balanceRD !== undefined) {
        const desiredRD = Math.max(0, round2(updates.balanceRD));
        const netRD = d.rawNetTxRD !== undefined ? round2(d.rawNetTxRD) : round2(d.balanceRD - (d.initialBalanceRD || 0));
        d.initialBalanceRD = round2(desiredRD - netRD);
      }
      if (updates.balanceUS !== undefined) {
        const desiredUS = Math.max(0, round2(updates.balanceUS));
        const netUS = d.rawNetTxUS !== undefined ? round2(d.rawNetTxUS) : round2(d.balanceUS - (d.initialBalanceUS || 0));
        d.initialBalanceUS = round2(desiredUS - netUS);
      }
      if (updates.limitRD !== undefined) d.limitRD = Math.max(0, round2(updates.limitRD));
      if (updates.limitUS !== undefined) d.limitUS = Math.max(0, round2(updates.limitUS));
      if (updates.cutoffDay !== undefined) d.cutoffDay = updates.cutoffDay;
      if (updates.dueDay !== undefined) d.dueDay = updates.dueDay;
      if (updates.groupId !== undefined) d.groupId = updates.groupId || '';
      d.updatedAt = nextTimestamp(d.updatedAt, this.state.updatedAt);
      this.save(true, 'update');
    }

    deleteDebt(debtId) {
      const target = this.state.debts.find((x) => x.id === debtId);
      this.recordDeletion(debtId, target?.updatedAt);
      this.state.transactions.forEach((tx) => {
        if (tx.paymentSourceId === debtId) {
          tx.paymentSourceId = '';
          tx.paymentSourceName = '';
          tx.updatedAt = nextTimestamp(tx.updatedAt, this.state.updatedAt);
        }
        if (tx.targetId === debtId) {
          tx.targetId = '';
          tx.targetName = '';
          tx.updatedAt = nextTimestamp(tx.updatedAt, this.state.updatedAt);
        }
      });
      this.state.debts = this.state.debts.filter((x) => x.id !== debtId);
      this.save(true, 'delete');
    }

    // ==================== METAS FINANCIERAS ====================

    addGoal({ name, targetAmount, currentAmount = 0, targetDate = '', icon = '🏆' }) {
      const cleanName = String(name || '').trim();
      if (!cleanName || Number(targetAmount) <= 0) return null;
      const initAmt = Math.max(0, round2(currentAmount));
      const nowIso = new Date().toISOString();
      const goal = {
        id: uid('goal'),
        name: cleanName,
        icon: icon || '🏆',
        targetAmount: Math.max(1, round2(targetAmount)),
        initialAmount: initAmt,
        currentAmount: initAmt,
        targetDate,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      this.state.goals.push(goal);
      this.save(true, 'create');
      return goal;
    }

    contributeToGoal(goalId, amount, paymentSourceId = '') {
      const g = this.state.goals.find((x) => x.id === goalId);
      const val = Math.abs(round2(amount));
      if (!g || val <= 0) return;
      // Crear movimiento vinculado con goalId: recalculateAllBalances suma a la meta y, si luego se borra el movimiento, lo resta!
      this.addTransaction({
        date: new Date().toISOString().slice(0, 10),
        section: 'ahorros',
        categoryName: `Meta: ${g.name}`,
        icon: g.icon || '🏆',
        description: `Aporte a meta ${g.name}`,
        amount: val,
        currency: this.state.settings.primaryCurrency,
        paymentSourceId,
        goalId: g.id
      });
    }

    deleteGoal(goalId) {
      const target = this.state.goals.find((g) => g.id === goalId);
      this.recordDeletion(goalId, target?.updatedAt);
      this.state.transactions.forEach((tx) => {
        if (tx.goalId === goalId) {
          delete tx.goalId;
          tx.updatedAt = nextTimestamp(tx.updatedAt, this.state.updatedAt);
        }
      });
      this.state.goals = this.state.goals.filter((g) => g.id !== goalId);
      this.save(true, 'delete');
    }

    // ==================== TRANSACCIONES (CREAR, EDITAR, BORRAR) ====================

    convertAmount(amount, fromCurrency, toCurrency) {
      const val = Number(amount) || 0;
      if (!fromCurrency || !toCurrency || fromCurrency === toCurrency) return round2(val);
      const rate = Number(this.state.settings.exchangeRate) || 60;
      if (fromCurrency === 'US$' && toCurrency === 'RD$') return round2(val * rate);
      if (fromCurrency === 'RD$' && toCurrency === 'US$') return round2(val / rate);
      return round2(val);
    }

    findSourceOrTargetName(id) {
      if (!id) return '';
      const acc = this.state.accounts.find((a) => a.id === id);
      if (acc) return acc.name;
      const debt = this.state.debts.find((d) => d.id === id);
      if (debt) return debt.name;
      return '';
    }

    evaluateCategoryAlert(year, month, section, categoryId) {
      if (
        !this.state.settings.notifications ||
        (section !== 'facturas' && section !== 'gastos') ||
        !categoryId
      ) {
        return null;
      }
      const sum = this.getMonthSummary(year, month);
      const catItem = sum.sections[section].items.find((i) => i.id === categoryId);
      if (!catItem || catItem.budget <= 0) return null;

      // Alerta únicamente cuando el gasto EXCEDE el presupuesto asignado (> 100%)
      if (catItem.real > catItem.budget) {
        return {
          level: 'danger',
          title: `¡Presupuesto excedido en "${catItem.name}"!`,
          detail: `Llevas ${formatMoney(catItem.real, this.state.settings.primaryCurrency)} de ${formatMoney(catItem.budget, this.state.settings.primaryCurrency)} (${catItem.pct.toFixed(0)}%). Exceso: ${formatMoney(Math.abs(catItem.diff), this.state.settings.primaryCurrency)}.`
        };
      }
      return null;
    }

    addTransaction({
      date,
      section = 'gastos',
      categoryId = '',
      categoryName = '',
      icon = '',
      description = '',
      amount = 0,
      currency = 'RD$',
      debtCurrency = '',
      paymentSourceId = '',
      targetId = '',
      goalId = '',
      unassociatedDebtPayment = false
    }) {
      const cleanAmount = Math.abs(round2(amount));
      if (cleanAmount <= 0) return null;

      const txDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? date
        : new Date().toISOString().slice(0, 10);
      const [yStr, mStr] = txDate.split('-');
      const year = Number(yStr) || this.state.settings.selectedYear;
      const month = Math.min(11, Math.max(0, (Number(mStr) || 1) - 1));
      this.ensureYear(year);

      const nowIso = new Date().toISOString();
      let resolvedCategoryId = categoryId;
      let resolvedCategoryName = String(categoryName || '').trim();
      let resolvedIcon = icon || SECTION_META[section]?.icon || '🛒';

      if (section === 'creditos' && (unassociatedDebtPayment || !resolvedCategoryId)) {
        const targetDebt = this.state.debts.find((d) => d.id === targetId);
        if (!resolvedCategoryName) {
          resolvedCategoryName = targetDebt ? targetDebt.name : 'Pago de Deuda / Préstamo';
        }
        resolvedIcon = targetDebt?.type === 'loan' ? '📄' : '💳';
        const monthCreds = this.state.budgetsByYear[year][month].creditos || [];
        const softMatch = monthCreds.find(
          (c) =>
            (targetDebt && c.name.toLowerCase() === targetDebt.name.toLowerCase()) ||
            c.name.toLowerCase() === resolvedCategoryName.toLowerCase()
        );
        if (softMatch) resolvedCategoryId = softMatch.id;
      } else if (SECTION_ORDER.includes(section) && section !== 'creditos') {
        const monthList = this.state.budgetsByYear[year][month][section];
        let matched = monthList.find(
          (c) =>
            (resolvedCategoryId && c.id === resolvedCategoryId) ||
            (resolvedCategoryName && c.name.toLowerCase() === resolvedCategoryName.toLowerCase())
        );
        if (!matched && resolvedCategoryName) {
          matched = {
            id: uid('cat'),
            name: resolvedCategoryName,
            icon: resolvedIcon,
            color: SECTION_META[section].color,
            pastel: SECTION_META[section].pastel,
            budget: 0,
            notes: '',
            updatedAt: nowIso
          };
          monthList.push(matched);
        }
        if (matched) {
          resolvedCategoryId = matched.id;
          resolvedCategoryName = matched.name;
          resolvedIcon = matched.icon;
        }
      }

      const tx = {
        id: uid('tx'),
        date: txDate,
        year,
        month,
        section,
        categoryId: resolvedCategoryId,
        categoryName: resolvedCategoryName || SECTION_META[section]?.singular || 'Movimiento',
        icon: resolvedIcon,
        description: String(description || '').trim(),
        amount: cleanAmount,
        currency,
        debtCurrency: debtCurrency || currency,
        amountInPrimary: this.convertAmount(cleanAmount, currency, this.state.settings.primaryCurrency),
        paymentSourceId,
        paymentSourceName: this.findSourceOrTargetName(paymentSourceId),
        targetId,
        targetName: this.findSourceOrTargetName(targetId),
        goalId: goalId || '',
        unassociatedDebtPayment: Boolean(unassociatedDebtPayment),
        createdAt: nowIso,
        updatedAt: nowIso
      };

      this.state.transactions.unshift(tx);
      this.save(true, 'create');

      const triggeredAlert = this.evaluateCategoryAlert(year, month, section, resolvedCategoryId);
      return { tx, triggeredAlert };
    }

    updateTransaction(txId, updates) {
      const tx = this.state.transactions.find((t) => t.id === txId);
      if (!tx) return null;

      if (updates.amount !== undefined) {
        const val = Math.abs(round2(updates.amount));
        if (val > 0) tx.amount = val;
      }
      if (updates.currency !== undefined) tx.currency = updates.currency;
      if (updates.debtCurrency !== undefined) tx.debtCurrency = updates.debtCurrency;
      if (updates.date && /^\d{4}-\d{2}-\d{2}$/.test(updates.date)) {
        tx.date = updates.date;
        const [yStr, mStr] = updates.date.split('-');
        tx.year = Number(yStr) || tx.year;
        tx.month = Math.min(11, Math.max(0, (Number(mStr) || 1) - 1));
        this.ensureYear(tx.year);
      }
      if (updates.description !== undefined) tx.description = String(updates.description).trim();
      if (updates.paymentSourceId !== undefined) tx.paymentSourceId = updates.paymentSourceId;
      if (updates.targetId !== undefined) tx.targetId = updates.targetId;
      if (updates.section !== undefined && updates.section) tx.section = updates.section;
      if (updates.categoryId !== undefined) tx.categoryId = updates.categoryId;
      if (updates.categoryName !== undefined && String(updates.categoryName).trim()) {
        tx.categoryName = String(updates.categoryName).trim();
      }
      if (updates.categoryIcon !== undefined && String(updates.categoryIcon).trim()) {
        tx.categoryIcon = String(updates.categoryIcon).trim();
      } else if (updates.categoryId !== undefined || updates.section !== undefined) {
        const list = this.state.budgetsByYear?.[tx.year]?.[tx.month]?.[tx.section] || [];
        const matched = list.find((c) => c.id === tx.categoryId || (tx.categoryName && c.name === tx.categoryName));
        if (matched && matched.icon) tx.categoryIcon = matched.icon;
      }
      tx.amountInPrimary = this.convertAmount(tx.amount, tx.currency, this.state.settings.primaryCurrency);
      tx.updatedAt = nextTimestamp(tx.updatedAt, this.state.updatedAt);

      this.save(true, 'update');
      const triggeredAlert = this.evaluateCategoryAlert(tx.year, tx.month, tx.section, tx.categoryId);
      return { tx, triggeredAlert };
    }

    deleteTransaction(txId) {
      const idx = this.state.transactions.findIndex((t) => t.id === txId);
      if (idx === -1) return false;
      this.recordDeletion(txId, this.state.transactions[idx]?.updatedAt);
      this.state.transactions.splice(idx, 1);
      this.save(true, 'delete');
      return true;
    }

    // ==================== FUSIÓN BIDIRECCIONAL MULTI-DISPOSITIVO (PC ↔ CELULAR ↔ SHEETS) ====================

    mergeRemoteState(remoteRaw, markSynced = true) {
      if (!remoteRaw || typeof remoteRaw !== 'object') return;
      const remote = this.migrateState(remoteRaw);
      const local = this.state;

      // 1. Unir todos los tombstones (deletedIds) conservando el sello más reciente
      const mergedDeleted = { ...(local.deletedIds || {}) };
      for (const [id, delTs] of Object.entries(remote.deletedIds || {})) {
        if (!mergedDeleted[id] || delTs > mergedDeleted[id]) {
          mergedDeleted[id] = delTs;
        }
      }

      const isDeletedAfter = (item) => {
        if (!item || !item.id) return true;
        const delTs = mergedDeleted[item.id];
        if (!delTs) return false;
        // Cualquier entidad con ID único (deuda, cuenta, transacción, meta o categoría creada) marcada en deletedIds queda eliminada sin importar diferencias de reloj
        const isDeterministicBaseCat = /^cat_\d{4}_\d+_/.test(item.id);
        if (!isDeterministicBaseCat) return true;
        const itemTs = item.updatedAt || item.createdAt || '';
        return !itemTs || delTs >= itemTs;
      };

      const mergeById = (localArr, remoteArr) => {
        const map = new Map();
        for (const it of remoteArr || []) {
          if (!isDeletedAfter(it)) map.set(it.id, it);
        }
        for (const it of localArr || []) {
          if (isDeletedAfter(it)) continue;
          const ex = map.get(it.id);
          if (!ex || (it.updatedAt || '') >= (ex.updatedAt || '')) {
            map.set(it.id, it);
          }
        }
        return Array.from(map.values());
      };

      // 2. Fusionar transacciones (ordenadas de más reciente a más antigua)
      const mergedTransactions = mergeById(local.transactions, remote.transactions).sort((a, b) => {
        if (b.date !== a.date) return b.date.localeCompare(a.date);
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });

      // 3. Fusionar cuentas, deudas y metas
      const mergedAccounts = mergeById(local.accounts, remote.accounts);
      const mergedDebts = mergeById(local.debts, remote.debts);
      const mergedGoals = mergeById(local.goals, remote.goals);

      // 4. Fusionar años y categorías presupuestarias
      const allYearsSet = new Set([...(local.years || []), ...(remote.years || [])]);
      const mergedYears = Array.from(allYearsSet)
        .filter((y) => !mergedDeleted[`year_${y}`])
        .sort((a, b) => a - b);
      if (mergedYears.length === 0) mergedYears.push(new Date().getFullYear());

      const mergedBudgets = {};
      for (const yr of mergedYears) {
        mergedBudgets[yr] = {};
        for (let m = 0; m < 12; m++) {
          mergedBudgets[yr][m] = {};
          for (const sec of SECTION_ORDER) {
            if (sec === 'creditos') {
              mergedBudgets[yr][m].creditos = [];
              continue;
            }
            const locSec = local.budgetsByYear?.[yr]?.[m]?.[sec] || [];
            const remSec = remote.budgetsByYear?.[yr]?.[m]?.[sec] || [];
            const byId = mergeById(locSec, remSec);
            // Deduplicar por nombre dentro de la misma sección/mes conservando el más reciente
            const byName = new Map();
            for (const c of byId) {
              const nk = c.name.toLowerCase();
              const prev = byName.get(nk);
              if (!prev || (c.updatedAt || '') >= (prev.updatedAt || '')) {
                byName.set(nk, c);
              }
            }
            mergedBudgets[yr][m][sec] = Array.from(byName.values());
          }
        }
      }

      // 5. Preferencias y perfil: gana el estado con updatedAt más reciente (conservando el período seleccionado en pantalla)
      const remoteIsNewer = (remote.updatedAt || '') > (local.updatedAt || '');
      const keepYear = mergedYears.includes(Number(local.settings.selectedYear))
        ? Number(local.settings.selectedYear)
        : mergedYears[0];
      const keepMonth = local.settings.selectedMonth;

      this.state = {
        ...local,
        version: 6,
        updatedAt: remoteIsNewer ? remote.updatedAt : local.updatedAt,
        deletedIds: mergedDeleted,
        years: mergedYears,
        profile: remoteIsNewer ? { ...local.profile, ...remote.profile } : { ...remote.profile, ...local.profile },
        settings: {
          ...(remoteIsNewer ? remote.settings : local.settings),
          selectedYear: keepYear,
          selectedMonth: keepMonth
        },
        budgetsByYear: mergedBudgets,
        accounts: mergedAccounts,
        debts: mergedDebts,
        goals: mergedGoals,
        transactions: mergedTransactions,
        syncMeta: {
          lastSyncedAt: markSynced ? new Date().toISOString() : local.syncMeta?.lastSyncedAt,
          pendingChanges: false,
          lastSyncAction: null
        }
      };

      this.save(false);
    }

    // ==================== RESÚMENES, ALERTAS Y COMPARATIVOS ====================

    getMonthTransactions(year, month) {
      return this.state.transactions.filter(
        (tx) => Number(tx.year) === Number(year) && Number(tx.month) === Number(month)
      );
    }

    getMonthSummary(year, month) {
      this.ensureYear(year);
      const primaryCurrency = this.state.settings.primaryCurrency || 'RD$';
      const sectionsData = this.state.budgetsByYear[year][month];
      const allTxs = this.getMonthTransactions(year, month);
      const budgetTxs = allTxs.filter((t) => t.section !== 'transferencia');
      const warnThreshold = Number(this.state.settings.alertThresholdPct) || 85;

      const txPrimaryAmt = (t) => this.convertAmount(t.amount, t.currency || primaryCurrency, primaryCurrency);

      const sections = {};
      for (const sec of SECTION_ORDER) {
        const configured = sectionsData[sec] || [];
        const secTxs = budgetTxs.filter((t) => t.section === sec);

        const itemsWithReal = configured.map((item) => {
          const matchingTxs = secTxs.filter(
            (t) => t.categoryId === item.id || t.categoryName.toLowerCase() === item.name.toLowerCase()
          );
          const real = round2(matchingTxs.reduce((acc, t) => acc + txPrimaryAmt(t), 0));
          const lastTx = matchingTxs.length > 0 ? matchingTxs[0] : null;
          const lastPaidDate = lastTx ? lastTx.date : '';
          const lastPaidVia = lastTx?.paymentSourceName || '';
          const lastNote = lastTx?.description || item.notes || '';
          const budget = round2(item.budget || 0);
          const pct = budget > 0 ? (real / budget) * 100 : real > 0 ? 100 : 0;
          const diff = sec === 'ingresos' ? round2(real - budget) : round2(budget - real);
          const isOver = sec !== 'ingresos' && budget > 0 && real > budget;
          const isAtLimit = sec !== 'ingresos' && budget > 0 && real === budget;
          const isUnbudgetedSpend = sec !== 'ingresos' && budget === 0 && real > 0;
          const isWarning = false;
          const paidStatus =
            real > 0 && (budget === 0 || real >= budget)
              ? 'pagado'
              : real > 0
              ? 'parcial'
              : 'pendiente';

          return {
            ...item,
            budget,
            real,
            diff,
            pct,
            isOver,
            isAtLimit,
            isUnbudgetedSpend,
            isWarning,
            paidStatus,
            lastPaidDate,
            lastPaidVia,
            lastNote
          };
        });

        const totalBudget = round2(itemsWithReal.reduce((s, i) => s + i.budget, 0));
        const totalReal = round2(secTxs.reduce((s, t) => s + txPrimaryAmt(t), 0));

        sections[sec] = {
          ...SECTION_META[sec],
          items: itemsWithReal,
          budget: totalBudget,
          real: totalReal,
          diff: sec === 'ingresos' ? round2(totalReal - totalBudget) : round2(totalBudget - totalReal)
        };
      }

      const totalIncomeBudget = sections.ingresos.budget;
      const totalIncomeReal = sections.ingresos.real;
      const totalExpensesReal = round2(sections.facturas.real + sections.gastos.real);
      const totalExpensesBudget = round2(sections.facturas.budget + sections.gastos.budget);
      const totalDebtPaymentsReal = sections.creditos.real;
      const totalSavingsReal = round2(sections.ahorros.real + sections.inversiones.real);
      const totalOutflowBudget = round2(OUTFLOW_SECTIONS.reduce((s, k) => s + sections[k].budget, 0));
      const totalOutflowReal = round2(OUTFLOW_SECTIONS.reduce((s, k) => s + sections[k].real, 0));

      const availableBalance = round2(totalIncomeReal - totalOutflowReal);
      const cashflowBudget = round2(totalIncomeBudget - totalOutflowBudget);
      const netIncomeReal = round2(totalIncomeReal - sections.facturas.real - sections.gastos.real);
      const netIncomeBudget = round2(totalIncomeBudget - sections.facturas.budget - sections.gastos.budget);

      // Alertas únicamente cuando se excede el presupuesto (> 100%)
      const alerts = [];
      for (const sec of ['facturas', 'gastos']) {
        for (const item of sections[sec].items) {
          if (item.isOver) {
            alerts.push({
              level: 'danger',
              section: SECTION_META[sec].label,
              category: item.name,
              pct: item.pct,
              real: item.real,
              budget: item.budget,
              message: `Excedido por ${formatMoney(Math.abs(item.diff), primaryCurrency)}`
            });
          }
        }
      }

      const rule = this.state.settings.distributionRule;
      const baseIncome = totalIncomeReal > 0 ? totalIncomeReal : totalIncomeBudget;
      const baseIncomeSource = totalIncomeReal > 0 ? 'Ingresos reales' : 'Presupuesto de ingresos';
      const fallbackDenominator = baseIncome > 0 ? baseIncome : totalOutflowReal;
      const personalesReal = round2(sections.gastos.real + sections.creditos.real);

      const mapCatSummary = (itemsList) =>
        itemsList
          .filter((c) => c.real > 0)
          .sort((a, b) => b.real - a.real)
          .map((c) => ({ name: c.name, icon: c.icon, real: round2(c.real) }));

      const basicosIdeal = round2((baseIncome * rule.basicos) / 100);
      const basicosReal = round2(sections.facturas.real);
      const basicosDiff = round2(basicosIdeal - basicosReal);

      const personalesIdeal = round2((baseIncome * rule.personales) / 100);
      const personalesDiff = round2(personalesIdeal - personalesReal);

      const ahorroIdeal = round2((baseIncome * rule.ahorro) / 100);
      const ahorroReal = round2(totalSavingsReal);
      const ahorroDiff = round2(ahorroReal - ahorroIdeal);

      const ruleBuckets = [
        {
          key: 'basicos',
          label: 'Gastos Fijos',
          targetPct: rule.basicos,
          ideal: basicosIdeal,
          real: basicosReal,
          realPct: fallbackDenominator > 0 ? (basicosReal / fallbackDenominator) * 100 : 0,
          diff: basicosDiff,
          isExpenseBucket: true,
          isCompliant: baseIncome > 0 ? basicosReal <= basicosIdeal : null,
          totalLinkedCats: sections.facturas.items.length,
          categories: mapCatSummary(sections.facturas.items),
          color: '#2563eb'
        },
        {
          key: 'personales',
          label: 'Gastos Varios y Deudas',
          targetPct: rule.personales,
          ideal: personalesIdeal,
          real: personalesReal,
          realPct: fallbackDenominator > 0 ? (personalesReal / fallbackDenominator) * 100 : 0,
          diff: personalesDiff,
          isExpenseBucket: true,
          isCompliant: baseIncome > 0 ? personalesReal <= personalesIdeal : null,
          totalLinkedCats: sections.gastos.items.length + sections.creditos.items.length,
          categories: mapCatSummary([...sections.gastos.items, ...sections.creditos.items]),
          color: '#d97706'
        },
        {
          key: 'ahorro',
          label: 'Ahorro e Inversión',
          targetPct: rule.ahorro,
          ideal: ahorroIdeal,
          real: ahorroReal,
          realPct: fallbackDenominator > 0 ? (ahorroReal / fallbackDenominator) * 100 : 0,
          diff: ahorroDiff,
          isExpenseBucket: false,
          isCompliant: baseIncome > 0 ? ahorroReal >= ahorroIdeal : null,
          totalLinkedCats: sections.ahorros.items.length + sections.inversiones.items.length,
          categories: mapCatSummary([...sections.ahorros.items, ...sections.inversiones.items]),
          color: '#059669'
        }
      ];

      return {
        year,
        month,
        monthName: MONTHS[month],
        sections,
        totalIncomeBudget,
        totalIncomeReal,
        totalExpensesBudget,
        totalExpensesReal,
        totalDebtPaymentsReal,
        totalSavingsReal,
        totalOutflowBudget,
        ruleBaseIncome: baseIncome,
        ruleBaseIncomeSource: baseIncomeSource,
        totalOutflowReal,
        availableBalance,
        cashflowReal: availableBalance,
        cashflowBudget,
        netIncomeReal,
        netIncomeBudget,
        alerts,
        ruleBuckets,
        hasIncomeBase: baseIncome > 0,
        transactions: allTxs
      };
    }

    getMonthComparison(yearA, monthA, yearB, monthB) {
      const curr = this.getMonthSummary(yearA, monthA);
      const prev = this.getMonthSummary(yearB, monthB);

      const calcDelta = (a, b) => {
        const diff = round2(a - b);
        const pct = b > 0 ? round2(((a - b) / b) * 100) : a > 0 ? 100 : 0;
        return { current: a, previous: b, diff, pct };
      };

      return {
        currentLabel: `${MONTHS[monthA]} ${yearA}`,
        previousLabel: `${MONTHS[monthB]} ${yearB}`,
        ingresos: calcDelta(curr.totalIncomeReal, prev.totalIncomeReal),
        facturas: calcDelta(curr.sections.facturas.real, prev.sections.facturas.real),
        gastos: calcDelta(curr.sections.gastos.real, prev.sections.gastos.real),
        gastosTotales: calcDelta(curr.totalExpensesReal, prev.totalExpensesReal),
        creditos: calcDelta(curr.sections.creditos.real, prev.sections.creditos.real),
        ahorroInversion: calcDelta(curr.totalSavingsReal, prev.totalSavingsReal),
        flujoNeto: calcDelta(curr.cashflowReal, prev.cashflowReal)
      };
    }

    getAnnualSummary(year) {
      this.ensureYear(year);
      const months = [];
      for (let m = 0; m < 12; m++) months.push(this.getMonthSummary(year, m));

      const sectionTotals = {};
      for (const sec of SECTION_ORDER) {
        sectionTotals[sec] = {
          ...SECTION_META[sec],
          budget: round2(months.reduce((s, m) => s + m.sections[sec].budget, 0)),
          real: round2(months.reduce((s, m) => s + m.sections[sec].real, 0)),
          monthlyReal: months.map((m) => m.sections[sec].real),
          monthlyBudget: months.map((m) => m.sections[sec].budget)
        };
      }

      const totalIncomeReal = sectionTotals.ingresos.real;
      const totalExpensesReal = round2(sectionTotals.facturas.real + sectionTotals.gastos.real);
      const totalSavingsReal = round2(sectionTotals.ahorros.real + sectionTotals.inversiones.real);
      const cashflowBudget = round2(months.reduce((s, m) => s + m.cashflowBudget, 0));
      const cashflowReal = round2(months.reduce((s, m) => s + m.cashflowReal, 0));
      const netIncomeBudget = round2(months.reduce((s, m) => s + m.netIncomeBudget, 0));
      const netIncomeReal = round2(months.reduce((s, m) => s + m.netIncomeReal, 0));

      const quarters = [0, 1, 2, 3].map((q) => {
        const slice = months.slice(q * 3, q * 3 + 3);
        return {
          label: `Trimestre ${q + 1}`,
          incomeReal: round2(slice.reduce((s, m) => s + m.totalIncomeReal, 0)),
          expensesReal: round2(slice.reduce((s, m) => s + m.totalExpensesReal, 0)),
          savingsReal: round2(slice.reduce((s, m) => s + m.totalSavingsReal, 0)),
          netIncomeReal: round2(slice.reduce((s, m) => s + m.netIncomeReal, 0)),
          cashflowReal: round2(slice.reduce((s, m) => s + m.cashflowReal, 0))
        };
      });

      return {
        year,
        months,
        sectionTotals,
        totalIncomeReal,
        totalExpensesReal,
        totalSavingsReal,
        cashflowBudget,
        cashflowReal,
        netIncomeBudget,
        netIncomeReal,
        quarters
      };
    }

    /**
     * Tendencia anual de ingresos desglosada por cada categoría individual + línea del Total de Ingresos
     * (1ra Quincena EDESUR, 2da Quincena EDESUR, Sueldo UNPHU, Otros/Varios, Extras, Doble/Prima y personalizadas).
     */
    getAnnualIncomeCategoryTrends(year) {
      this.ensureYear(year);
      const primaryCurrency = this.state.settings.primaryCurrency || 'RD$';
      const txPrimaryAmt = (t) => this.convertAmount(t.amount, t.currency || primaryCurrency, primaryCurrency);

      const seriesMap = new Map();
      const ensureCatSeries = (name, icon = '💵', decOnly = false) => {
        const clean = String(name || 'Otros').trim();
        const normKey = clean.toLowerCase();
        if (!seriesMap.has(normKey)) {
          seriesMap.set(normKey, {
            key: normKey,
            name: clean,
            icon: icon || '💵',
            decOnly: Boolean(decOnly),
            monthlyReal: Array(12).fill(0),
            monthlyBudget: Array(12).fill(0)
          });
        }
        return seriesMap.get(normKey);
      };

      // Sembrar orden base del Excel para que la leyenda y colores sean consistentes todo el año
      for (const baseCat of EXCEL_CATEGORIES.ingresos) {
        ensureCatSeries(baseCat.name, baseCat.icon, Boolean(baseCat.decOnly));
      }

      const totalMonthlyReal = Array(12).fill(0);
      const totalMonthlyBudget = Array(12).fill(0);
      const netOperatingReal = Array(12).fill(0);
      const netOperatingBudget = Array(12).fill(0);

      for (let m = 0; m < 12; m++) {
        const configured = this.state.budgetsByYear[year]?.[m]?.ingresos || [];
        const monthTxs = this.getMonthTransactions(year, m);
        const incTxs = monthTxs.filter((t) => t.section === 'ingresos');
        const matchedTxIds = new Set();

        for (const item of configured) {
          const entry = ensureCatSeries(item.name, item.icon);
          const bVal = round2(item.budget || 0);
          entry.monthlyBudget[m] = round2(entry.monthlyBudget[m] + bVal);
          totalMonthlyBudget[m] = round2(totalMonthlyBudget[m] + bVal);

          const matching = incTxs.filter(
            (t) => t.categoryId === item.id || String(t.categoryName || '').toLowerCase() === item.name.toLowerCase()
          );
          let rSum = 0;
          for (const t of matching) {
            matchedTxIds.add(t.id);
            rSum += txPrimaryAmt(t);
          }
          entry.monthlyReal[m] = round2(entry.monthlyReal[m] + rSum);
          totalMonthlyReal[m] = round2(totalMonthlyReal[m] + rSum);
        }

        // Incluir cualquier ingreso registrado cuya categoría no estuviera en la lista del mes
        for (const t of incTxs) {
          if (matchedTxIds.has(t.id)) continue;
          const entry = ensureCatSeries(t.categoryName || 'Otros', t.icon || '💵');
          const val = txPrimaryAmt(t);
          entry.monthlyReal[m] = round2(entry.monthlyReal[m] + val);
          totalMonthlyReal[m] = round2(totalMonthlyReal[m] + val);
        }

        const fixedList = this.state.budgetsByYear[year]?.[m]?.facturas || [];
        const varList = this.state.budgetsByYear[year]?.[m]?.gastos || [];
        const expBud =
          fixedList.reduce((s, c) => s + (Number(c.budget) || 0), 0) +
          varList.reduce((s, c) => s + (Number(c.budget) || 0), 0);
        const expReal = monthTxs
          .filter((t) => t.section === 'facturas' || t.section === 'gastos')
          .reduce((s, t) => s + txPrimaryAmt(t), 0);

        netOperatingReal[m] = round2(totalMonthlyReal[m] - expReal);
        netOperatingBudget[m] = round2(totalMonthlyBudget[m] - expBud);
      }

      const palette = [
        '#059669', // 1ra Quincena EDESUR
        '#0284c7', // 2da Quincena EDESUR
        '#7c3aed', // Sueldo UNPHU
        '#0d9488', // Aporte Luz Común
        '#ea580c', // Pago Extra EDESUR
        '#d97706', // Otros / Varios
        '#db2777', // Doble EDESUR
        '#4f46e5', // Prima EDESUR
        '#dc2626', // Doble UNPHU
        '#65a30d',
        '#9333ea'
      ];

      const categories = Array.from(seriesMap.values()).map((s, idx) => ({
        ...s,
        color: palette[idx % palette.length],
        annualReal: round2(s.monthlyReal.reduce((a, b) => a + b, 0)),
        annualBudget: round2(s.monthlyBudget.reduce((a, b) => a + b, 0))
      }));

      return {
        year,
        categories,
        totalReal: {
          key: '__total__',
          name: 'Total Ingresos',
          icon: 'Σ',
          color: '#1d4ed8',
          isTotal: true,
          monthlyReal: totalMonthlyReal,
          monthlyBudget: totalMonthlyBudget,
          annualReal: round2(totalMonthlyReal.reduce((a, b) => a + b, 0)),
          annualBudget: round2(totalMonthlyBudget.reduce((a, b) => a + b, 0))
        },
        netOperating: {
          key: '__net__',
          name: 'Ingreso Neto Operativo',
          monthlyReal: netOperatingReal,
          monthlyBudget: netOperatingBudget,
          annualReal: round2(netOperatingReal.reduce((a, b) => a + b, 0)),
          annualBudget: round2(netOperatingBudget.reduce((a, b) => a + b, 0))
        }
      };
    }

    getBalancesOverview() {
      const totalRD = round2(
        this.state.accounts.filter((a) => a.currency === 'RD$').reduce((s, a) => s + (Number(a.balance) || 0), 0)
      );
      const totalUS = round2(
        this.state.accounts.filter((a) => a.currency === 'US$').reduce((s, a) => s + (Number(a.balance) || 0), 0)
      );
      const debtRD = round2(
        this.state.debts.reduce((s, d) => s + (Number(d.balanceRD) || 0), 0)
      );
      const debtUS = round2(
        this.state.debts.reduce((s, d) => s + (Number(d.balanceUS) || 0), 0)
      );
      const rate = Number(this.state.settings.exchangeRate) || 60;
      const hasAccounts = this.state.accounts.length > 0;
      const netWorthInPrimary = round2(totalRD + totalUS * rate - (debtRD + debtUS * rate));
      return { totalRD, totalUS, debtRD, debtUS, rate, hasAccounts, netWorthInPrimary };
    }

    replaceState(remoteState, markSynced = true) {
      this.state = this.migrateState(remoteState);
      this.state.syncMeta = {
        lastSyncedAt: markSynced ? new Date().toISOString() : null,
        pendingChanges: false,
        lastSyncAction: null
      };
      this.save(false);
    }

    resetAllBlank() {
      // Registrar borrado de entidades previas antes de limpiar para que al sincronizar con Sheets también limpie la nube
      const prevDeleted = { ...(this.state.deletedIds || {}) };
      const nowIso = new Date().toISOString();
      this.state.transactions.forEach((t) => { prevDeleted[t.id] = nowIso; });
      this.state.accounts.forEach((a) => { prevDeleted[a.id] = nowIso; });
      this.state.debts.forEach((d) => { prevDeleted[d.id] = nowIso; });
      this.state.goals.forEach((g) => { prevDeleted[g.id] = nowIso; });

      // Categorías actuales (incluye las personalizadas creadas por el usuario) para poder borrarlas también en la nube
      const oldCategoryIds = [];
      Object.values(this.state.budgetsByYear || {}).forEach((yr) =>
        Object.values(yr || {}).forEach((mo) =>
          Object.values(mo || {}).forEach((list) =>
            (list || []).forEach((c) => { if (c && c.id) oldCategoryIds.push(c.id); })
          )
        )
      );

      const blank = createBlankState();
      // Las categorías base del Excel que vuelven a existir tras el reinicio NO deben quedar marcadas como borradas
      // (si no, desaparecerían al recargar o sincronizar). Las personalizadas viejas sí se marcan como borradas.
      const blankIds = new Set();
      Object.values(blank.budgetsByYear).forEach((yr) =>
        Object.values(yr).forEach((mo) =>
          Object.values(mo).forEach((list) => list.forEach((c) => blankIds.add(c.id)))
        )
      );
      blankIds.forEach((id) => { delete prevDeleted[id]; });
      oldCategoryIds.forEach((id) => { if (!blankIds.has(id)) prevDeleted[id] = nowIso; });

      this.state = blank;
      this.state.deletedIds = prevDeleted;
      this.save(true, 'reset');
    }
  }

  App.MONTHS = MONTHS;
  App.MONTHS_SHORT = MONTHS_SHORT;
  App.SECTION_META = SECTION_META;
  App.SECTION_ORDER = SECTION_ORDER;
  App.BUDGET_SECTIONS = BUDGET_SECTIONS;
  App.OUTFLOW_SECTIONS = OUTFLOW_SECTIONS;
  App.EXCEL_CATEGORIES = EXCEL_CATEGORIES;
  App.ICON_GROUPS = ICON_GROUPS;
  App.CATEGORY_ICONS = CATEGORY_ICONS;
  App.formatMoney = formatMoney;
  App.round2 = round2;
  App.store = new Store();
})(window);
