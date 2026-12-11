# Mi Presupuesto — App Móvil (PWA) + Base de Datos en Google Sheets

Aplicación progresiva instalable (PWA) inspirada en la rapidez visual de **Spendee** y combinada con el control completo de presupuesto mensual/anual, cuentas multi-moneda (`RD$` / `US$`), tarjetas de crédito y base de datos directa en **Google Sheets**.

## Cómo verla en tu PC ahora mismo
Haz doble clic en **`iniciar_app.bat`** dentro de esta carpeta (`App Gasto Personales` en tu Escritorio), o abre `http://localhost:8080`.

## Qué incluye la aplicación (inicia 100% en blanco)
1. **Presupuesto del Mes (`Mes`)**:
   - Creas categorías con monto presupuestado e ícono en 6 bloques: **Ingresos, Facturas y Fijos, Gastos Variables, Créditos y Deudas, Ahorros e Inversiones**.
   - Cada vez que registras un gasto o ingreso en su categoría, **se suma automáticamente** y la barra visual te muestra cuánto queda disponible o se pone en **rojo** si te estás saliendo del presupuesto.
   - **Regla 65% / 15% / 20% configurable** con comparativa Ideal vs Real y gráfico de dona interactivo.
   - **Copiar Presupuesto** de un mes al siguiente o a todo el año (incluyendo partidas extra de diciembre como Doble Sueldo).
2. **Movimientos (`Gastos`)**:
   - Botón `+` flotante rápido en el teléfono para anotar gastos, ingresos, pagos de facturas o abonos a tarjetas en segundos.
3. **Cuentas y Tarjetas (`Cuentas`)**:
   - Cuentas bancarias y efectivo en `RD$` y `US$`, más tarjetas de crédito y préstamos con cálculo automático de saldos y deuda.
4. **Resumen Anual (`Anual`)**:
   - Flujo de efectivo de Enero a Diciembre, trimestres y gráfico anual comparativo.
5. **Base de Datos en Google Sheets (`Sheets`)**:
   - Conecta tu propia hoja de Google Sheets usando el script incluido en `google-apps-script/Code.gs` (puedes copiarlo con un clic desde la pestaña `Google Sheets BD` de la app).
