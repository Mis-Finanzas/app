/**
 * charts.js — Suite ejecutiva de gráficas SVG para análisis financiero y comparativo entre meses.
 */
(function (global) {
  const App = (global.MiFinanzas = global.MiFinanzas || {});

  function escapeSvg(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 1. Dona ejecutiva con montos y porcentajes
  function renderDonutChart(segments, centerTopLabel, centerBottomValue, currency = 'RD$', masked = false) {
    const total = segments.reduce((s, x) => s + (Number(x.value) || 0), 0);
    const radius = 64;
    const circumference = 2 * Math.PI * radius;

    const legendHtml =
      segments.length > 0
        ? segments
            .slice(0, 7)
            .map((seg) => {
              const pct = total > 0 ? ((seg.value / total) * 100).toFixed(1) : '0.0';
              return `
                <div class="donut-legend-item">
                  <span class="legend-dot" style="background:${seg.color}"></span>
                  <span class="legend-name" title="${escapeSvg(seg.label)}">${escapeSvg(seg.label)}</span>
                  <span class="kpi-sub">${App.formatMoney(seg.value, currency, masked)}</span>
                  <span class="legend-pct">${pct}%</span>
                </div>`;
            })
            .join('')
        : `<div class="kpi-sub">Sin datos registrados en este período todavía.</div>`;

    if (total <= 0) {
      return `
        <div class="donut-container">
          <svg viewBox="0 0 170 170" class="donut-svg">
            <circle cx="85" cy="85" r="${radius}" fill="none" stroke="var(--surface-3)" stroke-width="18" />
            <text x="85" y="79" text-anchor="middle" class="donut-label">${escapeSvg(centerTopLabel)}</text>
            <text x="85" y="100" text-anchor="middle" class="donut-value">${escapeSvg(centerBottomValue)}</text>
          </svg>
          <div class="donut-legend">${legendHtml}</div>
        </div>`;
    }

    let cumulative = 0;
    const arcs = segments
      .filter((seg) => seg.value > 0)
      .map((seg) => {
        const fraction = seg.value / total;
        const dash = Math.max(fraction * circumference - 1.5, 1);
        const offset = -cumulative * circumference;
        cumulative += fraction;
        return `
          <circle
            cx="85" cy="85" r="${radius}"
            fill="none"
            stroke="${seg.color}"
            stroke-width="18"
            stroke-dasharray="${dash} ${circumference}"
            stroke-dashoffset="${offset}"
            transform="rotate(-90 85 85)"
          >
            <title>${escapeSvg(seg.label)}: ${App.formatMoney(seg.value, currency, masked)} (${(fraction * 100).toFixed(1)}%)</title>
          </circle>`;
      })
      .join('');

    return `
      <div class="donut-container">
        <svg viewBox="0 0 170 170" class="donut-svg">
          <circle cx="85" cy="85" r="${radius}" fill="none" stroke="var(--surface-3)" stroke-width="18" />
          ${arcs}
          <text x="85" y="79" text-anchor="middle" class="donut-label">${escapeSvg(centerTopLabel)}</text>
          <text x="85" y="100" text-anchor="middle" class="donut-value">${escapeSvg(centerBottomValue)}</text>
        </svg>
        <div class="donut-legend">${legendHtml}</div>
      </div>`;
  }

  // 2. Gráfica Comparativa Mes Actual vs Otro Mes (Ingresos, Gastos Fijos, Gastos Varios, Deudas, Ahorro)
  function renderMonthComparisonChart(comp, currency = 'RD$', masked = false) {
    const rows = [
      { label: 'Ingresos Totales', data: comp.ingresos, color: '#059669', invertGood: false },
      { label: 'Gastos Fijos', data: comp.facturas, color: '#2563eb', invertGood: true },
      { label: 'Gastos Varios', data: comp.gastos, color: '#d97706', invertGood: true },
      { label: 'Abonos a Deudas', data: comp.creditos, color: '#dc2626', invertGood: true },
      { label: 'Ahorro + Inversión', data: comp.ahorroInversion, color: '#0d9488', invertGood: false }
    ];

    const maxVal = Math.max(
      1,
      ...rows.flatMap((r) => [r.data.current, r.data.previous])
    );

    return `
      <div class="comp-bar-group">
        ${rows
          .map((r) => {
            const wCurr = Math.min(100, (r.data.current / maxVal) * 100);
            const wPrev = Math.min(100, (r.data.previous / maxVal) * 100);
            const sign = r.data.diff > 0 ? '+' : '';
            const isPositiveOutcome = r.invertGood ? r.data.diff <= 0 : r.data.diff >= 0;
            const pillClass = r.data.diff === 0 ? 'delta-warn' : isPositiveOutcome ? 'delta-up' : 'delta-down';

            return `
              <div class="comp-row">
                <div class="comp-row-head">
                  <span>${escapeSvg(r.label)}</span>
                  <span class="delta-pill ${pillClass}">
                    ${sign}${App.formatMoney(r.data.diff, currency, masked)} (${sign}${r.data.pct}%)
                  </span>
                </div>
                <div class="comp-dual-bars">
                  <div class="comp-bar-line">
                    <span style="width:92px;">${escapeSvg(comp.currentLabel.split(' ')[0])}</span>
                    <div class="comp-bar-track">
                      <div class="comp-bar-fill" style="width:${Math.max(wCurr, r.data.current > 0 ? 3 : 0)}%; background:${r.color}"></div>
                    </div>
                    <strong style="min-width:95px; text-align:right; color:var(--text);">${App.formatMoney(r.data.current, currency, masked)}</strong>
                  </div>
                  <div class="comp-bar-line">
                    <span style="width:92px;">${escapeSvg(comp.previousLabel.split(' ')[0])}</span>
                    <div class="comp-bar-track">
                      <div class="comp-bar-fill" style="width:${Math.max(wPrev, r.data.previous > 0 ? 3 : 0)}%; background:rgba(100,116,139,0.45)"></div>
                    </div>
                    <span style="min-width:95px; text-align:right;">${App.formatMoney(r.data.previous, currency, masked)}</span>
                  </div>
                </div>
              </div>`;
          })
          .join('')}
      </div>
    `;
  }

  // 3. Gráfica Presupuesto vs Real por Sección (Toma de Decisiones)
  function renderBudgetVsActualChart(monthSummary, currency = 'RD$', masked = false) {
    const keys = ['ingresos', 'facturas', 'gastos', 'ahorros', 'inversiones'];
    if (monthSummary.sections.creditos && monthSummary.sections.creditos.real > 0) {
      keys.splice(3, 0, 'creditos');
    }
    const maxVal = Math.max(
      1,
      ...keys.flatMap((k) => [monthSummary.sections[k].budget, monthSummary.sections[k].real])
    );

    return `
      <div class="comp-bar-group">
        ${keys
          .map((k) => {
            const s = monthSummary.sections[k];
            const wBud = (s.budget / maxVal) * 100;
            const wReal = (s.real / maxVal) * 100;
            const over = k !== 'ingresos' && s.budget > 0 && s.real > s.budget;
            return `
              <div class="comp-row">
                <div class="comp-row-head">
                  <span>${escapeSvg(s.label)}</span>
                  <span class="kpi-sub">
                    Real: <strong class="${over ? 'text-danger' : ''}" style="color:var(--text)">${App.formatMoney(s.real, currency, masked)}</strong> / Presup.: ${App.formatMoney(s.budget, currency, masked)}
                  </span>
                </div>
                <div class="comp-dual-bars">
                  <div class="comp-bar-line">
                    <span style="width:76px;">Real</span>
                    <div class="comp-bar-track">
                      <div class="comp-bar-fill" style="width:${Math.max(wReal, s.real > 0 ? 3 : 0)}%; background:${over ? 'var(--danger)' : s.color}"></div>
                    </div>
                  </div>
                  <div class="comp-bar-line">
                    <span style="width:76px;">Presup.</span>
                    <div class="comp-bar-track">
                      <div class="comp-bar-fill" style="width:${Math.max(wBud, s.budget > 0 ? 3 : 0)}%; background:rgba(148,163,184,0.45)"></div>
                    </div>
                  </div>
                </div>
              </div>`;
          })
          .join('')}
      </div>
    `;
  }

  // 4. Barras Comparativas de los 12 Meses (Ingresos vs Gastos vs Ahorro)
  function renderAnnualBarChart(annualSummary, currency = 'RD$') {
    const months = annualSummary.months;
    const maxVal = Math.max(
      1,
      ...months.map((m) => Math.max(m.totalIncomeReal, m.totalExpensesReal, m.totalSavingsReal, 1))
    );

    const chartHeight = 150;
    const barsHtml = months
      .map((m, idx) => {
        const incH = Math.round((m.totalIncomeReal / maxVal) * chartHeight);
        const expH = Math.round((m.totalExpensesReal / maxVal) * chartHeight);
        const savH = Math.round((m.totalSavingsReal / maxVal) * chartHeight);

        return `
          <div class="annual-bar-col" data-JumpMonth="${idx}" title="${m.monthName}: Ingresos ${App.formatMoney(m.totalIncomeReal, currency)} | Gastos ${App.formatMoney(m.totalExpensesReal, currency)} | Ahorro/Inv ${App.formatMoney(m.totalSavingsReal, currency)}">
            <div class="annual-bars-pair" style="height:${chartHeight}px">
              <div class="bar-income" style="height:${Math.max(incH, m.totalIncomeReal > 0 ? 5 : 2)}px"></div>
              <div class="bar-outflow" style="height:${Math.max(expH, m.totalExpensesReal > 0 ? 5 : 2)}px"></div>
              <div class="bar-saving" style="height:${Math.max(savH, m.totalSavingsReal > 0 ? 5 : 2)}px"></div>
            </div>
            <span class="annual-bar-label">${App.MONTHS_SHORT[idx]}</span>
          </div>`;
      })
      .join('');

    return `
      <div class="annual-chart-wrapper">
        <div class="annual-chart-legend">
          <span><i class="legend-dot" style="background:var(--income)"></i> Ingresos</span>
          <span><i class="legend-dot" style="background:var(--danger)"></i> Gastos Fijos + Varios</span>
          <span><i class="legend-dot" style="background:var(--primary)"></i> Ahorro + Inversión</span>
        </div>
        <div class="annual-bars-grid">${barsHtml}</div>
      </div>`;
  }

  function compactAxisValue(val, masked = false) {
    if (masked) return '•••';
    const abs = Math.abs(Number(val) || 0);
    const sign = val < 0 ? '-' : '';
    if (abs >= 1000000) return `${sign}${(abs / 1000000).toFixed(1)}M`;
    if (abs >= 1000) return `${sign}${Math.round(abs / 1000)}k`;
    return `${sign}${Math.round(abs)}`;
  }

  // 5. Gráfica Multilínea de Tendencia de Ingresos por Categoría Individual + Línea de Total
  function renderIncomeCategoryTrendsChart(trendData, options = {}) {
    const {
      mode = 'real', // 'real' | 'budget'
      hiddenKeys = new Set(),
      currency = 'RD$',
      masked = false
    } = options;

    const pickValues = (series) => (mode === 'budget' ? series.monthlyBudget : series.monthlyReal);
    const pickAnnual = (series) => (mode === 'budget' ? series.annualBudget : series.annualReal);

    // Mostrar siempre las categorías mensuales principales + cualquier bono/extra con monto > 0
    const mainCoreNames = new Set([
      '1ra quincena edesur',
      '2da quincena edesur',
      'sueldo unphu',
      'otros',
      'aporte luz común',
      'pago extra edesur'
    ]);

    const visibleCategoryPool = (trendData.categories || []).filter((c) => {
      const annualAmt = pickAnnual(c);
      if (annualAmt > 0) return true;
      if (!c.decOnly && mainCoreNames.has(c.key)) return true;
      return !c.decOnly;
    });

    const allSeries = [trendData.totalReal, ...visibleCategoryPool];
    const activeSeries = allSeries.filter((s) => s && !hiddenKeys.has(s.key));

    const allValues = activeSeries.flatMap((s) => pickValues(s));
    const minV = 0;
    const rawMax = Math.max(0, ...allValues);
    const maxV = rawMax > 0 ? rawMax * 1.08 : 100000;
    const span = Math.max(1, maxV - minV);

    const w = 680;
    const h = 205;
    const padLeft = 52;
    const padRight = 20;
    const padTop = 18;
    const padBottom = 26;
    const usableW = w - padLeft - padRight;
    const usableH = h - padTop - padBottom;

    const yTicks = [0, 0.33, 0.66, 1].map((f) => {
      const val = minV + f * (rawMax > 0 ? rawMax : 0);
      const y = rawMax > 0 ? padTop + usableH - ((val - minV) / span) * usableH : padTop + usableH * (1 - f);
      return { val: rawMax > 0 ? val : 0, y };
    });

    const gridSvg = yTicks
      .map(
        (t, idx) => `
        <line x1="${padLeft}" y1="${t.y.toFixed(1)}" x2="${w - padRight}" y2="${t.y.toFixed(1)}"
          stroke="${idx === 0 ? 'var(--border-strong)' : 'var(--border)'}"
          stroke-dasharray="${idx === 0 ? '' : '4 4'}" />
        <text x="${padLeft - 8}" y="${(t.y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="9.5" font-weight="600">
          ${rawMax > 0 || idx === 0 ? escapeSvg(compactAxisValue(t.val, masked)) : ''}
        </text>`
      )
      .join('');

    // Dibujar primero las categorías individuales y encima la línea maestra del Total para máxima claridad
    const orderedDraw = [
      ...activeSeries.filter((s) => !s.isTotal),
      ...activeSeries.filter((s) => s.isTotal)
    ];

    const seriesSvg = orderedDraw
      .map((s) => {
        const vals = pickValues(s);
        const pts = vals.map((v, i) => {
          const x = padLeft + (i / 11) * usableW;
          const y = rawMax > 0 ? padTop + usableH - ((v - minV) / span) * usableH : padTop + usableH;
          const prev = i > 0 ? vals[i - 1] : v;
          const delta = v - prev;
          return { x, y, v, delta, idx: i, monthLabel: App.MONTHS_SHORT[i], fullMonth: App.MONTHS[i] };
        });

        const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const baseZeroY = padTop + usableH;
        const areaHtml =
          s.isTotal && rawMax > 0
            ? `<polygon points="${pts[0].x.toFixed(1)},${baseZeroY.toFixed(1)} ${polyline} ${pts[11].x.toFixed(1)},${baseZeroY.toFixed(1)}" fill="rgba(29, 78, 216, 0.08)" />`
            : '';

        const strokeW = s.isTotal ? '3.3' : '2.1';
        const dashAttr = s.isTotal ? '' : '';
        const dotR = s.isTotal ? '4.3' : '3.3';

        const circles = pts
          .map((p) => {
            const deltaStr =
              p.idx === 0
                ? 'Inicio del año'
                : p.delta === 0
                ? 'Sin variación vs mes anterior'
                : `Variación vs ${App.MONTHS_SHORT[p.idx - 1]}: ${p.delta > 0 ? '+' : ''}${App.formatMoney(p.delta, currency, masked)}`;
            return `
              <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${dotR}" fill="${s.color}" stroke="var(--surface-1)" stroke-width="1.2">
                <title>${escapeSvg(p.fullMonth)} — ${escapeSvg(s.name)}: ${App.formatMoney(p.v, currency, masked)} (${escapeSvg(deltaStr)})</title>
              </circle>`;
          })
          .join('');

        return `
          <g class="inc-trend-series">
            ${areaHtml}
            <polyline points="${polyline}" fill="none" stroke="${s.color}" stroke-width="${strokeW}" ${dashAttr} stroke-linecap="round" stroke-linejoin="round" />
            ${circles}
          </g>`;
      })
      .join('');

    const monthLabelsSvg = App.MONTHS_SHORT.map((mLbl, i) => {
      const x = padLeft + (i / 11) * usableW;
      return `<text x="${x.toFixed(1)}" y="${h - 5}" text-anchor="middle" fill="var(--text-muted)" font-size="10" font-weight="700">${mLbl}</text>`;
    }).join('');

    const legendPillsHtml = allSeries
      .map((s) => {
        const isHidden = hiddenKeys.has(s.key);
        const annualVal = pickAnnual(s);
        return `
          <button type="button" class="trend-legend-pill ${isHidden ? 'is-muted' : ''} ${s.isTotal ? 'is-total' : ''}" data-toggle-inc-line="${escapeSvg(s.key)}" title="Clic para mostrar u ocultar esta línea">
            <span class="legend-line-swatch" style="background:${s.color}; height:${s.isTotal ? '4px' : '3px'}"></span>
            <span class="trend-pill-name">${escapeSvg(s.name)}</span>
            <strong class="trend-pill-val">${App.formatMoney(annualVal, currency, masked)}</strong>
          </button>`;
      })
      .join('');

    return `
      <div class="income-trends-wrap">
        <div class="trend-legend-grid">
          ${legendPillsHtml}
        </div>
        <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto; overflow:visible;">
          ${gridSvg}
          ${seriesSvg}
          ${monthLabelsSvg}
        </svg>
        <div class="kpi-sub" style="margin-top:6px;">
          Pasa el cursor o toca cualquier punto mensual para ver el monto exacto y cuánto varió frente al mes anterior. Haz clic en las etiquetas superiores para encender o apagar líneas individuales.
        </div>
      </div>
    `;
  }

  // 6. Curva SVG de Tendencia Mensual del Flujo de Efectivo / Ingreso Neto Operativo
  function renderCashflowTrendChart(annualSummary, currency = 'RD$') {
    const values = annualSummary.months.map((m) => m.netIncomeReal);
    const minV = Math.min(0, ...values);
    const maxV = Math.max(1, ...values);
    const span = Math.max(1, maxV - minV);

    const w = 560;
    const h = 150;
    const padX = 26;
    const padY = 22;
    const usableW = w - padX * 2;
    const usableH = h - padY * 2;

    const pts = values.map((v, i) => {
      const x = padX + (i / 11) * usableW;
      const y = padY + usableH - ((v - minV) / span) * usableH;
      return { x, y, v, label: App.MONTHS_SHORT[i] };
    });

    const zeroY = padY + usableH - ((0 - minV) / span) * usableH;
    const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaPoints = `${pts[0].x.toFixed(1)},${zeroY.toFixed(1)} ${polyline} ${pts[11].x.toFixed(1)},${zeroY.toFixed(1)}`;

    return `
      <svg viewBox="0 0 ${w} ${h + 18}" style="width:100%; height:auto;">
        <line x1="${padX}" y1="${zeroY}" x2="${w - padX}" y2="${zeroY}" stroke="var(--border-strong)" stroke-dasharray="4 4" />
        <polygon points="${areaPoints}" fill="rgba(29, 78, 216, 0.12)" />
        <polyline points="${polyline}" fill="none" stroke="var(--primary)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
        ${pts
          .map(
            (p) => `
          <circle cx="${p.x}" cy="${p.y}" r="4.2" fill="${p.v < 0 ? 'var(--danger)' : 'var(--primary)'}">
            <title>${p.label}: ${App.formatMoney(p.v, currency)}</title>
          </circle>
          <text x="${p.x}" y="${h + 12}" text-anchor="middle" fill="var(--text-muted)" font-size="10" font-weight="700">${p.label}</text>`
          )
          .join('')}
      </svg>
    `;
  }

  // 7. Gráfica Especializada: Comparativo Gasto Real vs. Presupuesto (por Categoría y 12 Meses)
  function renderExpenseVsBudgetChart(monthSummary, annualSummary, options = {}) {
    const {
      filter = 'all', // 'all' | 'facturas' | 'gastos' | 'all_outflows' | 'annual12'
      maxItems = 100,
      currency = 'RD$',
      masked = false
    } = options;

    if (filter === 'annual12' && annualSummary && Array.isArray(annualSummary.months)) {
      const months = annualSummary.months;
      const totBudYear = months.reduce((s, m) => s + (Number(m.totalExpensesBudget) || 0), 0);
      const totRealYear = months.reduce((s, m) => s + (Number(m.totalExpensesReal) || 0), 0);
      const diffYear = totBudYear - totRealYear;
      const isOverYear = totBudYear > 0 && totRealYear > totBudYear;

      const rawMax = Math.max(
        1,
        ...months.flatMap((m) => [Number(m.totalExpensesBudget) || 0, Number(m.totalExpensesReal) || 0])
      );
      const maxV = rawMax > 1 ? rawMax * 1.1 : 10000;

      const w = 680;
      const h = 210;
      const padLeft = 52;
      const padRight = 18;
      const padTop = 18;
      const padBottom = 28;
      const usableW = w - padLeft - padRight;
      const usableH = h - padTop - padBottom;
      const colSlot = usableW / 12;

      const gridLines = [0, 0.33, 0.66, 1]
        .map((f, idx) => {
          const val = rawMax > 1 ? f * rawMax : 0;
          const y = rawMax > 1 ? padTop + usableH - (val / maxV) * usableH : padTop + usableH * (1 - f);
          return `
            <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${w - padRight}" y2="${y.toFixed(1)}"
              stroke="${idx === 0 ? 'var(--border-strong)' : 'var(--border)'}"
              stroke-dasharray="${idx === 0 ? '' : '4 4'}" />
            <text x="${padLeft - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="9.5" font-weight="600">
              ${rawMax > 1 || idx === 0 ? escapeSvg(compactAxisValue(val, masked)) : ''}
            </text>`;
        })
        .join('');

      const colsSvg = months
        .map((m, idx) => {
          const bud = Number(m.totalExpensesBudget) || 0;
          const real = Number(m.totalExpensesReal) || 0;
          const over = bud > 0 && real > bud;
          const cx = padLeft + idx * colSlot + colSlot / 2;
          const barW = Math.min(14, Math.max(8, colSlot * 0.28));

          const hBud = rawMax > 1 ? Math.max(bud > 0 ? 3 : 1, (bud / maxV) * usableH) : 2;
          const hReal = rawMax > 1 ? Math.max(real > 0 ? 3 : 1, (real / maxV) * usableH) : 2;
          const yBud = padTop + usableH - hBud;
          const yReal = padTop + usableH - hReal;
          const realFill = over ? '#ff1744' : '#10b981';
          const diffM = bud - real;
          const statusTip = over
            ? `Excedido por ${App.formatMoney(Math.abs(diffM), currency, masked)}`
            : `Disponible ${App.formatMoney(Math.max(0, diffM), currency, masked)}`;

          return `
            <g class="exp-vs-bud-col" data-JumpMonth="${idx}" style="cursor:pointer;">
              <rect x="${(cx - barW - 1.5).toFixed(1)}" y="${yBud.toFixed(1)}" width="${barW.toFixed(1)}" height="${hBud.toFixed(1)}" rx="3" fill="#94a3b8" opacity="0.72">
                <title>${escapeSvg(m.monthName)} — Presupuesto: ${App.formatMoney(bud, currency, masked)} | Gasto Real: ${App.formatMoney(real, currency, masked)} (${escapeSvg(statusTip)})</title>
              </rect>
              <rect x="${(cx + 1.5).toFixed(1)}" y="${yReal.toFixed(1)}" width="${barW.toFixed(1)}" height="${hReal.toFixed(1)}" rx="3" fill="${realFill}">
                <title>${escapeSvg(m.monthName)} — Gasto Real: ${App.formatMoney(real, currency, masked)} vs Presupuesto: ${App.formatMoney(bud, currency, masked)} (${escapeSvg(statusTip)})</title>
              </rect>
              <text x="${cx.toFixed(1)}" y="${h - 7}" text-anchor="middle" fill="var(--text-muted)" font-size="10" font-weight="700">${App.MONTHS_SHORT[idx]}</text>
            </g>`;
        })
        .join('');

      return `
        <div class="exp-vs-bud-wrap">
          <div class="dual-balances-grid" style="grid-template-columns:repeat(3, 1fr); border-top:none; padding-top:0; margin-bottom:10px;">
            <div class="currency-box">
              <small>Presupuesto Anual Gastos</small>
              <strong>${App.formatMoney(totBudYear, currency, masked)}</strong>
            </div>
            <div class="currency-box">
              <small>Gasto Real Acumulado</small>
              <strong class="${isOverYear ? 'text-danger' : 'text-positive'}">${App.formatMoney(totRealYear, currency, masked)}</strong>
            </div>
            <div class="currency-box">
              <small>${isOverYear ? 'Exceso Anual' : 'Margen Disponible'}</small>
              <strong class="${isOverYear ? 'text-danger' : 'text-positive'}">${App.formatMoney(Math.abs(diffYear), currency, masked)}</strong>
            </div>
          </div>

          <div class="annual-chart-legend" style="margin-bottom:6px;">
            <span><i class="legend-dot" style="background:#94a3b8"></i> Presupuesto de Gastos</span>
            <span><i class="legend-dot" style="background:#10b981"></i> Gasto Real (en presupuesto)</span>
            <span><i class="legend-dot" style="background:#ff1744"></i> Gasto Real (excedido)</span>
          </div>

          <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto;">
            ${gridLines}
            ${colsSvg}
          </svg>
        </div>`;
    }

    // Modo mensual por categorías ('all' | 'facturas' | 'gastos' | 'ahorros_inv')
    const isSavingsMode = filter === 'ahorros_inv' || filter === 'all_outflows';
    const targetSections =
      filter === 'facturas'
        ? ['facturas']
        : filter === 'gastos'
        ? ['gastos']
        : isSavingsMode
        ? ['ahorros', 'inversiones']
        : ['facturas', 'gastos'];

    let totalBud = 0;
    let totalReal = 0;
    let unbudgetedReal = 0;
    let unbudgetedCount = 0;
    const allItems = [];

    for (const sec of targetSections) {
      const secObj = monthSummary.sections[sec];
      if (!secObj) continue;
      totalBud += Number(secObj.budget) || 0;
      totalReal += Number(secObj.real) || 0;
      for (const it of secObj.items) {
        if (!isSavingsMode && (Number(it.budget) || 0) === 0 && (Number(it.real) || 0) > 0) {
          unbudgetedReal += Number(it.real) || 0;
          unbudgetedCount += 1;
        }
        allItems.push({
          ...it,
          sectionKey: sec,
          sectionLabel: secObj.label
        });
      }
    }

    const activeItems = allItems
      .filter((it) => it.budget > 0 || it.real > 0)
      .sort((a, b) => {
        if (!isSavingsMode && a.isOver !== b.isOver) return a.isOver ? -1 : 1;
        return Math.max(b.real, b.budget) - Math.max(a.real, a.budget);
      })
      .slice(0, maxItems);

    const diffTotal = totalBud - totalReal;
    const isTotalOver = !isSavingsMode && totalBud > 0 && totalReal > totalBud;
    const execPct = totalBud > 0 ? ((totalReal / totalBud) * 100).toFixed(1) : totalReal > 0 ? '100.0' : '0.0';

    const summaryBarPct = isTotalOver ? 100 : totalBud > 0 ? Math.min(100, (totalReal / totalBud) * 100) : totalReal > 0 ? 100 : 0;

    const headerKpisHtml = `
      <div class="dual-balances-grid" style="grid-template-columns:repeat(3, 1fr); border-top:none; padding-top:0; margin-bottom:10px;">
        <div class="currency-box">
          <small>${isSavingsMode ? 'Meta del Mes' : 'Presupuesto'}</small>
          <strong>${App.formatMoney(totalBud, currency, masked)}</strong>
        </div>
        <div class="currency-box">
          <small>${isSavingsMode ? 'Ahorrado / Inv.' : 'Gasto Real'} (${execPct}%)</small>
          <strong class="${isTotalOver ? 'text-danger' : 'text-positive'}">${App.formatMoney(totalReal, currency, masked)}</strong>
        </div>
        <div class="currency-box">
          <small>${isSavingsMode ? (totalReal >= totalBud ? 'Meta Superada' : 'Falta por Ahorrar') : isTotalOver ? 'Excedido por' : 'Disponible'}</small>
          <strong class="${isTotalOver ? 'text-danger' : 'text-positive'}">${App.formatMoney(Math.abs(diffTotal), currency, masked)}</strong>
        </div>
      </div>
      <div style="margin-bottom:${unbudgetedCount > 0 ? '8px' : '14px'};">
        <div class="progress-track" style="height:11px;">
          <div class="progress-fill ${isTotalOver ? 'bar-exceeded' : 'bar-available'}" style="width:${summaryBarPct}%"></div>
        </div>
      </div>
      ${
        unbudgetedCount > 0
          ? `<div class="kpi-sub" style="margin-bottom:12px; color:var(--warning); font-weight:600;">
               Nota: ${App.formatMoney(unbudgetedReal, currency, masked)} corresponden a ${unbudgetedCount} categoría(s) con Presupuesto en RD$ 0.00 ("Sin presupuesto"). Asígnales presupuesto o pulsa "Cargar montos Excel" para compararlas.
             </div>`
          : ''
      }
    `;

    if (activeItems.length === 0) {
      return `
        <div class="exp-vs-bud-wrap">
          ${headerKpisHtml}
          <div class="empty-hint">
            Aún no hay montos presupuestados ni gastos registrados en ${escapeSvg(monthSummary.monthName)} para esta vista.
            Asigna presupuesto o pulsa <strong>Cargar montos Excel</strong> para comparar barra a barra.
          </div>
        </div>`;
    }

    const maxItemVal = Math.max(
      1,
      ...activeItems.flatMap((it) => [it.budget, it.real])
    );

    const rowsHtml = activeItems
      .map((it) => {
        const wReal = Math.min(100, (it.real / maxItemVal) * 100);
        const wBud = Math.min(100, (it.budget / maxItemVal) * 100);
        const over = it.budget > 0 && it.real > it.budget;
        const badgeText = over
          ? `Excedido +${App.formatMoney(Math.abs(it.diff), currency, masked)} (${it.pct.toFixed(0)}%)`
          : it.budget > 0
          ? `Disponible ${App.formatMoney(it.diff, currency, masked)} (${it.pct.toFixed(0)}%)`
          : 'Sin presupuesto';
        const pillClass = over ? 'delta-down' : it.budget > 0 ? 'delta-up' : 'delta-warn';

        return `
          <div class="comp-row" style="padding:8px 10px; border-radius:10px; background:${over ? 'rgba(255,23,68,0.07)' : 'var(--surface-2)'}; border:1px solid ${over ? '#ff1744' : 'var(--border)'};">
            <div class="comp-row-head">
              <span>${escapeSvg(it.icon)} ${escapeSvg(it.name)} <small style="color:var(--text-muted); font-weight:500;">(${escapeSvg(it.sectionLabel)})</small></span>
              <span class="delta-pill ${pillClass}">${badgeText}</span>
            </div>
            <div class="comp-dual-bars">
              <div class="comp-bar-line">
                <span style="width:74px; font-weight:700; color:var(--text);">Gasto Real</span>
                <div class="comp-bar-track" style="height:10px;">
                  <div class="progress-fill ${over ? 'bar-exceeded' : 'bar-available'}" style="width:${Math.max(wReal, it.real > 0 ? 3 : 0)}%"></div>
                </div>
                <strong class="${over ? 'text-danger' : ''}" style="min-width:96px; text-align:right; color:var(--text);">${App.formatMoney(it.real, currency, masked)}</strong>
              </div>
              <div class="comp-bar-line">
                <span style="width:74px;">Presupuesto</span>
                <div class="comp-bar-track" style="height:8px;">
                  <div class="comp-bar-fill" style="width:${Math.max(wBud, it.budget > 0 ? 3 : 0)}%; background:#94a3b8"></div>
                </div>
                <span style="min-width:96px; text-align:right;">${App.formatMoney(it.budget, currency, masked)}</span>
              </div>
            </div>
          </div>`;
      })
      .join('');

    return `
      <div class="exp-vs-bud-wrap">
        ${headerKpisHtml}
        <div class="comp-bar-group" style="max-height:420px; overflow-y:auto; padding-right:4px;">
          ${rowsHtml}
        </div>
      </div>`;
  }

  App.renderDonutChart = renderDonutChart;
  App.renderMonthComparisonChart = renderMonthComparisonChart;
  App.renderBudgetVsActualChart = renderBudgetVsActualChart;
  App.renderAnnualBarChart = renderAnnualBarChart;
  App.renderIncomeCategoryTrendsChart = renderIncomeCategoryTrendsChart;
  App.renderCashflowTrendChart = renderCashflowTrendChart;
  App.renderExpenseVsBudgetChart = renderExpenseVsBudgetChart;
})(window);
