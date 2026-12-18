(() => {
  'use strict';

  const STORAGE_KEY = 'navidad_wishlist_state_v1';
  const PARTICIPANT_STORAGE_PREFIX = 'navidad_wishlist_p_';

  // --- Utilities ---
  function generateId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID().slice(0, 8);
    }
    return Math.random().toString(36).slice(2, 10);
  }

  function encodeData(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    bytes.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeData(str) {
    try {
      let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
      while (base64.length % 4) base64 += '=';
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const json = new TextDecoder().decode(bytes);
      return JSON.parse(json);
    } catch {
      return null;
    }
  }

  function normalizeUrl(raw) {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return 'https://' + trimmed;
  }

  function normalizeDbUrl(raw) {
    const trimmed = (raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (!/^https?:\/\//i.test(trimmed)) return '';
    return trimmed;
  }

  function normalizeGifts(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter((g) => g && typeof g === 'object' && typeof g.desc === 'string');
    if (typeof raw === 'object') {
      if (typeof raw.desc === 'string') return [raw];
      return Object.values(raw).filter((g) => g && typeof g === 'object' && typeof g.desc === 'string');
    }
    return [];
  }

  function formatDateTime(isoLocal) {
    if (!isoLocal) return 'Sin fecha límite definida';
    const d = new Date(isoLocal);
    if (Number.isNaN(d.getTime())) return 'Fecha inválida';
    return d.toLocaleString('es-ES', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatCountdown(isoLocal) {
    if (!isoLocal) return '';
    const diff = new Date(isoLocal).getTime() - Date.now();
    if (Number.isNaN(diff) || diff <= 0) return '';
    const mins = Math.floor(diff / 60000);
    const days = Math.floor(mins / (60 * 24));
    const hours = Math.floor((mins % (60 * 24)) / 60);
    const remMins = mins % 60;
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0 || days > 0) parts.push(`${hours}h`);
    parts.push(`${remMins}m`);
    return `Faltan ${parts.join(' ')}`;
  }

  function formatCLP(raw) {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    const digitsOnly = trimmed.replace(/[$.\s,]/g, '').replace(/clp/gi, '');
    if (/^\d+$/.test(digitsOnly)) {
      const num = parseInt(digitsOnly, 10);
      return `$${num.toLocaleString('es-CL')} CLP`;
    }
    return /clp/i.test(trimmed) ? trimmed : `${trimmed} CLP`;
  }

  function getBaseUrl() {
    return window.location.href.split('?')[0].split('#')[0];
  }

  function showToast(message) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3200);
  }

  async function copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
      return ok;
    }
  }

  // --- Firebase Realtime Database REST helper ---
  async function dbRequest(dbUrl, path, method = 'GET', body = undefined) {
    const cleanBase = normalizeDbUrl(dbUrl);
    if (!cleanBase) throw new Error('Database URL inválida');
    const res = await fetch(`${cleanBase}/${path}.json`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    if (method === 'DELETE') return null;
    return res.json();
  }

  function xorCipherText(text, key) {
    const bytes = new TextEncoder().encode(text);
    const keyBytes = new TextEncoder().encode(key);
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      out[i] = bytes[i] ^ keyBytes[i % keyBytes.length];
    }
    let bin = '';
    out.forEach((b) => {
      bin += String.fromCharCode(b);
    });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function xorDecipherText(encoded, key) {
    try {
      let b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const keyBytes = new TextEncoder().encode(key);
      const out = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) {
        out[i] = bytes[i] ^ keyBytes[i % keyBytes.length];
      }
      return new TextDecoder().decode(out);
    } catch {
      return null;
    }
  }

  // --- State ---
  function defaultState() {
    const presetDb = normalizeDbUrl(window.APP_CONFIG?.databaseUrl || '');
    return {
      eventId: generateId(),
      dbUrl: presetDb,
      eventTitle: 'Lista de Deseos de Navidad',
      maxGifts: null, // null = sin límite
      minAmount: '',
      closingAt: '',
      manualClosed: false,
      participants: [],
      secretSanta: null,
      history: {},
    };
  }

  function loadAdminState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const presetDb = normalizeDbUrl(window.APP_CONFIG?.databaseUrl || '');
      return {
        ...defaultState(),
        ...parsed,
        eventId: parsed.eventId || generateId(),
        dbUrl: normalizeDbUrl(parsed.dbUrl || presetDb),
        participants: Array.isArray(parsed.participants) ? parsed.participants : [],
      };
    } catch {
      return defaultState();
    }
  }

  function saveAdminState(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function isClosed(config) {
    if (config.manualClosed) return true;
    if (config.closingAt) {
      const target = new Date(config.closingAt).getTime();
      if (!Number.isNaN(target) && Date.now() >= target) {
        return true;
      }
    }
    return false;
  }

  // --- Routing ---
  const params = new URLSearchParams(window.location.search);
  const participantIdParam = params.get('p');
  const encodedEventParam = params.get('e');
  const eventIdParam = params.get('event');
  const encodedDbParam = params.get('db');
  const importParam = params.get('import');
  const resultsParam = params.get('results');

  if (participantIdParam) {
    initParticipantMode(participantIdParam, encodedEventParam, eventIdParam, encodedDbParam);
  } else if (resultsParam) {
    initResultsMode(eventIdParam, encodedDbParam);
  } else {
    initAdminMode(importParam, eventIdParam, encodedDbParam);
  }

  // =========================================================
  // ADMIN MODE
  // =========================================================
  function initAdminMode(initialImportToken, eventIdFromUrl, encodedDbFromUrl) {
    const adminView = document.getElementById('admin-view');
    adminView.classList.remove('hidden');

    let state = loadAdminState();
    let activeTab = 'config';
    let isSyncing = false;
    let configDirty = false;

    if (eventIdFromUrl && encodedDbFromUrl) {
      const remoteDb = normalizeDbUrl(decodeData(encodedDbFromUrl) || '');
      if (remoteDb) {
        state.eventId = eventIdFromUrl;
        state.dbUrl = remoteDb;
        saveAdminState(state);
        window.history.replaceState({}, document.title, getBaseUrl());
        showToast('Panel conectado a tu evento en la nube');
      }
    }

    if (initialImportToken) {
      const imported = applyImportToken(state, initialImportToken);
      if (imported) {
        saveAdminState(state);
        activeTab = 'lists';
        showToast(`Lista de ${imported.pname} actualizada`);
      }
      window.history.replaceState({}, document.title, getBaseUrl());
    }

    // DOM refs
    const headerTitle = document.getElementById('header-event-title');
    const statusBadge = document.getElementById('admin-status-badge');
    const deadlineText = document.getElementById('admin-deadline-text');
    const tabBtns = document.querySelectorAll('.tab-btn');
    const tabPanels = document.querySelectorAll('.tab-panel');
    const tabParticipantsCount = document.getElementById('tab-participants-count');

    // DB Config refs
    const dbConfigForm = document.getElementById('db-config-form');
    const dbUrlInput = document.getElementById('db-url-input');
    const dbStatusBadge = document.getElementById('db-status-badge');
    const dbEventIdText = document.getElementById('db-event-id-text');
    const saveDbBtn = document.getElementById('save-db-btn');
    const adminSyncLinkRow = document.getElementById('admin-sync-link-row');
    const copyAdminLinkBtn = document.getElementById('copy-admin-link-btn');
    const waAdminLinkBtn = document.getElementById('wa-admin-link-btn');

    // Config refs
    const configForm = document.getElementById('config-form');
    const configLockedBanner = document.getElementById('config-locked-banner');
    const eventTitleInput = document.getElementById('event-title-input');
    const maxGiftsInput = document.getElementById('max-gifts-input');
    const unlimitedCheckbox = document.getElementById('unlimited-gifts-checkbox');
    const minAmountInput = document.getElementById('min-amount-input');
    const closingInput = document.getElementById('closing-datetime-input');
    const saveConfigBtn = document.getElementById('save-config-btn');
    const toggleCloseBtn = document.getElementById('toggle-close-btn');

    // Participants refs
    const addParticipantForm = document.getElementById('add-participant-form');
    const newParticipantInput = document.getElementById('new-participant-name');
    const addParticipantBtn = document.getElementById('add-participant-btn');
    const participantsListEl = document.getElementById('participants-list');
    const participantsEmptyEl = document.getElementById('participants-empty');
    const importManualCard = document.getElementById('import-manual-card');
    const importLinkInput = document.getElementById('import-link-input');
    const importLinkBtn = document.getElementById('import-link-btn');

    // Lists refs
    const adminListsContainer = document.getElementById('admin-lists-container');
    const listsSubtitle = document.getElementById('lists-subtitle');
    const refreshListsBtn = document.getElementById('refresh-lists-btn');

    // Result refs
    const resultNoDbNotice = document.getElementById('result-no-db-notice');
    const resultStatusDesc = document.getElementById('result-status-desc');
    const shareResultsWaBtn = document.getElementById('share-results-wa-btn');
    const copyResultsLinkBtn = document.getElementById('copy-results-link-btn');
    const openResultsLink = document.getElementById('open-results-link');
    const adminResultsPreview = document.getElementById('admin-results-preview');

    // Secret Santa & Archive refs
    const secretStatusBadge = document.getElementById('secret-status-badge');
    const secretProgressText = document.getElementById('secret-progress-text');
    const generateSecretBtn = document.getElementById('generate-secret-btn');
    const archiveYearBtn = document.getElementById('archive-year-btn');
    const adminHistoryContainer = document.getElementById('admin-history-container');

    // Modal refs
    const modal = document.getElementById('admin-gift-modal');
    const modalTitle = document.getElementById('modal-title');
    const modalCloseBtn = document.getElementById('modal-close-btn');
    const modalCancelBtn = document.getElementById('modal-cancel-btn');
    const adminGiftForm = document.getElementById('admin-gift-form');
    const modalParticipantId = document.getElementById('admin-modal-participant-id');
    const modalGiftId = document.getElementById('admin-modal-gift-id');
    const modalGiftDesc = document.getElementById('admin-gift-desc');
    const modalGiftNotes = document.getElementById('admin-gift-notes');
    const modalGiftLink = document.getElementById('admin-gift-link');

    function buildConfigPayload() {
      return {
        eventTitle: state.eventTitle,
        maxGifts: state.maxGifts,
        minAmount: state.minAmount || '',
        closingAt: state.closingAt,
        manualClosed: state.manualClosed,
      };
    }

    async function pushFullEventToCloud() {
      if (!state.dbUrl) return;
      const participantsObj = {};
      state.participants.forEach((p) => {
        participantsObj[p.id] = {
          name: p.name,
          gifts: p.gifts,
        };
      });
      await dbRequest(state.dbUrl, `events/${state.eventId}`, 'PUT', {
        config: buildConfigPayload(),
        participants: participantsObj,
        secretSanta: state.secretSanta || null,
        history: state.history || {},
      });
    }

    async function pushConfigToCloud() {
      if (!state.dbUrl) return;
      try {
        await dbRequest(state.dbUrl, `events/${state.eventId}/config`, 'PUT', buildConfigPayload());
      } catch {
        showToast('Error al sincronizar configuración con la nube');
      }
    }

    async function pullFromCloud(silent = true) {
      if (!state.dbUrl || isSyncing) return;
      isSyncing = true;
      try {
        const remote = await dbRequest(state.dbUrl, `events/${state.eventId}`, 'GET');
        if (!remote) {
          await pushFullEventToCloud();
          return;
        }
        if (remote.config) {
          state.eventTitle = remote.config.eventTitle || state.eventTitle;
          state.maxGifts = remote.config.maxGifts ?? null;
          state.minAmount = remote.config.minAmount || '';
          state.closingAt = remote.config.closingAt || '';
          state.manualClosed = Boolean(remote.config.manualClosed);
        }
        if (remote.participants && typeof remote.participants === 'object') {
          state.participants = Object.entries(remote.participants).map(([id, pData]) => ({
            id,
            name: pData?.name || 'Participante',
            gifts: normalizeGifts(pData?.gifts),
          }));
        }
        state.secretSanta = remote.secretSanta || null;
        state.history = remote.history && typeof remote.history === 'object' ? remote.history : {};
        saveAdminState(state);
        renderAll();
        if (!silent) showToast('Listas actualizadas desde la nube');
      } catch {
        if (!silent) showToast('No se pudo conectar con la base de datos');
      } finally {
        isSyncing = false;
      }
    }

    function switchTab(tabName) {
      activeTab = tabName;
      tabBtns.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
      });
      tabPanels.forEach((panel) => {
        panel.classList.toggle('active', panel.id === `tab-${tabName}`);
      });
      if (state.dbUrl && (tabName === 'participants' || tabName === 'lists' || tabName === 'result' || tabName === 'history' || tabName === 'config')) {
        pullFromCloud(true);
      }
      if (tabName === 'result') {
        renderReadOnlyLists(adminResultsPreview, state);
      }
      if (tabName === 'history') {
        renderAdminHistory(adminHistoryContainer, state.history);
      }
    }

    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    dbConfigForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = normalizeDbUrl(dbUrlInput.value);
      if (!url) {
        state.dbUrl = '';
        saveAdminState(state);
        renderAll();
        showToast('Modo local activado (sin base de datos)');
        return;
      }

      saveDbBtn.disabled = true;
      saveDbBtn.textContent = 'Conectando...';
      try {
        await dbRequest(url, `events/${state.eventId}/ping`, 'PUT', Date.now());
        state.dbUrl = url;
        saveAdminState(state);
        await pushFullEventToCloud();
        renderAll();
        showToast('Base de datos conectada y sincronizada');
      } catch {
        showToast('No se pudo conectar. Verifica la URL y que las reglas estén en modo prueba.');
      } finally {
        saveDbBtn.disabled = false;
        saveDbBtn.textContent = 'Conectar';
      }
    });

    refreshListsBtn.addEventListener('click', () => pullFromCloud(false));

    function buildAdminSyncLink() {
      const query = new URLSearchParams({
        event: state.eventId,
        db: encodeData(state.dbUrl),
      });
      return `${getBaseUrl()}?${query.toString()}`;
    }

    copyAdminLinkBtn.addEventListener('click', async () => {
      if (!state.dbUrl) return;
      const ok = await copyToClipboard(buildAdminSyncLink());
      showToast(ok ? 'Enlace de administrador copiado' : 'No se pudo copiar el enlace');
    });

    waAdminLinkBtn.addEventListener('click', () => {
      if (!state.dbUrl) return;
      const link = buildAdminSyncLink();
      const msg = `🎄 Enlace de administrador para "${state.eventTitle}" (úsalo en tu celular):\n${link}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    });

    unlimitedCheckbox.addEventListener('change', () => {
      if (unlimitedCheckbox.checked) {
        maxGiftsInput.value = '';
        maxGiftsInput.disabled = true;
      } else {
        maxGiftsInput.disabled = isClosed(state);
        maxGiftsInput.focus();
      }
    });

    configForm.addEventListener('input', () => {
      configDirty = true;
    });
    configForm.addEventListener('change', () => {
      configDirty = true;
    });

    configForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isClosed(state)) {
        showToast('La recepción está cerrada.');
        return;
      }
      const title = eventTitleInput.value.trim() || 'Lista de Deseos de Navidad';
      let maxGifts = null;
      if (!unlimitedCheckbox.checked) {
        const parsed = parseInt(maxGiftsInput.value, 10);
        if (maxGiftsInput.value.trim() !== '' && (!Number.isFinite(parsed) || parsed < 1)) {
          showToast('Ingresa un número válido de regalos (mínimo 1) o marca Sin límite.');
          return;
        }
        maxGifts = Number.isFinite(parsed) && parsed >= 1 ? parsed : null;
      }

      state.eventTitle = title;
      state.maxGifts = maxGifts;
      state.minAmount = minAmountInput.value.trim();
      state.closingAt = closingInput.value;
      configDirty = false;
      saveAdminState(state);
      renderAll();
      await pushConfigToCloud();
      showToast('Configuración guardada');
    });

    toggleCloseBtn.addEventListener('click', async () => {
      const closed = isClosed(state);
      if (!closed) {
        state.manualClosed = true;
        saveAdminState(state);
        renderAll();
        await pushConfigToCloud();
        switchTab('result');
        showToast('Recepción cerrada. Ya puedes descargar o compartir la imagen.');
      } else {
        state.manualClosed = false;
        if (state.closingAt && new Date(state.closingAt).getTime() <= Date.now()) {
          state.closingAt = '';
        }
        saveAdminState(state);
        renderAll();
        await pushConfigToCloud();
        showToast('Recepción reabierta');
      }
    });

    generateSecretBtn.addEventListener('click', async () => {
      if (state.secretSanta?.enabled) {
        showToast('El sorteo de Amigo Secreto ya fue generado para este año.');
        return;
      }
      if (state.participants.length < 3) {
        showToast('Se necesitan al menos 3 participantes para hacer el sorteo.');
        return;
      }
      const ok = window.confirm(
        `¿Generar el sorteo aleatorio de Amigo Secreto con los ${state.participants.length} participantes actuales?\n\nEsta acción es definitiva para este año y ni tú podrás ver los resultados.`
      );
      if (!ok) return;

      const shuffled = [...state.participants];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      const assignments = {};
      for (let i = 0; i < shuffled.length; i++) {
        const giver = shuffled[i];
        const receiver = shuffled[(i + 1) % shuffled.length];
        const key = `${giver.id}::navidad-secreto::${state.eventId}`;
        const cipher = xorCipherText(
          JSON.stringify({ id: receiver.id, name: receiver.name }),
          key
        );
        assignments[giver.id] = { cipher, spun: false };
      }

      const secretData = {
        enabled: true,
        createdAt: new Date().toISOString(),
        assignments,
      };
      state.secretSanta = secretData;
      saveAdminState(state);
      renderAll();

      if (state.dbUrl) {
        try {
          await dbRequest(state.dbUrl, `events/${state.eventId}/secretSanta`, 'PUT', secretData);
        } catch {
          showToast('Error al guardar el sorteo en la nube');
          return;
        }
      }
      showToast('🎯 ¡Sorteo generado en secreto! Ya pueden girar la ruleta.');
    });

    archiveYearBtn.addEventListener('click', async () => {
      const currentYear = String(new Date().getFullYear());
      const yearLabel = window.prompt(
        '¿Con qué año o nombre quieres guardar las listas actuales en el Historial?\n(Se limpiarán los regalos y el sorteo para iniciar el nuevo año manteniendo los mismos enlaces)',
        currentYear
      );
      if (!yearLabel || !yearLabel.trim()) return;
      const cleanYear = yearLabel.trim();

      const archiveId = `${cleanYear.replace(/[^a-zA-Z0-9_-]/g, '')}_${generateId().slice(0, 4)}`;
      const archivedParticipants = {};
      state.participants.forEach((p) => {
        archivedParticipants[p.id] = {
          name: p.name,
          gifts: p.gifts,
        };
      });

      const archiveEntry = {
        year: cleanYear,
        label: state.eventTitle || `Navidad ${cleanYear}`,
        archivedAt: new Date().toISOString(),
        participants: archivedParticipants,
      };

      if (!state.history || typeof state.history !== 'object') state.history = {};
      state.history[archiveId] = archiveEntry;

      // Reset current year while keeping same eventId and participant IDs/links
      state.participants = state.participants.map((p) => ({
        ...p,
        gifts: [],
      }));
      state.secretSanta = null;
      state.closingAt = '';
      state.manualClosed = false;
      const nextNum = parseInt(cleanYear, 10);
      if (Number.isFinite(nextNum)) {
        state.eventTitle = `Lista de Deseos de Navidad ${nextNum + 1}`;
      }
      configDirty = false;
      saveAdminState(state);
      renderAll();

      if (state.dbUrl) {
        try {
          await dbRequest(state.dbUrl, `events/${state.eventId}/history/${archiveId}`, 'PUT', archiveEntry);
          await dbRequest(state.dbUrl, `events/${state.eventId}/secretSanta`, 'DELETE');
          await pushFullEventToCloud();
        } catch {
          showToast('Error al guardar el nuevo año en la nube');
          return;
        }
      }
      showToast(`🎄 Año ${cleanYear} guardado en Historial. ¡Listo para el nuevo año!`);
    });

    addParticipantForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isClosed(state)) {
        showToast('No puedes agregar participantes cuando la recepción está cerrada.');
        return;
      }
      const name = newParticipantInput.value.trim();
      if (!name) return;
      const newP = {
        id: generateId(),
        name,
        gifts: [],
      };
      state.participants.push(newP);
      newParticipantInput.value = '';
      saveAdminState(state);
      renderAll();
      if (state.dbUrl) {
        try {
          await dbRequest(state.dbUrl, `events/${state.eventId}/participants/${newP.id}`, 'PUT', {
            name: newP.name,
            gifts: [],
          });
        } catch {
          showToast('Error al guardar participante en la nube');
        }
      }
      showToast(`${name} agregado`);
    });

    importLinkBtn.addEventListener('click', () => {
      const raw = importLinkInput.value.trim();
      if (!raw) return;
      let token = raw;
      try {
        if (raw.includes('import=')) {
          const url = new URL(raw.startsWith('http') ? raw : `https://x.local/${raw.replace(/^\?/, '?')}`);
          token = url.searchParams.get('import') || '';
        }
      } catch {
        const match = raw.match(/import=([^&\s]+)/);
        if (match) token = match[1];
      }
      const imported = applyImportToken(state, token);
      if (!imported) {
        showToast('No se pudo leer el enlace o código de lista.');
        return;
      }
      importLinkInput.value = '';
      saveAdminState(state);
      renderAll();
      showToast(`Lista de ${imported.pname} importada`);
    });

    function buildParticipantLink(participant) {
      const payload = {
        t: state.eventTitle,
        m: state.maxGifts,
        ma: state.minAmount || '',
        c: state.closingAt,
        mc: state.manualClosed,
        pid: participant.id,
        pname: participant.name,
      };
      const query = new URLSearchParams({
        p: participant.id,
        e: encodeData(payload),
      });
      if (state.dbUrl) {
        query.set('event', state.eventId);
        query.set('db', encodeData(state.dbUrl));
      }
      return `${getBaseUrl()}?${query.toString()}`;
    }

    function openGiftModal(participantId, giftId = null) {
      if (isClosed(state)) {
        showToast('La recepción está cerrada.');
        return;
      }
      const participant = state.participants.find((p) => p.id === participantId);
      if (!participant) return;

      modalParticipantId.value = participantId;
      if (giftId) {
        const gift = participant.gifts.find((g) => g.id === giftId);
        if (!gift) return;
        modalTitle.textContent = `Editar regalo de ${participant.name}`;
        modalGiftId.value = gift.id;
        modalGiftDesc.value = gift.desc;
        modalGiftNotes.value = gift.notes || '';
        modalGiftLink.value = gift.link || '';
      } else {
        if (state.maxGifts && participant.gifts.length >= state.maxGifts) {
          showToast(`${participant.name} ya alcanzó el máximo de ${state.maxGifts} regalos.`);
          return;
        }
        modalTitle.textContent = `Agregar regalo para ${participant.name}`;
        modalGiftId.value = '';
        modalGiftDesc.value = '';
        modalGiftNotes.value = '';
        modalGiftLink.value = '';
      }
      modal.classList.remove('hidden');
      modalGiftDesc.focus();
    }

    function closeGiftModal() {
      modal.classList.add('hidden');
    }

    modalCloseBtn.addEventListener('click', closeGiftModal);
    modalCancelBtn.addEventListener('click', closeGiftModal);
    modal.querySelector('.modal-backdrop').addEventListener('click', closeGiftModal);

    adminGiftForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isClosed(state)) return;
      const pid = modalParticipantId.value;
      const gid = modalGiftId.value;
      const participant = state.participants.find((p) => p.id === pid);
      if (!participant) return;

      const desc = modalGiftDesc.value.trim();
      if (!desc) return;
      const notes = modalGiftNotes.value.trim();
      const link = normalizeUrl(modalGiftLink.value);

      if (gid) {
        const gift = participant.gifts.find((g) => g.id === gid);
        if (gift) {
          gift.desc = desc;
          gift.notes = notes;
          gift.link = link;
        }
      } else {
        participant.gifts.push({
          id: generateId(),
          desc,
          notes,
          link,
        });
      }
      saveAdminState(state);
      closeGiftModal();
      renderAll();
      if (state.dbUrl) {
        try {
          await dbRequest(
            state.dbUrl,
            `events/${state.eventId}/participants/${participant.id}/gifts`,
            'PUT',
            participant.gifts
          );
        } catch {
          showToast('Error al guardar regalo en la nube');
        }
      }
      showToast('Regalo guardado');
    });

    function buildResultsLink() {
      const query = new URLSearchParams({ results: '1' });
      if (state.dbUrl) {
        query.set('event', state.eventId);
        query.set('db', encodeData(state.dbUrl));
      }
      return `${getBaseUrl()}?${query.toString()}`;
    }

    copyResultsLinkBtn.addEventListener('click', async () => {
      const ok = await copyToClipboard(buildResultsLink());
      showToast(ok ? 'Enlace de resultados copiado' : 'No se pudo copiar el enlace');
    });

    shareResultsWaBtn.addEventListener('click', () => {
      const link = buildResultsLink();
      const msg = `🎄 ¡Aquí pueden ver en tiempo real todas las listas de regalos de "${state.eventTitle}" (con enlaces para abrir cada regalo)!:\n${link}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    });

    function renderAll() {
      const closed = isClosed(state);
      const hasDb = Boolean(state.dbUrl);

      // Header
      headerTitle.textContent = state.eventTitle || 'Lista de Deseos de Navidad';
      statusBadge.textContent = closed ? 'Recepción cerrada' : 'Recepción abierta';
      statusBadge.className = `status-badge ${closed ? 'status-closed' : 'status-open'}`;

      if (closed) {
        deadlineText.textContent = state.manualClosed
          ? 'Recepción cerrada manualmente por el organizador'
          : state.closingAt
            ? `Cerró el ${formatDateTime(state.closingAt)}`
            : 'Recepción cerrada';
      } else if (state.closingAt) {
        const countdown = formatCountdown(state.closingAt);
        deadlineText.textContent = `Cierra: ${formatDateTime(state.closingAt)}${countdown ? ` (${countdown})` : ''}`;
      } else {
        deadlineText.textContent = 'Sin fecha de cierre configurada';
      }

      // DB Config card
      if (document.activeElement !== dbUrlInput) {
        dbUrlInput.value = state.dbUrl || '';
      }
      dbStatusBadge.textContent = hasDb ? '☁️ Conectada' : 'Solo local';
      dbStatusBadge.classList.toggle('connected', hasDb);
      if (hasDb) {
        dbEventIdText.textContent = `ID del evento en la nube: ${state.eventId}`;
        dbEventIdText.classList.remove('hidden');
        adminSyncLinkRow.classList.remove('hidden');
      } else {
        dbEventIdText.classList.add('hidden');
        adminSyncLinkRow.classList.add('hidden');
      }

      importManualCard.classList.toggle('hidden', hasDb);
      refreshListsBtn.classList.toggle('hidden', !hasDb);

      // Config Tab (do not overwrite unsaved user edits during background sync)
      if (!configDirty && !configForm.contains(document.activeElement)) {
        eventTitleInput.value = state.eventTitle || '';
        if (state.maxGifts === null || state.maxGifts === undefined) {
          unlimitedCheckbox.checked = true;
          maxGiftsInput.value = '';
        } else {
          unlimitedCheckbox.checked = false;
          maxGiftsInput.value = String(state.maxGifts);
        }
        minAmountInput.value = state.minAmount || '';
        closingInput.value = state.closingAt || '';
      }

      configLockedBanner.classList.toggle('hidden', !closed);
      eventTitleInput.disabled = closed;
      unlimitedCheckbox.disabled = closed;
      maxGiftsInput.disabled = closed || unlimitedCheckbox.checked;
      minAmountInput.disabled = closed;
      closingInput.disabled = closed;
      saveConfigBtn.disabled = closed;
      toggleCloseBtn.textContent = closed ? 'Reabrir recepción' : 'Cerrar recepción ahora';

      // Participants Tab
      tabParticipantsCount.textContent = String(state.participants.length);
      newParticipantInput.disabled = closed;
      addParticipantBtn.disabled = closed;
      participantsEmptyEl.classList.toggle('hidden', state.participants.length > 0);
      participantsListEl.innerHTML = '';

      state.participants.forEach((p) => {
        const li = document.createElement('li');
        li.className = 'participant-item';

        const top = document.createElement('div');
        top.className = 'participant-top';

        const info = document.createElement('div');
        info.className = 'participant-info';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'participant-name';
        nameSpan.textContent = p.name;

        const countSpan = document.createElement('span');
        countSpan.className = 'counter-pill';
        countSpan.textContent = state.maxGifts
          ? `${p.gifts.length} / ${state.maxGifts} regalos`
          : `${p.gifts.length} ${p.gifts.length === 1 ? 'regalo' : 'regalos'}`;

        info.append(nameSpan, countSpan);

        const editBtns = document.createElement('div');
        editBtns.className = 'gift-actions';

        if (!closed) {
          const renameBtn = document.createElement('button');
          renameBtn.type = 'button';
          renameBtn.className = 'btn btn-sm btn-outline';
          renameBtn.textContent = '✏️ Editar';
          renameBtn.addEventListener('click', async () => {
            const nextName = window.prompt('Nuevo nombre del participante:', p.name);
            if (nextName && nextName.trim()) {
              p.name = nextName.trim();
              saveAdminState(state);
              renderAll();
              if (state.dbUrl) {
                await dbRequest(state.dbUrl, `events/${state.eventId}/participants/${p.id}/name`, 'PUT', p.name).catch(() => {});
              }
              showToast('Nombre actualizado');
            }
          });

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn btn-sm btn-danger-outline';
          delBtn.textContent = '🗑️ Quitar';
          delBtn.addEventListener('click', async () => {
            const msg = p.gifts.length
              ? `¿Quitar a ${p.name} y sus ${p.gifts.length} regalos?`
              : `¿Quitar a ${p.name}?`;
            if (window.confirm(msg)) {
              state.participants = state.participants.filter((item) => item.id !== p.id);
              saveAdminState(state);
              renderAll();
              if (state.dbUrl) {
                await dbRequest(state.dbUrl, `events/${state.eventId}/participants/${p.id}`, 'DELETE').catch(() => {});
              }
              showToast(`${p.name} eliminado`);
            }
          });

          editBtns.append(renameBtn, delBtn);
        }

        top.append(info, editBtns);

        const linkActions = document.createElement('div');
        linkActions.className = 'participant-actions';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn btn-sm btn-outline';
        copyBtn.textContent = '📋 Copiar enlace';
        copyBtn.addEventListener('click', async () => {
          const ok = await copyToClipboard(buildParticipantLink(p));
          showToast(ok ? `Enlace de ${p.name} copiado` : 'No se pudo copiar el enlace');
        });

        const waBtn = document.createElement('button');
        waBtn.type = 'button';
        waBtn.className = 'btn btn-sm btn-whatsapp';
        waBtn.textContent = '📲 Enviar por WhatsApp';
        waBtn.addEventListener('click', () => {
          const link = buildParticipantLink(p);
          const msg = `🎄 ¡Hola ${p.name}! Aquí está tu enlace personal para agregar tus regalos de "${state.eventTitle}":\n${link}`;
          window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
        });

        const openLink = document.createElement('a');
        openLink.className = 'btn btn-sm btn-outline';
        openLink.href = buildParticipantLink(p);
        openLink.textContent = '🔗 Abrir';

        linkActions.append(copyBtn, waBtn, openLink);
        li.append(top, linkActions);
        participantsListEl.appendChild(li);
      });

      // Lists Tab
      listsSubtitle.textContent = closed
        ? 'La recepción está cerrada. Las listas son de solo lectura.'
        : 'Consulta y edita los regalos propuestos mientras la recepción esté abierta.';

      adminListsContainer.innerHTML = '';
      if (state.participants.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.innerHTML = '<span class="empty-icon">🎁</span><p>Agrega participantes en la pestaña Participantes para ver sus listas.</p>';
        adminListsContainer.appendChild(empty);
      } else {
        state.participants.forEach((p) => {
          const block = document.createElement('div');
          block.className = 'admin-participant-block';

          const header = document.createElement('div');
          header.className = 'admin-participant-header';

          const title = document.createElement('h3');
          title.textContent = p.name;

          const right = document.createElement('div');
          right.className = 'gift-actions';

          const pill = document.createElement('span');
          pill.className = 'counter-pill';
          pill.textContent = state.maxGifts
            ? `${p.gifts.length} / ${state.maxGifts}`
            : `${p.gifts.length} ${p.gifts.length === 1 ? 'regalo' : 'regalos'}`;
          right.appendChild(pill);

          if (!closed && (!state.maxGifts || p.gifts.length < state.maxGifts)) {
            const addGiftBtn = document.createElement('button');
            addGiftBtn.type = 'button';
            addGiftBtn.className = 'btn btn-sm btn-primary';
            addGiftBtn.textContent = '+ Regalo';
            addGiftBtn.addEventListener('click', () => openGiftModal(p.id));
            right.appendChild(addGiftBtn);
          }

          header.append(title, right);
          block.appendChild(header);

          if (p.gifts.length === 0) {
            const pEmpty = document.createElement('p');
            pEmpty.className = 'help-text';
            pEmpty.textContent = 'Sin regalos agregados todavía.';
            block.appendChild(pEmpty);
          } else {
            const ul = document.createElement('ul');
            ul.className = 'gifts-list';
            p.gifts.forEach((g, idx) => {
              ul.appendChild(
                createGiftListItem(g, idx, {
                  editable: !closed,
                  onEdit: () => openGiftModal(p.id, g.id),
                  onDelete: async () => {
                    p.gifts = p.gifts.filter((item) => item.id !== g.id);
                    saveAdminState(state);
                    renderAll();
                    if (state.dbUrl) {
                      await dbRequest(
                        state.dbUrl,
                        `events/${state.eventId}/participants/${p.id}/gifts`,
                        'PUT',
                        p.gifts
                      ).catch(() => {});
                    }
                    showToast('Regalo eliminado');
                  },
                })
              );
            });
            block.appendChild(ul);
          }

          adminListsContainer.appendChild(block);
        });
      }

      // Result Tab
      resultNoDbNotice.classList.toggle('hidden', hasDb);
      openResultsLink.href = buildResultsLink();
      resultStatusDesc.textContent = closed
        ? 'Recepción cerrada. Comparte este enlace por WhatsApp para que todos vean las listas finales y abran los enlaces de cada regalo.'
        : 'Comparte este enlace por WhatsApp para que todos vean las listas en tiempo real con enlaces clicables.';

      // Secret Santa Admin card (never shows pairings!)
      if (state.secretSanta?.enabled && state.secretSanta.assignments) {
        const entries = Object.values(state.secretSanta.assignments);
        const spunCount = entries.filter((a) => a && a.spun).length;
        secretStatusBadge.textContent = spunCount === entries.length ? '✅ Completado' : '🎯 En curso';
        secretStatusBadge.classList.add('connected');
        secretProgressText.textContent = `${spunCount} de ${entries.length} participantes ya giraron su ruleta.`;
        generateSecretBtn.disabled = true;
        generateSecretBtn.textContent = '🔒 Sorteo ya generado';
      } else {
        secretStatusBadge.textContent = 'No generado';
        secretStatusBadge.classList.remove('connected');
        secretProgressText.textContent =
          state.participants.length < 3
            ? `Tienes ${state.participants.length} participantes. Se requieren al menos 3 para generar el sorteo.`
            : `Listo para sortear entre ${state.participants.length} participantes.`;
        generateSecretBtn.disabled = state.participants.length < 3;
        generateSecretBtn.textContent = '🎲 Generar sorteo de Amigo Secreto';
      }

      if (activeTab === 'result') {
        renderReadOnlyLists(adminResultsPreview, state);
      }
      if (activeTab === 'history') {
        renderAdminHistory(adminHistoryContainer, state.history);
      }
    }

    renderAll();
    if (state.dbUrl) {
      pullFromCloud(true);
    }

    setInterval(() => {
      if (state.dbUrl) {
        pullFromCloud(true);
      } else {
        state = loadAdminState();
        renderAll();
      }
    }, 10000);
  }

  function applyImportToken(state, token) {
    const data = decodeData(token);
    if (!data || !data.pid || !Array.isArray(data.gifts)) return null;

    let participant = state.participants.find((p) => p.id === data.pid);
    if (!participant) {
      participant = {
        id: data.pid,
        name: data.pname || 'Participante',
        gifts: [],
      };
      state.participants.push(participant);
    }
    participant.gifts = data.gifts.map((g) => ({
      id: g.id || generateId(),
      desc: String(g.desc || '').slice(0, 140),
      notes: String(g.notes || '').slice(0, 240),
      link: normalizeUrl(g.link || ''),
    }));
    return { pid: participant.id, pname: participant.name };
  }

  // =========================================================
  // PARTICIPANT MODE
  // =========================================================
  function initParticipantMode(participantId, encodedEvent, eventIdFromUrl, encodedDbFromUrl) {
    const pView = document.getElementById('participant-view');
    pView.classList.remove('hidden');

    const decoded = encodedEvent ? decodeData(encodedEvent) : null;
    const dbUrlFromUrl = encodedDbFromUrl ? normalizeDbUrl(decodeData(encodedDbFromUrl) || '') : '';
    const dbUrl = dbUrlFromUrl || normalizeDbUrl(window.APP_CONFIG?.databaseUrl || '');
    const cloudEnabled = Boolean(dbUrl && eventIdFromUrl);

    const adminStateRaw = localStorage.getItem(STORAGE_KEY);
    const hasAdminInThisBrowser = Boolean(adminStateRaw);

    if (hasAdminInThisBrowser) {
      const backLink = document.getElementById('back-to-admin-link');
      backLink.href = getBaseUrl();
      backLink.classList.remove('hidden');
    }

    function loadLocalParticipantContext() {
      const adminState = hasAdminInThisBrowser ? loadAdminState() : null;
      const adminParticipant = adminState
        ? adminState.participants.find((p) => p.id === participantId)
        : null;

      if (adminState && adminParticipant) {
        return {
          config: {
            eventTitle: adminState.eventTitle,
            maxGifts: adminState.maxGifts,
            minAmount: adminState.minAmount || '',
            closingAt: adminState.closingAt,
            manualClosed: adminState.manualClosed,
          },
          participant: adminParticipant,
          saveGifts(nextGifts) {
            const latest = loadAdminState();
            const target = latest.participants.find((p) => p.id === participantId);
            if (target) {
              target.gifts = nextGifts;
              saveAdminState(latest);
            }
          },
        };
      }

      const storageKey = PARTICIPANT_STORAGE_PREFIX + participantId;
      let savedGifts = [];
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) savedGifts = JSON.parse(raw);
      } catch {
        savedGifts = [];
      }

      const config = decoded
        ? {
            eventTitle: decoded.t || 'Lista de Deseos de Navidad',
            maxGifts: decoded.m ?? null,
            minAmount: decoded.ma || '',
            closingAt: decoded.c || '',
            manualClosed: Boolean(decoded.mc),
          }
        : {
            eventTitle: 'Lista de Deseos de Navidad',
            maxGifts: null,
            minAmount: '',
            closingAt: '',
            manualClosed: false,
          };

      return {
        config,
        participant: {
          id: participantId,
          name: decoded?.pname || 'Participante',
          gifts: Array.isArray(savedGifts) ? savedGifts : [],
        },
        saveGifts(nextGifts) {
          localStorage.setItem(storageKey, JSON.stringify(nextGifts));
        },
      };
    }

    let ctx = loadLocalParticipantContext();
    let allParticipants = hasAdminInThisBrowser
      ? loadAdminState().participants
      : [ctx.participant];
    let secretSantaState = hasAdminInThisBrowser ? loadAdminState().secretSanta : null;
    let historyState = hasAdminInThisBrowser ? loadAdminState().history || {} : {};
    let removedFromEvent = false;
    let gateDismissed = false;
    let isSpinning = false;
    let activePTab = 'mine';

    // DOM refs
    const pTabNav = document.getElementById('p-tab-nav');
    const pTabBtns = document.querySelectorAll('.p-tab-btn');
    const pTabPanels = document.querySelectorAll('.p-tab-panel');
    const pRemovedBanner = document.getElementById('p-removed-banner');
    const pRouletteGate = document.getElementById('p-roulette-gate');
    const pGateCanvas = document.getElementById('p-gate-canvas');
    const pGateSpinBtn = document.getElementById('p-gate-spin-btn');
    const pGateActions = document.getElementById('p-gate-actions');
    const pGateResult = document.getElementById('p-gate-result');
    const pGateTargetName = document.getElementById('p-gate-target-name');
    const pGateContinueBtn = document.getElementById('p-gate-continue-btn');
    const pSecretPending = document.getElementById('p-secret-pending');
    const pSecretResultBox = document.getElementById('p-secret-result-box');
    const pSecretName = document.getElementById('p-secret-name');
    const pViewSecretGiftsBtn = document.getElementById('p-view-secret-gifts-btn');
    const pHistoryContainer = document.getElementById('p-history-container');
    const pAllListsContainer = document.getElementById('p-all-lists-container');
    const pRefreshAllBtn = document.getElementById('p-refresh-all-btn');
    const pEventTitle = document.getElementById('p-event-title');
    const pParticipantName = document.getElementById('p-participant-name');
    const pStatusBadge = document.getElementById('p-status-badge');
    const pDeadlineText = document.getElementById('p-deadline-text');
    const pClosedBanner = document.getElementById('p-closed-banner');
    const pFormCard = document.getElementById('p-form-card');
    const pFormTitle = document.getElementById('p-form-title');
    const pLimitInfo = document.getElementById('p-limit-info');
    const pMinAmountInfo = document.getElementById('p-min-amount-info');
    const pGiftCounter = document.getElementById('p-gift-counter');
    const pGiftForm = document.getElementById('p-gift-form');
    const pEditingGiftId = document.getElementById('p-editing-gift-id');
    const pGiftDesc = document.getElementById('p-gift-desc');
    const pGiftNotes = document.getElementById('p-gift-notes');
    const pGiftLink = document.getElementById('p-gift-link');
    const pSaveGiftBtn = document.getElementById('p-save-gift-btn');
    const pCancelEditBtn = document.getElementById('p-cancel-edit-btn');
    const pGiftsEmpty = document.getElementById('p-gifts-empty');
    const pGiftsList = document.getElementById('p-gifts-list');
    const pSyncCard = document.getElementById('p-sync-card');
    const pSendWhatsappBtn = document.getElementById('p-send-whatsapp-btn');
    const pCopySyncBtn = document.getElementById('p-copy-sync-btn');

    function getMySecretTarget() {
      if (!secretSantaState?.enabled || !secretSantaState.assignments) return null;
      const myAssign = secretSantaState.assignments[participantId];
      if (!myAssign || !myAssign.cipher) return null;
      const evId = eventIdFromUrl || (hasAdminInThisBrowser ? loadAdminState().eventId : '');
      const key = `${participantId}::navidad-secreto::${evId}`;
      const raw = xorDecipherText(myAssign.cipher, key);
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw);
        return { ...parsed, spun: Boolean(myAssign.spun) };
      } catch {
        return null;
      }
    }

    async function pullParticipantFromCloud(showToastOnDone = false) {
      if (!cloudEnabled) {
        if (hasAdminInThisBrowser) {
          const adm = loadAdminState();
          allParticipants = adm.participants;
          secretSantaState = adm.secretSanta;
          historyState = adm.history || {};
          removedFromEvent = !allParticipants.some((p) => p.id === participantId);
        } else {
          allParticipants = [ctx.participant];
        }
        renderParticipant();
        return;
      }
      try {
        const remote = await dbRequest(dbUrl, `events/${eventIdFromUrl}`, 'GET');
        if (remote?.config) {
          ctx.config = {
            eventTitle: remote.config.eventTitle || ctx.config.eventTitle,
            maxGifts: remote.config.maxGifts ?? null,
            minAmount: remote.config.minAmount || '',
            closingAt: remote.config.closingAt || '',
            manualClosed: Boolean(remote.config.manualClosed),
          };
        }
        if (remote && remote.participants && typeof remote.participants === 'object') {
          allParticipants = Object.entries(remote.participants).map(([id, pData]) => ({
            id,
            name: pData?.name || 'Participante',
            gifts: normalizeGifts(pData?.gifts),
          }));
          const me = allParticipants.find((p) => p.id === participantId);
          if (me) {
            removedFromEvent = false;
            ctx.participant.name = me.name;
            ctx.participant.gifts = me.gifts;
          } else {
            removedFromEvent = true;
          }
        }
        secretSantaState = remote?.secretSanta || null;
        historyState = remote?.history && typeof remote.history === 'object' ? remote.history : {};
        renderParticipant();
        if (showToastOnDone) showToast('Listas actualizadas');
      } catch {
        if (showToastOnDone) showToast('No se pudo actualizar desde la nube');
      }
    }

    function switchPTab(tab) {
      activePTab = tab;
      pTabBtns.forEach((b) => b.classList.toggle('active', b.dataset.ptab === activePTab));
      pTabPanels.forEach((panel) => panel.classList.toggle('active', panel.id === `ptab-${activePTab}`));
      if (activePTab === 'all' || activePTab === 'secret' || activePTab === 'history') {
        pullParticipantFromCloud(false);
      }
    }

    pTabBtns.forEach((btn) => {
      btn.addEventListener('click', () => switchPTab(btn.dataset.ptab));
    });

    pRefreshAllBtn.addEventListener('click', () => pullParticipantFromCloud(true));

    pViewSecretGiftsBtn.addEventListener('click', () => {
      switchPTab('all');
    });

    pGateSpinBtn.addEventListener('click', () => {
      if (isSpinning) return;
      const mySecret = getMySecretTarget();
      if (!mySecret) return;

      isSpinning = true;
      pGateSpinBtn.disabled = true;
      const wheelNames = allParticipants
        .filter((p) => p.id !== participantId)
        .map((p) => p.name);
      if (!wheelNames.includes(mySecret.name)) wheelNames.push(mySecret.name);

      spinWheelToTarget(pGateCanvas, wheelNames, mySecret.name, async () => {
        isSpinning = false;
        if (secretSantaState?.assignments?.[participantId]) {
          secretSantaState.assignments[participantId].spun = true;
        }
        if (hasAdminInThisBrowser) {
          const adm = loadAdminState();
          if (adm.secretSanta?.assignments?.[participantId]) {
            adm.secretSanta.assignments[participantId].spun = true;
            saveAdminState(adm);
          }
        }
        if (cloudEnabled) {
          await dbRequest(
            dbUrl,
            `events/${eventIdFromUrl}/secretSanta/assignments/${participantId}/spun`,
            'PUT',
            true
          ).catch(() => {});
        }
        pGateActions.classList.add('hidden');
        pGateTargetName.textContent = mySecret.name;
        pGateResult.classList.remove('hidden');
      });
    });

    pGateContinueBtn.addEventListener('click', () => {
      gateDismissed = true;
      renderParticipant();
    });

    async function saveParticipantGifts(nextGifts) {
      ctx.participant.gifts = nextGifts;
      ctx.saveGifts(nextGifts);
      if (cloudEnabled) {
        await dbRequest(
          dbUrl,
          `events/${eventIdFromUrl}/participants/${participantId}/gifts`,
          'PUT',
          nextGifts
        );
      }
    }

    function resetForm() {
      pEditingGiftId.value = '';
      pGiftDesc.value = '';
      pGiftNotes.value = '';
      pGiftLink.value = '';
      pFormTitle.textContent = 'Agregar un regalo';
      pSaveGiftBtn.textContent = 'Agregar regalo';
      pCancelEditBtn.classList.add('hidden');
    }

    pCancelEditBtn.addEventListener('click', resetForm);

    pGiftForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (cloudEnabled) {
        await pullParticipantFromCloud();
      } else {
        ctx = loadLocalParticipantContext();
      }

      if (isClosed(ctx.config)) {
        showToast('La recepción ya cerró. No se pueden hacer cambios.');
        renderParticipant();
        return;
      }

      const desc = pGiftDesc.value.trim();
      if (!desc) return;
      const notes = pGiftNotes.value.trim();
      const link = normalizeUrl(pGiftLink.value);
      const editingId = pEditingGiftId.value;
      const gifts = [...ctx.participant.gifts];

      if (editingId) {
        const idx = gifts.findIndex((g) => g.id === editingId);
        if (idx !== -1) {
          gifts[idx] = { ...gifts[idx], desc, notes, link };
        }
      } else {
        if (ctx.config.maxGifts && gifts.length >= ctx.config.maxGifts) {
          showToast(`Ya alcanzaste el límite de ${ctx.config.maxGifts} regalos.`);
          return;
        }
        gifts.push({
          id: generateId(),
          desc,
          notes,
          link,
        });
      }

      pSaveGiftBtn.disabled = true;
      try {
        await saveParticipantGifts(gifts);
        resetForm();
        renderParticipant();
        showToast(cloudEnabled ? '☁️ Regalo guardado en la nube' : 'Regalo guardado');
      } catch {
        showToast('No se pudo guardar en la nube. Intenta de nuevo.');
      } finally {
        pSaveGiftBtn.disabled = false;
      }
    });

    function buildSyncUrl() {
      const payload = {
        pid: ctx.participant.id,
        pname: ctx.participant.name,
        gifts: ctx.participant.gifts,
      };
      return `${getBaseUrl()}?import=${encodeData(payload)}`;
    }

    pSendWhatsappBtn.addEventListener('click', () => {
      const syncUrl = buildSyncUrl();
      const msg = `🎄 Hola! Soy ${ctx.participant.name}. Aquí te envío mi lista de deseos para "${ctx.config.eventTitle}" (${ctx.participant.gifts.length} ${ctx.participant.gifts.length === 1 ? 'regalo' : 'regalos'}):\n${syncUrl}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    });

    pCopySyncBtn.addEventListener('click', async () => {
      const ok = await copyToClipboard(buildSyncUrl());
      showToast(ok ? 'Enlace de tu lista copiado' : 'No se pudo copiar el enlace');
    });

    function renderParticipant() {
      if (!cloudEnabled) {
        ctx = loadLocalParticipantContext();
        if (hasAdminInThisBrowser) {
          const adm = loadAdminState();
          allParticipants = adm.participants;
          secretSantaState = adm.secretSanta;
          historyState = adm.history || {};
          removedFromEvent = !allParticipants.some((p) => p.id === participantId);
        } else {
          allParticipants = [ctx.participant];
        }
      }
      const { config, participant } = ctx;
      const closed = isClosed(config);
      const maxGifts = config.maxGifts;
      const count = participant.gifts.length;
      const limitReached = Boolean(maxGifts && count >= maxGifts);

      pEventTitle.textContent = config.eventTitle;
      pParticipantName.textContent = participant.name;
      pStatusBadge.textContent = closed ? 'Recepción cerrada' : 'Recepción abierta';
      pStatusBadge.className = `status-badge ${closed ? 'status-closed' : 'status-open'}`;

      if (closed) {
        pDeadlineText.textContent = config.manualClosed
          ? 'La recepción fue cerrada por el organizador'
          : config.closingAt
            ? `Cerró el ${formatDateTime(config.closingAt)}`
            : 'La recepción ha sido cerrada';
      } else if (config.closingAt) {
        const cd = formatCountdown(config.closingAt);
        pDeadlineText.textContent = `Cierra: ${formatDateTime(config.closingAt)}${cd ? ` (${cd})` : ''}`;
      } else {
        pDeadlineText.textContent = cloudEnabled ? '☁️ Guardado automático activo' : 'Recepción abierta';
      }

      // Handle removed participant
      if (removedFromEvent) {
        pRemovedBanner.classList.remove('hidden');
        pTabNav.classList.add('hidden');
        pRouletteGate.classList.add('hidden');
        pClosedBanner.classList.add('hidden');
        pTabPanels.forEach((panel) => panel.classList.add('hidden'));
        return;
      }
      pRemovedBanner.classList.add('hidden');
      pTabPanels.forEach((panel) => panel.classList.remove('hidden'));

      // Handle mandatory first-time roulette gate
      const mySecret = getMySecretTarget();
      const gateShowingResult = !pGateResult.classList.contains('hidden');
      const showGate = Boolean(mySecret && (!mySecret.spun || gateShowingResult) && !gateDismissed);
      if (showGate) {
        pTabNav.classList.add('hidden');
        pClosedBanner.classList.add('hidden');
        pTabPanels.forEach((panel) => panel.classList.add('hidden'));
        pRouletteGate.classList.remove('hidden');
        if (!isSpinning && !gateShowingResult) {
          const wheelNames = allParticipants
            .filter((p) => p.id !== participantId)
            .map((p) => p.name);
          if (!wheelNames.includes(mySecret.name)) wheelNames.push(mySecret.name);
          drawRouletteWheel(pGateCanvas, wheelNames, 0);
        }
        return;
      }
      pRouletteGate.classList.add('hidden');
      pTabNav.classList.remove('hidden');

      pClosedBanner.classList.toggle('hidden', !closed);
      pFormCard.classList.toggle('hidden', closed);
      // Hide manual WhatsApp return card when cloud DB is active
      pSyncCard.classList.toggle('hidden', cloudEnabled || (closed && count === 0));

      pGiftCounter.textContent = maxGifts ? `${count} / ${maxGifts}` : `${count}`;
      if (maxGifts) {
        pLimitInfo.textContent = limitReached
          ? `Alcanzaste el máximo de ${maxGifts} ${maxGifts === 1 ? 'regalo' : 'regalos'}. Puedes editar o quitar alguno si deseas cambiarlo.`
          : `Puedes proponer hasta ${maxGifts} ${maxGifts === 1 ? 'regalo' : 'regalos'}.`;
      } else {
        pLimitInfo.textContent = 'Puedes proponer la cantidad de regalos que desees.';
      }

      const clpText = formatCLP(config.minAmount);
      if (clpText) {
        pMinAmountInfo.textContent = `💰 Valor mínimo del regalo: ${clpText}`;
        pMinAmountInfo.classList.remove('hidden');
      } else {
        pMinAmountInfo.classList.add('hidden');
      }

      const isEditing = Boolean(pEditingGiftId.value);
      pGiftDesc.disabled = closed || (limitReached && !isEditing);
      pGiftNotes.disabled = closed || (limitReached && !isEditing);
      pGiftLink.disabled = closed || (limitReached && !isEditing);
      pSaveGiftBtn.disabled = closed || (limitReached && !isEditing);

      pGiftsEmpty.classList.toggle('hidden', count > 0);
      pGiftsList.innerHTML = '';

      participant.gifts.forEach((g, idx) => {
        pGiftsList.appendChild(
          createGiftListItem(g, idx, {
            editable: !closed,
            onEdit: () => {
              pEditingGiftId.value = g.id;
              pGiftDesc.value = g.desc;
              pGiftNotes.value = g.notes || '';
              pGiftLink.value = g.link || '';
              pFormTitle.textContent = 'Editar regalo';
              pSaveGiftBtn.textContent = 'Guardar cambios';
              pCancelEditBtn.classList.remove('hidden');
              renderParticipant();
              pGiftDesc.focus();
            },
            onDelete: async () => {
              const next = participant.gifts.filter((item) => item.id !== g.id);
              try {
                await saveParticipantGifts(next);
                if (pEditingGiftId.value === g.id) resetForm();
                renderParticipant();
                showToast('Regalo eliminado');
              } catch {
                showToast('No se pudo eliminar en la nube');
              }
            },
          })
        );
      });

      if (activePTab === 'all') {
        renderReadOnlyLists(pAllListsContainer, { participants: allParticipants });
      }
      if (activePTab === 'secret') {
        if (mySecret && mySecret.spun) {
          pSecretPending.classList.add('hidden');
          pSecretResultBox.classList.remove('hidden');
          pSecretName.textContent = mySecret.name;
        } else {
          pSecretPending.classList.remove('hidden');
          pSecretResultBox.classList.add('hidden');
        }
      }
      if (activePTab === 'history') {
        renderParticipantHistory(pHistoryContainer, historyState, participantId);
      }
    }

    renderParticipant();
    if (cloudEnabled) {
      pullParticipantFromCloud();
      setInterval(pullParticipantFromCloud, 10000);
    } else {
      setInterval(renderParticipant, 20000);
    }
  }

  // =========================================================
  // SHARED UI HELPER
  // =========================================================
  function createGiftListItem(gift, index, { editable, onEdit, onDelete }) {
    const li = document.createElement('li');
    li.className = 'gift-item';

    const top = document.createElement('div');
    top.className = 'gift-top';

    const title = document.createElement('div');
    title.className = 'gift-title';
    title.textContent = `${index + 1}. ${gift.desc}`;
    top.appendChild(title);

    if (editable) {
      const actions = document.createElement('div');
      actions.className = 'gift-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-sm btn-outline';
      editBtn.textContent = '✏️';
      editBtn.title = 'Editar regalo';
      editBtn.addEventListener('click', onEdit);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm btn-danger-outline';
      delBtn.textContent = '🗑️';
      delBtn.title = 'Eliminar regalo';
      delBtn.addEventListener('click', onDelete);

      actions.append(editBtn, delBtn);
      top.appendChild(actions);
    }

    li.appendChild(top);

    if (gift.notes) {
      const notes = document.createElement('div');
      notes.className = 'gift-notes';
      notes.textContent = `Observaciones: ${gift.notes}`;
      li.appendChild(notes);
    }

    if (gift.link) {
      const link = document.createElement('a');
      link.className = 'gift-link';
      link.href = gift.link;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `🔗 Abrir enlace de referencia (${gift.link})`;
      li.appendChild(link);
    }

    return li;
  }

  function renderReadOnlyLists(container, state) {
    container.innerHTML = '';
    if (!state.participants || state.participants.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.innerHTML = '<span class="empty-icon">🎁</span><p>Todavía no hay participantes registrados.</p>';
      container.appendChild(empty);
      return;
    }

    state.participants.forEach((p) => {
      const block = document.createElement('div');
      block.className = 'admin-participant-block';

      const header = document.createElement('div');
      header.className = 'admin-participant-header';

      const title = document.createElement('h3');
      title.textContent = `🎁 ${p.name}`;

      const pill = document.createElement('span');
      pill.className = 'counter-pill';
      pill.textContent = `${p.gifts.length} ${p.gifts.length === 1 ? 'regalo' : 'regalos'}`;

      header.append(title, pill);
      block.appendChild(header);

      if (p.gifts.length === 0) {
        const pEmpty = document.createElement('p');
        pEmpty.className = 'help-text';
        pEmpty.textContent = 'Sin regalos agregados todavía.';
        block.appendChild(pEmpty);
      } else {
        const ul = document.createElement('ul');
        ul.className = 'gifts-list';
        p.gifts.forEach((g, idx) => {
          ul.appendChild(createGiftListItem(g, idx, { editable: false }));
        });
        block.appendChild(ul);
      }

      container.appendChild(block);
    });
  }

  // =========================================================
  // PUBLIC READ-ONLY RESULTS MODE (REAL-TIME)
  // =========================================================
  function initResultsMode(eventIdFromUrl, encodedDbFromUrl) {
    const resultsView = document.getElementById('results-view');
    resultsView.classList.remove('hidden');

    const dbUrlFromUrl = encodedDbFromUrl ? normalizeDbUrl(decodeData(encodedDbFromUrl) || '') : '';
    const dbUrl = dbUrlFromUrl || normalizeDbUrl(window.APP_CONFIG?.databaseUrl || '');
    const cloudEnabled = Boolean(dbUrl && eventIdFromUrl);

    if (localStorage.getItem(STORAGE_KEY)) {
      const backLink = document.getElementById('r-back-to-admin-link');
      backLink.href = getBaseUrl();
      backLink.classList.remove('hidden');
    }

    const rEventTitle = document.getElementById('r-event-title');
    const rEventSummary = document.getElementById('r-event-summary');
    const rStatusBadge = document.getElementById('r-status-badge');
    const rDeadlineText = document.getElementById('r-deadline-text');
    const rMinAmountInfo = document.getElementById('r-min-amount-info');
    const rRefreshBtn = document.getElementById('r-refresh-btn');
    const rListsContainer = document.getElementById('r-lists-container');

    let viewState = loadAdminState();

    function renderResults() {
      const closed = isClosed(viewState);
      const totalGifts = viewState.participants.reduce((acc, p) => acc + p.gifts.length, 0);
      const pLabel = viewState.participants.length === 1 ? 'participante' : 'participantes';
      const gLabel = totalGifts === 1 ? 'regalo' : 'regalos';

      rEventTitle.textContent = viewState.eventTitle || 'Lista de Deseos de Navidad';
      rEventSummary.textContent = `${viewState.participants.length} ${pLabel} · ${totalGifts} ${gLabel}`;
      rStatusBadge.textContent = closed ? 'Recepción cerrada' : 'Recepción abierta';
      rStatusBadge.className = `status-badge ${closed ? 'status-closed' : 'status-open'}`;

      if (closed) {
        rDeadlineText.textContent = viewState.manualClosed
          ? 'La recepción fue cerrada por el organizador'
          : viewState.closingAt
            ? `Cerró el ${formatDateTime(viewState.closingAt)}`
            : 'Recepción cerrada';
      } else if (viewState.closingAt) {
        const cd = formatCountdown(viewState.closingAt);
        rDeadlineText.textContent = `Cierra: ${formatDateTime(viewState.closingAt)}${cd ? ` (${cd})` : ''}`;
      } else {
        rDeadlineText.textContent = cloudEnabled ? '☁️ Actualización en tiempo real' : 'Vista de resultados';
      }

      const clpText = formatCLP(viewState.minAmount);
      rMinAmountInfo.textContent = clpText
        ? `Valor mínimo sugerido: ${clpText} · Toca cualquier enlace para ver el regalo.`
        : 'Toca cualquier enlace de referencia para ver el regalo.';

      renderReadOnlyLists(rListsContainer, viewState);
    }

    async function pullResults(showToastOnDone = false) {
      if (!cloudEnabled) {
        viewState = loadAdminState();
        renderResults();
        return;
      }
      try {
        const remote = await dbRequest(dbUrl, `events/${eventIdFromUrl}`, 'GET');
        if (remote) {
          if (remote.config) {
            viewState.eventTitle = remote.config.eventTitle || viewState.eventTitle;
            viewState.maxGifts = remote.config.maxGifts ?? null;
            viewState.minAmount = remote.config.minAmount || '';
            viewState.closingAt = remote.config.closingAt || '';
            viewState.manualClosed = Boolean(remote.config.manualClosed);
          }
          if (remote.participants && typeof remote.participants === 'object') {
            viewState.participants = Object.entries(remote.participants).map(([id, pData]) => ({
              id,
              name: pData?.name || 'Participante',
              gifts: normalizeGifts(pData?.gifts),
            }));
          }
        }
        renderResults();
        if (showToastOnDone) showToast('Resultados actualizados');
      } catch {
        if (showToastOnDone) showToast('No se pudo actualizar desde la nube');
      }
    }

    rRefreshBtn.addEventListener('click', () => pullResults(true));
    renderResults();
    if (cloudEnabled) {
      pullResults(false);
      setInterval(() => pullResults(false), 10000);
    }
  }

  // =========================================================
  // ROULETTE WHEEL & HISTORY HELPERS
  // =========================================================
  function drawRouletteWheel(canvas, names, rotationRad) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const center = size / 2;
    const radius = center - 8;
    const sliceCount = Math.max(names.length, 1);
    const sliceAngle = (Math.PI * 2) / sliceCount;
    const colors = ['#1B4332', '#B91C1C', '#2D6A4F', '#D97706'];

    ctx.clearRect(0, 0, size, size);

    for (let i = 0; i < sliceCount; i++) {
      const start = rotationRad + i * sliceAngle;
      const end = start + sliceAngle;

      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.arc(center, center, radius, start, end);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#FAF7F2';
      ctx.stroke();

      ctx.save();
      ctx.translate(center, center);
      ctx.rotate(start + sliceAngle / 2);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
      const label = (names[i] || '').slice(0, 14);
      ctx.fillText(label, radius - 14, 5);
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(center, center, 18, 0, Math.PI * 2);
    ctx.fillStyle = '#FAF7F2';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#D97706';
    ctx.stroke();
  }

  function spinWheelToTarget(canvas, names, targetName, onDone) {
    const idx = Math.max(0, names.indexOf(targetName));
    const sliceAngle = (Math.PI * 2) / Math.max(names.length, 1);
    const targetMod = -Math.PI / 2 - (idx + 0.5) * sliceAngle;
    const totalRotation = Math.PI * 2 * 6 + ((targetMod % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

    const duration = 3400;
    const startTime = performance.now();

    function frame(now) {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      drawRouletteWheel(canvas, names, totalRotation * eased);
      if (t < 1) {
        requestAnimationFrame(frame);
      } else {
        onDone();
      }
    }
    requestAnimationFrame(frame);
  }

  function sortHistoryEntries(historyObj) {
    if (!historyObj || typeof historyObj !== 'object') return [];
    return Object.values(historyObj).sort((a, b) => {
      const ta = new Date(a?.archivedAt || 0).getTime();
      const tb = new Date(b?.archivedAt || 0).getTime();
      return tb - ta;
    });
  }

  function renderAdminHistory(container, historyObj) {
    container.innerHTML = '';
    const entries = sortHistoryEntries(historyObj);
    if (entries.length === 0) {
      container.innerHTML =
        '<div class="empty-state"><span class="empty-icon">📜</span><p>Aún no hay años guardados en el historial.</p></div>';
      return;
    }

    entries.forEach((entry) => {
      const yearCard = document.createElement('div');
      yearCard.className = 'admin-participant-block';

      const hHeader = document.createElement('div');
      hHeader.className = 'admin-participant-header';
      const title = document.createElement('h3');
      title.textContent = `🎄 ${entry.year || ''} — ${entry.label || 'Navidad'}`;
      hHeader.appendChild(title);
      yearCard.appendChild(hHeader);

      const participantsList = Object.entries(entry.participants || {}).map(([id, p]) => ({
        id,
        name: p?.name || 'Participante',
        gifts: normalizeGifts(p?.gifts),
      }));
      const inner = document.createElement('div');
      inner.className = 'admin-lists-container';
      renderReadOnlyLists(inner, { participants: participantsList });
      yearCard.appendChild(inner);
      container.appendChild(yearCard);
    });
  }

  function renderParticipantHistory(container, historyObj, participantId) {
    container.innerHTML = '';
    const entries = sortHistoryEntries(historyObj);
    const myYears = entries
      .map((entry) => {
        const pData = entry?.participants?.[participantId];
        if (!pData) return null;
        return {
          year: entry.year,
          label: entry.label,
          gifts: normalizeGifts(pData.gifts),
        };
      })
      .filter(Boolean);

    if (myYears.length === 0) {
      container.innerHTML =
        '<div class="empty-state"><span class="empty-icon">📜</span><p>Aún no tienes listas guardadas de años anteriores.</p></div>';
      return;
    }

    myYears.forEach((yr) => {
      const block = document.createElement('div');
      block.className = 'admin-participant-block';
      const header = document.createElement('div');
      header.className = 'admin-participant-header';
      const h3 = document.createElement('h3');
      h3.textContent = `🎄 ${yr.year || ''} — ${yr.label || 'Navidad'}`;
      const pill = document.createElement('span');
      pill.className = 'counter-pill';
      pill.textContent = `${yr.gifts.length} ${yr.gifts.length === 1 ? 'regalo' : 'regalos'}`;
      header.append(h3, pill);
      block.appendChild(header);

      if (yr.gifts.length === 0) {
        const pEmpty = document.createElement('p');
        pEmpty.className = 'help-text';
        pEmpty.textContent = 'Sin regalos registrados ese año.';
        block.appendChild(pEmpty);
      } else {
        const ul = document.createElement('ul');
        ul.className = 'gifts-list';
        yr.gifts.forEach((g, idx) => {
          ul.appendChild(createGiftListItem(g, idx, { editable: false }));
        });
        block.appendChild(ul);
      }
      container.appendChild(block);
    });
  }
})();
