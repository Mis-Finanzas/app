/**
 * sync.js — Motor de sincronización bidireccional auditado (PC ↔ Celular ↔ Google Sheets)
 * Garantías de Calidad (QA):
 * 1. Cola serializada con bloqueo (inFlightPromise) para evitar carreras entre lecturas y escrituras simultáneas.
 * 2. Envío inmediato (200ms) en creaciones y borrados + keepalive/pagehide al bloquear el celular o cerrar pestaña.
 * 3. Fusión inteligente bidireccional (action: 'sync'): envía cambios y tombstones locales, Google Sheets fusiona con
 *    lo que haya subido el otro dispositivo (celular o PC), regenera las hojas estilo Excel y devuelve el estado unificado.
 */
(function (global) {
  const App = (global.MiFinanzas = global.MiFinanzas || {});
  const SYNC_CONFIG_KEY = 'mi_finanzas_gsheets_config_v2';

  class GoogleSheetsSync {
    constructor() {
      this.config = this.loadConfig();
      this.status = this.isConfigured() ? 'idle' : 'unconfigured';
      this.lastError = '';
      this.sheetName = this.config.sheetName || '';
      this.sheetUrl = this.config.sheetUrl || '';
      this.debounceTimer = null;
      this.autoPollTimer = null;
      this.isApplyingRemote = false;
      this.inFlightPromise = null;
      this.queuedPushAfterFlight = false;
      this.statusListeners = new Set();

      App.store.subscribe((state) => {
        if (this.isApplyingRemote) return;
        if (state.syncMeta?.pendingChanges && this.isConfigured()) {
          const action = state.syncMeta?.lastSyncAction;
          const delay = action === 'delete' || action === 'create' || action === 'reset' ? 180 : 650;
          this.schedulePush(delay);
        }
      });

      window.addEventListener('online', () => {
        if (this.isConfigured()) this.forceBidirectionalSync();
      });

      window.addEventListener('focus', () => {
        if (this.isConfigured()) this.forceBidirectionalSync();
      });

      document.addEventListener('visibilitychange', () => {
        if (!this.isConfigured()) return;
        if (document.visibilityState === 'hidden' && App.store.state.syncMeta?.pendingChanges) {
          this.flushBeforeUnload();
        } else if (document.visibilityState === 'visible') {
          this.forceBidirectionalSync();
        }
      });

      window.addEventListener('pagehide', () => {
        if (this.isConfigured() && App.store.state.syncMeta?.pendingChanges) {
          this.flushBeforeUnload();
        }
      });

      // Auto-sincronización periódica cada 25s cuando la ventana está abierta y visible (ej. PC abierta mientras usas el celular)
      this.autoPollTimer = setInterval(() => {
        if (
          this.isConfigured() &&
          navigator.onLine &&
          document.visibilityState === 'visible' &&
          !this.inFlightPromise
        ) {
          this.forceBidirectionalSync();
        }
      }, 25000);
    }

    loadConfig() {
      try {
        const raw = localStorage.getItem(SYNC_CONFIG_KEY);
        if (!raw) return { webAppUrl: '', pin: '', autoSync: true, sheetName: '', sheetUrl: '' };
        return { webAppUrl: '', pin: '', autoSync: true, sheetName: '', sheetUrl: '', ...JSON.parse(raw) };
      } catch {
        return { webAppUrl: '', pin: '', autoSync: true, sheetName: '', sheetUrl: '' };
      }
    }

    saveConfig(partial) {
      this.config = { ...this.config, ...partial };
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(this.config));
      this.setStatus(this.isConfigured() ? 'idle' : 'unconfigured');
    }

    isConfigured() {
      return Boolean(this.config.webAppUrl && this.config.webAppUrl.startsWith('https://script.google.com/'));
    }

    onStatusChange(fn) {
      this.statusListeners.add(fn);
      return () => this.statusListeners.delete(fn);
    }

    setStatus(status, error = '') {
      this.status = status;
      this.lastError = error;
      for (const fn of this.statusListeners) {
        try {
          fn({
            status: this.status,
            error: this.lastError,
            sheetName: this.sheetName,
            sheetUrl: this.sheetUrl,
            lastSyncedAt: App.store.state.syncMeta?.lastSyncedAt
          });
        } catch (e) {
          console.error(e);
        }
      }
    }

    schedulePush(delayMs = 850) {
      if (!this.config.autoSync || !this.isConfigured()) return;
      clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        this.pushToCloud();
      }, delayMs);
    }

    flushBeforeUnload() {
      clearTimeout(this.debounceTimer);
      if (!navigator.onLine || !this.isConfigured()) return;
      try {
        const payload = JSON.stringify({
          action: 'sync',
          pin: this.config.pin || '',
          state: App.store.state
        });
        // Usar fetch CORS con keepalive (sendBeacon falla en redirecciones 302 cross-origin de Google Apps Script)
        fetch(this.config.webAppUrl, {
          method: 'POST',
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: payload,
          redirect: 'follow',
          keepalive: payload.length < 60000
        }).catch(() => {});
      } catch (_) {}
    }

    async testConnection(webAppUrl, pin = '') {
      const cleanUrl = String(webAppUrl || '').trim();
      if (!cleanUrl) {
        throw new Error('Pega primero la URL de la Aplicación Web (terminada en /exec).');
      }
      if (cleanUrl.includes('docs.google.com/spreadsheets')) {
        throw new Error(
          'Pegaste el enlace de la hoja de cálculo en vez de la URL de Apps Script. Entra a Extensiones → Apps Script → Implementar → Nueva implementación → Aplicación web y copia la URL que termina en /exec.'
        );
      }
      if (!cleanUrl.startsWith('https://script.google.com/macros/s/')) {
        throw new Error(
          'La URL debe comenzar con https://script.google.com/macros/s/... y terminar en /exec (no el enlace del editor /edit).'
        );
      }
      if (cleanUrl.endsWith('/dev') || cleanUrl.includes('/dev?')) {
        throw new Error(
          'Pegaste la URL de prueba (/dev). Debes usar la URL de producción que termina en /exec (en Implementar → Gestionar implementaciones).'
        );
      }

      const url = new URL(cleanUrl);
      url.searchParams.set('action', 'ping');
      if (pin) url.searchParams.set('pin', pin);
      url.searchParams.set('_t', Date.now().toString());

      let res;
      try {
        res = await fetch(url.toString(), {
          method: 'GET',
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'follow'
        });
      } catch (networkErr) {
        throw new Error(
          'Google bloqueó la conexión externa ("Failed to fetch"). Esto ocurre por una de estas 2 razones:\n\n' +
            '1) En Apps Script → Implementar → Gestionar implementaciones (icono lápiz ✏️), en "¿Quién tiene acceso?" debes elegir "Cualquier persona" (NO "Solo yo" ni "Cualquier usuario con cuenta de Google").\n' +
            '2) O no guardaste el código (Ctrl + S) antes de crear la implementación (debe existir una Nueva versión con el código pegado).'
        );
      }

      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(
          'El script respondió con una página HTML en vez de datos JSON. Verifica en Apps Script haber guardado el código (Ctrl+S), creado una "Nueva versión" en Implementar y puesto Acceso: "Cualquier persona".'
        );
      }
      if (!data.ok) throw new Error(data.error || 'No se pudo conectar con Google Sheets');
      return data;
    }

    async pullFromCloud(mergeWithLocal = true) {
      if (!this.isConfigured()) return { ok: false, reason: 'unconfigured' };
      if (!navigator.onLine) {
        this.setStatus('offline');
        return { ok: false, reason: 'offline' };
      }

      if (this.inFlightPromise) {
        await this.inFlightPromise.catch(() => {});
      }

      // Si hay cambios locales pendientes (ej. un borrado hecho sin conexión), usar sync bidireccional para no pisarlo
      if (mergeWithLocal && App.store.state.syncMeta?.pendingChanges) {
        return this.pushToCloud(false);
      }

      this.setStatus('syncing');
      const task = (async () => {
        try {
          const url = new URL(this.config.webAppUrl);
          url.searchParams.set('action', 'pull');
          if (this.config.pin) url.searchParams.set('pin', this.config.pin);
          url.searchParams.set('_t', Date.now().toString());

          const res = await fetch(url.toString(), {
            method: 'GET',
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'follow'
          });
          const data = await res.json();
          if (!data.ok) throw new Error(data.error || 'Error leyendo Google Sheets');

          this.sheetName = data.sheetName || this.sheetName;
          this.sheetUrl = data.sheetUrl || this.sheetUrl;
          this.saveConfig({ sheetName: this.sheetName, sheetUrl: this.sheetUrl });

          if (data.hasData && data.state) {
            const remoteTxIds = new Set((data.state.transactions || []).map((t) => t.id));
            const remoteAccIds = new Set((data.state.accounts || []).map((a) => a.id));
            const remoteDebtIds = new Set((data.state.debts || []).map((d) => d.id));
            const hasLocalOnlyItems =
              mergeWithLocal &&
              (App.store.state.transactions.some((t) => !remoteTxIds.has(t.id)) ||
                App.store.state.accounts.some((a) => !remoteAccIds.has(a.id)) ||
                App.store.state.debts.some((d) => !remoteDebtIds.has(d.id)));

            this.isApplyingRemote = true;
            if (mergeWithLocal) {
              App.store.mergeRemoteState(data.state, !hasLocalOnlyItems);
            } else {
              App.store.replaceState(data.state, true);
            }
            this.isApplyingRemote = false;

            // Si el dispositivo local tenía movimientos/cuentas/deudas que aún no estaban en Sheets, subirlos de inmediato
            if (hasLocalOnlyItems) {
              this.inFlightPromise = null;
              return await this.pushToCloud(false);
            }
          } else {
            // Hoja nueva: subir estado inicial para construir todas las pestañas estilo Excel
            this.inFlightPromise = null;
            return await this.pushToCloud(true);
          }

          this.setStatus('synced');
          return { ok: true, data };
        } catch (err) {
          this.isApplyingRemote = false;
          this.setStatus('error', err.message || 'Fallo de red con Google Sheets');
          return { ok: false, error: err.message };
        } finally {
          this.inFlightPromise = null;
        }
      })();

      this.inFlightPromise = task;
      return task;
    }

    /**
     * Sincroniza cambios locales hacia Google Sheets.
     * Por defecto usa 'sync' (fusión bidireccional en el servidor con tombstones de borrado);
     * si forceOverwrite === true, reemplaza el estado remoto con el local.
     */
    async pushToCloud(forceOverwrite = false) {
      if (!this.isConfigured()) return { ok: false, reason: 'unconfigured' };
      if (!navigator.onLine) {
        this.setStatus('offline');
        return { ok: false, reason: 'offline' };
      }

      if (this.inFlightPromise) {
        this.queuedPushAfterFlight = true;
        await this.inFlightPromise.catch(() => {});
      }

      clearTimeout(this.debounceTimer);
      this.queuedPushAfterFlight = false;
      this.setStatus('syncing');

      const sentUpdatedAt = App.store.state.updatedAt;

      const task = (async () => {
        try {
          const payload = JSON.stringify({
            action: forceOverwrite ? 'push' : 'sync',
            pin: this.config.pin || '',
            state: App.store.state
          });

          const res = await fetch(this.config.webAppUrl, {
            method: 'POST',
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: payload,
            redirect: 'follow'
          });

          const data = await res.json();
          if (!data.ok) throw new Error(data.error || 'Error guardando en Google Sheets');

          this.sheetName = data.sheetName || this.sheetName;
          this.sheetUrl = data.sheetUrl || this.sheetUrl;

          // Si el servidor devolvió el estado fusionado (ej. incluía gastos agregados desde el celular), aplicarlo sin pisar ediciones ocurridas durante el vuelo
          const localChangedDuringFlight = App.store.state.updatedAt !== sentUpdatedAt;
          if (data.mergedState && !localChangedDuringFlight) {
            this.isApplyingRemote = true;
            App.store.replaceState(data.mergedState, true);
            this.isApplyingRemote = false;
          } else if (!localChangedDuringFlight) {
            App.store.state.syncMeta = {
              lastSyncedAt: data.savedAt || new Date().toISOString(),
              pendingChanges: false,
              lastSyncAction: null
            };
            App.store.save(false);
          } else {
            this.queuedPushAfterFlight = true;
          }

          this.saveConfig({ sheetName: this.sheetName, sheetUrl: this.sheetUrl });
          this.setStatus('synced');
          return { ok: true, data };
        } catch (err) {
          this.isApplyingRemote = false;
          this.setStatus('error', err.message || 'Error al guardar en Google Sheets');
          return { ok: false, error: err.message };
        } finally {
          this.inFlightPromise = null;
          if (this.queuedPushAfterFlight) {
            this.queuedPushAfterFlight = false;
            this.schedulePush(250);
          }
        }
      })();

      this.inFlightPromise = task;
      return task;
    }

    /**
     * Sincronización bidireccional completa y garantizada:
     * Envía todo el estado local (incluyendo cualquier movimiento creado en celular o PC que no hubiese subido aún),
     * fusiona en el servidor con Google Sheets, recalcula saldos y trae todos los movimientos del otro equipo.
     */
    async forceBidirectionalSync() {
      if (!this.isConfigured()) return { ok: false, reason: 'unconfigured' };
      return this.pushToCloud(false);
    }

    async syncNow() {
      return this.forceBidirectionalSync();
    }
  }

  App.syncManager = new GoogleSheetsSync();
})(window);
