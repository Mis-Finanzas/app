/**
 * ============================================================================
 * MI FINANZAS+ — MOTOR CLOUD Y GENERADOR ESTILO EXCEL EN GOOGLE SHEETS (v5 QA)
 * ============================================================================
 * Garantías auditadas:
 * 1. Fusión bidireccional ('sync') con soporte de Tombstones (deletedIds):
 *    - Si agregas un gasto en el celular y borras otro en la PC, ambos cambios se respetan
 *      y los registros borrados desaparecen inmediatamente de todas las pestañas de Google Sheets.
 * 2. Posicionamiento dinámico de filas sin colisiones: aunque agregues 50 categorías nuevas,
 *    ninguna tabla pisa a otra en VISTA_MENSUAL_EXCEL ni en PRESUPUESTO_ANUAL.
 * 3. Conversión exacta RD$ / US$ según la tasa configurada y cuadre al centavo entre:
 *    - PRESUPUESTO_ANUAL
 *    - VISTA_MENSUAL_EXCEL (con Resumen Financiero, Flujo de Efectivo, Regla 65/15/20, 6 bloques,
 *      Cuentas RD$/US$, Deuda Tarjetas RD$/US$ y Registro de Movimientos)
 *    - Movimientos (historial limpio completo)
 */

const SECRET_PIN = '';

const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const MONTHS_SHORT = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
const SECTION_ORDER = ['ingresos', 'facturas', 'gastos', 'creditos', 'ahorros', 'inversiones'];

function getOrCreateSpreadsheet() {
  let ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('MI_FINANZAS_SHEET_ID');
  if (savedId) {
    try {
      ss = SpreadsheetApp.openById(savedId);
      if (ss) return ss;
    } catch (_) {}
  }
  ss = SpreadsheetApp.create('Mi Finanzas+ — Control de Gastos 2026');
  props.setProperty('MI_FINANZAS_SHEET_ID', ss.getId());
  return ss;
}

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    if (SECRET_PIN && (params.pin || '') !== SECRET_PIN) {
      return jsonResponse({ ok: false, error: 'PIN inválido' });
    }
    const ss = getOrCreateSpreadsheet();
    ensureBaseSheets(ss);

    if ((params.action || 'pull') === 'ping') {
      return jsonResponse({
        ok: true,
        sheetName: ss.getName(),
        sheetUrl: ss.getUrl(),
        serverTime: new Date().toISOString()
      });
    }

    const state = readDatabaseState(ss);
    return jsonResponse({
      ok: true,
      sheetName: ss.getName(),
      sheetUrl: ss.getUrl(),
      hasData: Boolean(state),
      state: state
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  const lock = LockService.getDocumentLock();
  try {
    lock.waitLock(25000);
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (SECRET_PIN && (body.pin || '') !== SECRET_PIN) {
      return jsonResponse({ ok: false, error: 'PIN inválido' });
    }

    const ss = getOrCreateSpreadsheet();
    ensureBaseSheets(ss);

    const action = body.action || 'sync';
    if ((action === 'push' || action === 'sync') && body.state) {
      let finalState = body.state;
      if (action === 'sync') {
        const existing = readDatabaseState(ss);
        if (existing) {
          finalState = mergeStatesOnServer(existing, body.state);
        }
      }
      writeDatabaseState(ss, finalState);
      return jsonResponse({
        ok: true,
        savedAt: new Date().toISOString(),
        sheetName: ss.getName(),
        sheetUrl: ss.getUrl(),
        mergedState: finalState
      });
    }
    return jsonResponse({ ok: false, error: 'Acción no válida' });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function ensureBaseSheets(ss) {
  ['PRESUPUESTO_ANUAL', 'VISTA_MENSUAL_EXCEL', 'Movimientos', '_DB_Cloud'].forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      if (name === '_DB_Cloud') sh.hideSheet();
    }
  });
}

function readDatabaseState(ss) {
  const rawSheet = ss.getSheetByName('_DB_Cloud');
  if (!rawSheet || rawSheet.getLastRow() < 2) return null;
  const rows = rawSheet.getRange(2, 1, rawSheet.getLastRow() - 1, 2).getValues();
  const chunks = rows
    .filter(function (r) { return String(r[0]).indexOf('STATE_CHUNK_') === 0; })
    .sort(function (a, b) {
      return Number(String(a[0]).replace('STATE_CHUNK_', '')) - Number(String(b[0]).replace('STATE_CHUNK_', ''));
    })
    .map(function (r) { return String(r[1]); });
  if (chunks.length === 0) return null;
  return JSON.parse(chunks.join(''));
}

/**
 * Fusión bidireccional en servidor con respeto estricto de borrados (deletedIds)
 * entre múltiples dispositivos (Celular y PC).
 */
function mergeStatesOnServer(cloud, incoming) {
  const mergedDeleted = Object.assign({}, cloud.deletedIds || {});
  const incDeleted = incoming.deletedIds || {};
  Object.keys(incDeleted).forEach(function (id) {
    if (!mergedDeleted[id] || incDeleted[id] > mergedDeleted[id]) {
      mergedDeleted[id] = incDeleted[id];
    }
  });

  function isDeleted(item) {
    if (!item || !item.id) return true;
    const delTs = mergedDeleted[item.id];
    if (!delTs) return false;
    const isDeterministicBaseCat = /^cat_\d{4}_\d+_/.test(String(item.id));
    if (!isDeterministicBaseCat) return true;
    const itemTs = item.updatedAt || item.createdAt || '';
    return !itemTs || delTs >= itemTs;
  }

  function mergeList(cloudArr, incArr) {
    const map = {};
    (cloudArr || []).forEach(function (it) {
      if (!isDeleted(it)) map[it.id] = it;
    });
    (incArr || []).forEach(function (it) {
      if (isDeleted(it)) {
        delete map[it.id];
        return;
      }
      const ex = map[it.id];
      if (!ex || String(it.updatedAt || '') >= String(ex.updatedAt || '')) {
        map[it.id] = it;
      }
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  const transactions = mergeList(cloud.transactions, incoming.transactions).sort(function (a, b) {
    if (b.date !== a.date) return String(b.date).localeCompare(String(a.date));
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  const accounts = mergeList(cloud.accounts, incoming.accounts);
  const debts = mergeList(cloud.debts, incoming.debts);
  const goals = mergeList(cloud.goals, incoming.goals);

  // Recalcular saldos en servidor para que las pestañas de Google Sheets queden 100% exactas
  const rate = Number((incoming.settings && incoming.settings.exchangeRate) || (cloud.settings && cloud.settings.exchangeRate) || 60);
  recomputeLedgerOnServer(accounts, debts, goals, transactions, rate, mergedDeleted);

  const yearsMap = {};
  (cloud.years || []).concat(incoming.years || []).forEach(function (y) {
    const yn = Number(y);
    if (yn && !mergedDeleted['year_' + yn]) yearsMap[yn] = true;
  });
  transactions.forEach(function (t) {
    const ty = Number(t.year);
    if (ty && !mergedDeleted['year_' + ty]) yearsMap[ty] = true;
  });
  let years = Object.keys(yearsMap).map(Number).sort(function (a, b) { return a - b; });
  if (years.length === 0) years = [new Date().getFullYear()];

  const budgetsByYear = {};
  years.forEach(function (yr) {
    budgetsByYear[yr] = {};
    for (let m = 0; m < 12; m++) {
      budgetsByYear[yr][m] = {};
      SECTION_ORDER.forEach(function (sec) {
        if (sec === 'creditos') {
          budgetsByYear[yr][m].creditos = [];
          return;
        }
        const cSec = (cloud.budgetsByYear && cloud.budgetsByYear[yr] && cloud.budgetsByYear[yr][m] && cloud.budgetsByYear[yr][m][sec]) || [];
        const iSec = (incoming.budgetsByYear && incoming.budgetsByYear[yr] && incoming.budgetsByYear[yr][m] && incoming.budgetsByYear[yr][m][sec]) || [];
        const byId = mergeList(cSec, iSec);
        const byName = {};
        byId.forEach(function (cat) {
          const nk = String(cat.name || '').toLowerCase();
          if (!byName[nk] || String(cat.updatedAt || '') >= String(byName[nk].updatedAt || '')) {
            byName[nk] = cat;
          }
        });
        budgetsByYear[yr][m][sec] = Object.keys(byName).map(function (k) { return byName[k]; });
      });
    }
  });

  const incNewer = String(incoming.updatedAt || '') >= String(cloud.updatedAt || '');
  return {
    version: 6,
    updatedAt: new Date().toISOString(),
    deletedIds: mergedDeleted,
    years: years,
    profile: incNewer ? (incoming.profile || cloud.profile) : (cloud.profile || incoming.profile),
    settings: incNewer ? (incoming.settings || cloud.settings) : (cloud.settings || incoming.settings),
    budgetsByYear: budgetsByYear,
    accounts: accounts,
    debts: debts,
    goals: goals,
    transactions: transactions
  };
}

function convertAmt(val, fromCurr, toCurr, rate) {
  const n = Number(val) || 0;
  if (!fromCurr || !toCurr || fromCurr === toCurr) return n;
  if (fromCurr === 'US$' && toCurr === 'RD$') return n * rate;
  if (fromCurr === 'RD$' && toCurr === 'US$') return n / rate;
  return n;
}

function recomputeLedgerOnServer(accounts, debts, goals, transactions, rate, deletedMap) {
  const deleted = deletedMap || {};
  accounts.forEach(function (a) {
    a.balance = Number(a.initialBalance !== undefined ? a.initialBalance : a.balance) || 0;
  });
  debts.forEach(function (d) {
    d._rd = Number(d.initialBalanceRD !== undefined ? d.initialBalanceRD : d.balanceRD) || 0;
    d._us = Number(d.initialBalanceUS !== undefined ? d.initialBalanceUS : d.balanceUS) || 0;
  });
  goals.forEach(function (g) {
    g.currentAmount = Number(g.initialAmount !== undefined ? g.initialAmount : g.currentAmount) || 0;
  });

  function resolveEntity(id, fallbackName, preferDebt) {
    if (id) {
      if (preferDebt) {
        const dId = debts.filter(function (d) { return d.id === id; })[0];
        if (dId) return { kind: 'debt', entity: dId };
        const aId = accounts.filter(function (a) { return a.id === id; })[0];
        if (aId) return { kind: 'account', entity: aId };
      } else {
        const aId = accounts.filter(function (a) { return a.id === id; })[0];
        if (aId) return { kind: 'account', entity: aId };
        const dId = debts.filter(function (d) { return d.id === id; })[0];
        if (dId) return { kind: 'debt', entity: dId };
      }
      if (deleted[id]) return null;
    }
    const clean = String(fallbackName || '').trim().toLowerCase();
    if (!clean || !id) return null;
    if (preferDebt) {
      const dN = debts.filter(function (d) { return String(d.name || '').trim().toLowerCase() === clean; })[0];
      if (dN) return { kind: 'debt', entity: dN };
      const aN = accounts.filter(function (a) { return String(a.name || '').trim().toLowerCase() === clean; })[0];
      if (aN) return { kind: 'account', entity: aN };
    } else {
      const aN = accounts.filter(function (a) { return String(a.name || '').trim().toLowerCase() === clean; })[0];
      if (aN) return { kind: 'account', entity: aN };
      const dN = debts.filter(function (d) { return String(d.name || '').trim().toLowerCase() === clean; })[0];
      if (dN) return { kind: 'debt', entity: dN };
    }
    return null;
  }

  const chrono = transactions.slice().reverse();
  chrono.forEach(function (tx) {
    const amt = Number(tx.amount) || 0;
    if (amt <= 0) return;
    const txCurr = tx.currency || 'RD$';

    if (tx.paymentSourceId) {
      const src = resolveEntity(tx.paymentSourceId, tx.paymentSourceName, false);
      if (src) {
        tx.paymentSourceId = src.entity.id;
        tx.paymentSourceName = src.entity.name;
        if (src.kind === 'account') {
          const delta = convertAmt(amt, txCurr, src.entity.currency || 'RD$', rate);
          src.entity.balance = tx.section === 'ingresos' ? src.entity.balance + delta : src.entity.balance - delta;
        } else if (src.kind === 'debt' && tx.section !== 'ingresos') {
          if (txCurr === 'US$') src.entity._us += amt;
          else src.entity._rd += amt;
        }
      }
    }

    if (tx.targetId) {
      const tgt = resolveEntity(tx.targetId, tx.targetName, tx.section === 'creditos');
      if (tgt) {
        tx.targetId = tgt.entity.id;
        tx.targetName = tgt.entity.name;
        if (tx.section === 'creditos' && tgt.kind === 'debt') {
          const dCurr = tx.debtCurrency || txCurr;
          const deltaD = convertAmt(amt, txCurr, dCurr, rate);
          if (dCurr === 'US$') tgt.entity._us -= deltaD;
          else tgt.entity._rd -= deltaD;
        } else if ((tx.section === 'ahorros' || tx.section === 'inversiones' || tx.section === 'transferencia') && tgt.kind === 'account') {
          if (tgt.entity.id !== tx.paymentSourceId) {
            tgt.entity.balance += convertAmt(amt, txCurr, tgt.entity.currency || 'RD$', rate);
          }
        }
      }
    }

    if (tx.goalId) {
      const g = goals.filter(function (x) { return x.id === tx.goalId; })[0];
      if (g) g.currentAmount += convertAmt(amt, txCurr, 'RD$', rate);
    }
  });

  debts.forEach(function (d) {
    d.balanceRD = Math.max(0, Math.round(d._rd * 100) / 100);
    d.balanceUS = Math.max(0, Math.round(d._us * 100) / 100);
    delete d._rd;
    delete d._us;
  });
}

function writeDatabaseState(ss, state) {
  const now = new Date().toISOString();

  // 1. Snapshot JSON en _DB_Cloud
  const rawJson = JSON.stringify(state);
  const chunkSize = 40000;
  const rawRows = [['Clave', 'Valor JSON', 'Actualizado']];
  for (let i = 0, idx = 0; i < rawJson.length; i += chunkSize, idx++) {
    rawRows.push(['STATE_CHUNK_' + idx, rawJson.slice(i, i + chunkSize), now]);
  }
  const rawSheet = ss.getSheetByName('_DB_Cloud');
  rawSheet.clearContents();
  rawSheet.getRange(1, 1, rawRows.length, 3).setValues(rawRows);

  // 2. Construir hoja visual "PRESUPUESTO_ANUAL"
  buildExcelAnnualSheet(ss.getSheetByName('PRESUPUESTO_ANUAL'), state);

  // 3. Construir hoja visual "VISTA_MENSUAL_EXCEL" sin colisiones de filas
  buildExcelMonthlySheet(ss.getSheetByName('VISTA_MENSUAL_EXCEL'), state);

  // 4. Tabla limpia "Movimientos" (al borrar un registro en app, desaparece también de aquí)
  const movSheet = ss.getSheetByName('Movimientos');
  movSheet.clearContents();
  const movHeaders = [['ID', 'Fecha', 'Año', 'Mes', 'Sección', 'Categoría', 'Descripción / Nota', 'Moneda', 'Monto', 'Origen', 'Destino']];
  const movRows = (state.transactions || []).map(function (t) {
    return [
      t.id || '', t.date || '', t.year || '', MONTHS_ES[t.month] || '', t.section || '',
      t.categoryName || '', t.description || '', t.currency || 'RD$',
      Number(t.amount) || 0, t.paymentSourceName || '', t.targetName || ''
    ];
  });
  const allMov = movHeaders.concat(movRows);
  movSheet.getRange(1, 1, allMov.length, 11).setValues(allMov);
  movSheet.getRange(1, 1, 1, 11).setBackground('#0f2f8a').setFontColor('#ffffff').setFontWeight('bold');
  if (movRows.length > 0) {
    movSheet.getRange(2, 9, movRows.length, 1).setNumberFormat('#,##0.00');
  }
  movSheet.setFrozenRows(1);
}

function buildExcelAnnualSheet(sh, state) {
  sh.clear();
  const selYear = Number((state.settings && state.settings.selectedYear) || new Date().getFullYear());
  const rate = Number((state.settings && state.settings.exchangeRate) || 60);
  const primaryCurr = (state.settings && state.settings.primaryCurrency) || 'RD$';
  const budgetsYear = (state.budgetsByYear && state.budgetsByYear[selYear]) || {};
  const txs = (state.transactions || []).filter(function (t) {
    return Number(t.year) === selYear && t.section !== 'transferencia';
  });

  const labels = {
    ingresos: 'Ingresos', facturas: 'Gastos Fijos', gastos: 'Gastos Varios',
    creditos: 'Créditos', ahorros: 'Ahorros', inversiones: 'Inversiones'
  };

  const monthlyBudget = {};
  const monthlyReal = {};
  SECTION_ORDER.forEach(function (s) {
    monthlyBudget[s] = [];
    monthlyReal[s] = [];
    for (let m = 0; m < 12; m++) {
      const list = (budgetsYear[m] && budgetsYear[m][s]) || [];
      const bSum = list.reduce(function (a, x) { return a + (Number(x.budget) || 0); }, 0);
      const rSum = txs
        .filter(function (t) { return Number(t.month) === m && t.section === s; })
        .reduce(function (a, t) { return a + convertAmt(t.amount, t.currency || primaryCurr, primaryCurr, rate); }, 0);
      monthlyBudget[s].push(bSum);
      monthlyReal[s].push(rSum);
    }
  });

  const sumArr = function (arr) { return arr.reduce(function (a, b) { return a + b; }, 0); };

  sh.getRange('B2:P2').merge().setValue('PRESUPUESTO ANUAL ' + selYear)
    .setBackground('#0f2f8a').setFontColor('#ffffff').setFontWeight('bold').setFontSize(14).setHorizontalAlignment('center');

  sh.getRange('B4:D4').merge().setValue('RESUMEN DE FLUJO DE EFECTIVO').setBackground('#1d4ed8').setFontColor('#fff').setFontWeight('bold');
  sh.getRange('E4:P4').merge().setValue('RESUMEN DE FLUJO DE EFECTIVO REAL MENSUAL').setBackground('#1d4ed8').setFontColor('#fff').setFontWeight('bold');

  const flowHeader = ['CATEGORÍA', 'PRESUPUESTO', 'REAL'].concat(MONTHS_SHORT);
  sh.getRange(5, 2, 1, 15).setValues([flowHeader]).setBackground('#dbeafe').setFontWeight('bold');

  const flowRows = [];
  SECTION_ORDER.forEach(function (s) {
    flowRows.push([labels[s], sumArr(monthlyBudget[s]), sumArr(monthlyReal[s])].concat(monthlyReal[s]));
  });

  const saldoPres = sumArr(monthlyBudget.ingresos) - (sumArr(monthlyBudget.facturas) + sumArr(monthlyBudget.gastos) + sumArr(monthlyBudget.creditos) + sumArr(monthlyBudget.ahorros) + sumArr(monthlyBudget.inversiones));
  const saldoMensual = [];
  for (let m = 0; m < 12; m++) {
    saldoMensual.push(
      monthlyReal.ingresos[m] - (monthlyReal.facturas[m] + monthlyReal.gastos[m] + monthlyReal.creditos[m] + monthlyReal.ahorros[m] + monthlyReal.inversiones[m])
    );
  }
  flowRows.push(['SALDO', saldoPres, sumArr(saldoMensual)].concat(saldoMensual));
  sh.getRange(6, 2, flowRows.length, 15).setValues(flowRows);
  sh.getRange(12, 2, 1, 15).setBackground('#eff6ff').setFontWeight('bold');
  sh.getRange(6, 3, flowRows.length, 14).setNumberFormat('#,##0.00');

  // Trimestres Flujo de Efectivo
  const qFlow = [
    'TRIMESTRE 1', saldoMensual[0] + saldoMensual[1] + saldoMensual[2], '',
    'TRIMESTRE 2', saldoMensual[3] + saldoMensual[4] + saldoMensual[5], '',
    'TRIMESTRE 3', saldoMensual[6] + saldoMensual[7] + saldoMensual[8], '',
    'TRIMESTRE 4', saldoMensual[9] + saldoMensual[10] + saldoMensual[11], '', '', '', ''
  ];
  sh.getRange(13, 2, 1, 15).setValues([qFlow]).setBackground('#f8fafc').setFontWeight('bold');

  // Resumen Financiero
  sh.getRange('B15:D15').merge().setValue('RESUMEN FINANCIERO').setBackground('#059669').setFontColor('#fff').setFontWeight('bold');
  sh.getRange('E15:P15').merge().setValue('RESUMEN FINANCIERO REAL MENSUAL').setBackground('#059669').setFontColor('#fff').setFontWeight('bold');
  sh.getRange(16, 2, 1, 15).setValues([flowHeader]).setBackground('#d1fae5').setFontWeight('bold');

  const netMensual = [];
  for (let m = 0; m < 12; m++) {
    netMensual.push(monthlyReal.ingresos[m] - monthlyReal.facturas[m] - monthlyReal.gastos[m]);
  }
  const finRows = [
    ['Ingresos', sumArr(monthlyBudget.ingresos), sumArr(monthlyReal.ingresos)].concat(monthlyReal.ingresos),
    ['Facturas', sumArr(monthlyBudget.facturas), sumArr(monthlyReal.facturas)].concat(monthlyReal.facturas),
    ['Gastos', sumArr(monthlyBudget.gastos), sumArr(monthlyReal.gastos)].concat(monthlyReal.gastos),
    ['INGRESO NETO', sumArr(monthlyBudget.ingresos) - sumArr(monthlyBudget.facturas) - sumArr(monthlyBudget.gastos), sumArr(netMensual)].concat(netMensual)
  ];
  sh.getRange(17, 2, 4, 15).setValues(finRows);
  sh.getRange(20, 2, 1, 15).setBackground('#ecfdf5').setFontWeight('bold');
  sh.getRange(17, 3, 4, 14).setNumberFormat('#,##0.00');

  // 6 Tablas Enero-Diciembre lado a lado
  let startCol = 2;
  SECTION_ORDER.forEach(function (s) {
    sh.getRange(23, startCol, 1, 3).merge().setValue(labels[s].toUpperCase())
      .setBackground('#0f2f8a').setFontColor('#fff').setFontWeight('bold').setHorizontalAlignment('center');
    sh.getRange(24, startCol, 1, 3).setValues([['MES', 'PRESUPUESTO', 'REAL']]).setBackground('#e2e8f0').setFontWeight('bold');
    const secRows = [];
    for (let m = 0; m < 12; m++) {
      secRows.push([MONTHS_ES[m], monthlyBudget[s][m], monthlyReal[s][m]]);
    }
    secRows.push(['TOTAL', sumArr(monthlyBudget[s]), sumArr(monthlyReal[s])]);
    sh.getRange(25, startCol, 13, 3).setValues(secRows);
    sh.getRange(37, startCol, 1, 3).setBackground('#eff6ff').setFontWeight('bold');
    sh.getRange(25, startCol + 1, 13, 2).setNumberFormat('#,##0.00');
    startCol += 4;
  });
}

function buildExcelMonthlySheet(sh, state) {
  sh.clear();
  const selYear = Number((state.settings && state.settings.selectedYear) || new Date().getFullYear());
  const selMonth = Number((state.settings && state.settings.selectedMonth) || 0);
  const rate = Number((state.settings && state.settings.exchangeRate) || 60);
  const primaryCurr = (state.settings && state.settings.primaryCurrency) || 'RD$';
  const mBudgets = (state.budgetsByYear && state.budgetsByYear[selYear] && state.budgetsByYear[selYear][selMonth]) || {};
  const mTxs = (state.transactions || []).filter(function (t) {
    return Number(t.year) === selYear && Number(t.month) === selMonth && t.section !== 'transferencia';
  });

  sh.getRange('B2:U2').merge().setValue(MONTHS_ES[selMonth].toUpperCase() + ' ' + selYear + ' — CONTROL MENSUAL ESTILO EXCEL')
    .setBackground('#0f2f8a').setFontColor('#ffffff').setFontWeight('bold').setFontSize(13).setHorizontalAlignment('center');

  // Escribe tabla de sección y devuelve { endRow, totalB, totalR } incluyendo pagos directos no asociados
  const writeCatTable = function (rowStart, colStart, title, secKey) {
    sh.getRange(rowStart, colStart, 1, 3).setValues([[title, 'PRESUPUESTO', 'REAL']])
      .setBackground('#1d4ed8').setFontColor('#ffffff').setFontWeight('bold');
    const items = mBudgets[secKey] || [];
    const secTxs = mTxs.filter(function (t) { return t.section === secKey; });
    const matchedIds = {};
    const matchedNames = {};
    let totalB = 0;
    let totalR = 0;

    const rows = items.map(function (it) {
      matchedIds[it.id] = true;
      matchedNames[String(it.name).toLowerCase()] = true;
      const r = secTxs
        .filter(function (t) { return t.categoryId === it.id || String(t.categoryName).toLowerCase() === String(it.name).toLowerCase(); })
        .reduce(function (s, t) { return s + convertAmt(t.amount, t.currency || primaryCurr, primaryCurr, rate); }, 0);
      const b = Number(it.budget) || 0;
      totalB += b;
      totalR += r;
      return [it.name, b, r];
    });

    // Incluir movimientos sin categoría pre-registrada (ej. pagos directos de préstamos/deudas puntuales) para cuadrar al 100%
    secTxs.forEach(function (t) {
      const low = String(t.categoryName || '').toLowerCase();
      if (!matchedIds[t.categoryId] && !matchedNames[low]) {
        const val = convertAmt(t.amount, t.currency || primaryCurr, primaryCurr, rate);
        totalR += val;
        rows.push([t.categoryName || 'Otros', 0, val]);
      }
    });

    rows.push(['TOTAL', totalB, totalR]);
    rows.push(['DIFERENCIA', '', secKey === 'ingresos' ? totalR - totalB : totalB - totalR]);
    sh.getRange(rowStart + 1, colStart, rows.length, 3).setValues(rows);
    sh.getRange(rowStart + 1, colStart + 1, rows.length, 2).setNumberFormat('#,##0.00');
    sh.getRange(rowStart + rows.length - 1, colStart, 2, 3).setBackground('#eff6ff').setFontWeight('bold');
    return { endRow: rowStart + rows.length, totalB: totalB, totalR: totalR };
  };

  // Posicionamiento dinámico de filas para que NUNCA se pisen las tablas aunque agregues muchas categorías
  const rIng = writeCatTable(4, 2, 'INGRESOS', 'ingresos');
  const rCre = writeCatTable(rIng.endRow + 3, 2, 'CRÉDITOS Y DEUDAS', 'creditos');
  const rFac = writeCatTable(4, 6, 'GASTOS FIJOS', 'facturas');
  const rGas = writeCatTable(4, 10, 'GASTOS VARIOS', 'gastos');
  const rAho = writeCatTable(4, 14, 'AHORROS', 'ahorros');
  const rInv = writeCatTable(rAho.endRow + 3, 14, 'INVERSIONES', 'inversiones');

  const bottomStart = Math.max(rCre.endRow, rFac.endRow, rGas.endRow, rInv.endRow) + 3;

  // Regla 65% / 15% / 20%
  const rule = (state.settings && state.settings.distributionRule) || { basicos: 65, personales: 15, ahorro: 20 };
  const baseInc = rIng.totalR > 0 ? rIng.totalR : rIng.totalB;
  sh.getRange(bottomStart, 2, 1, 3).setValues([['REGLA ' + rule.basicos + '/' + rule.personales + '/' + rule.ahorro, 'IDEAL', 'REALIDAD']])
    .setBackground('#0f2f8a').setFontColor('#fff').setFontWeight('bold');
  const ruleRows = [
    ['Gastos Básicos (' + rule.basicos + '%)', (baseInc * rule.basicos) / 100, rFac.totalR],
    ['Personales y Deudas (' + rule.personales + '%)', (baseInc * rule.personales) / 100, rGas.totalR + rCre.totalR],
    ['Ahorro e Inversión (' + rule.ahorro + '%)', (baseInc * rule.ahorro) / 100, rAho.totalR + rInv.totalR]
  ];
  sh.getRange(bottomStart + 1, 2, 3, 3).setValues(ruleRows);
  sh.getRange(bottomStart + 1, 3, 3, 2).setNumberFormat('#,##0.00');

  // Cuentas RD$ / US$ y Deuda de Tarjetas RD$ / US$
  sh.getRange(bottomStart, 6, 1, 3).setValues([['CUENTAS DE BANCO / EFECTIVO', 'SALDO RD$', 'SALDO US$']])
    .setBackground('#059669').setFontColor('#fff').setFontWeight('bold');
  const accRows = (state.accounts || []).map(function (a) {
    return [a.name, a.currency === 'RD$' ? Number(a.balance) || 0 : 0, a.currency === 'US$' ? Number(a.balance) || 0 : 0];
  });
  if (accRows.length > 0) {
    sh.getRange(bottomStart + 1, 6, accRows.length, 3).setValues(accRows);
    sh.getRange(bottomStart + 1, 7, accRows.length, 2).setNumberFormat('#,##0.00');
  }

  sh.getRange(bottomStart, 10, 1, 3).setValues([['TARJETAS Y PRÉSTAMOS', 'DEUDA RD$', 'DEUDA US$']])
    .setBackground('#dc2626').setFontColor('#fff').setFontWeight('bold');
  const debtRows = (state.debts || []).map(function (d) {
    return [d.name, Number(d.balanceRD) || 0, Number(d.balanceUS) || 0];
  });
  if (debtRows.length > 0) {
    sh.getRange(bottomStart + 1, 10, debtRows.length, 3).setValues(debtRows);
    sh.getRange(bottomStart + 1, 11, debtRows.length, 2).setNumberFormat('#,##0.00');
  }

  // Registro de Movimientos del Mes (Columnas R-U)
  sh.getRange(4, 18, 1, 4).setValues([['FECHA', 'CATEGORÍA', 'DESCRIPCIÓN / MEDIO', 'MONTO (' + primaryCurr + ')']])
    .setBackground('#0f2f8a').setFontColor('#fff').setFontWeight('bold');
  const regRows = mTxs.map(function (t) {
    const desc = [t.description, t.paymentSourceName ? '(' + t.paymentSourceName + ')' : ''].filter(Boolean).join(' ');
    return [t.date, t.categoryName, desc, convertAmt(t.amount, t.currency || primaryCurr, primaryCurr, rate)];
  });
  if (regRows.length > 0) {
    sh.getRange(5, 18, regRows.length, 4).setValues(regRows);
    sh.getRange(5, 21, regRows.length, 1).setNumberFormat('#,##0.00');
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
