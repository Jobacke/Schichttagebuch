/**
 * Kommunikation mit den eigenen Boards (aufgaben.vjbackhaus.de, freizeit.vjbackhaus.de,
 * familiendashboard.vjbackhaus.de, board.vjbackhaus.de), wenn das Schichttagebuch dort eingebettet ist.
 * Nachrichten gehen nur an diese vertrauenswürdigen Board-Origins, und nur Antworten von dort
 * werden angenommen – so kann keine fremde Seite Token oder Anmeldedaten abgreifen oder unterschieben.
 */
export const BOARD_ORIGINS = [
  'https://aufgaben.vjbackhaus.de',
  'https://freizeit.vjbackhaus.de',
  'https://familiendashboard.vjbackhaus.de',
  'https://board.vjbackhaus.de'
];
export const BOARD_ORIGIN = BOARD_ORIGINS[0];

const ALLOWED_BOARD_ORIGINS = new Set(BOARD_ORIGINS);
let detectedBoardOrigin = '';

export function isEmbedded() {
  try {
    return typeof window !== 'undefined' && !!window.parent && window.parent !== window;
  } catch {
    return false;
  }
}

export function getBoardOrigin() {
  if (detectedBoardOrigin && ALLOWED_BOARD_ORIGINS.has(detectedBoardOrigin)) {
    return detectedBoardOrigin;
  }
  if (typeof window === 'undefined') return '';
  try {
    const ancestors = window.location?.ancestorOrigins;
    if (ancestors && ancestors.length > 0 && ALLOWED_BOARD_ORIGINS.has(ancestors[0])) {
      detectedBoardOrigin = ancestors[0];
      return detectedBoardOrigin;
    }
  } catch {
    /* ignore */
  }
  try {
    if (typeof document !== 'undefined' && document.referrer) {
      const refOrigin = new URL(document.referrer).origin;
      if (ALLOWED_BOARD_ORIGINS.has(refOrigin)) {
        detectedBoardOrigin = refOrigin;
        return detectedBoardOrigin;
      }
    }
  } catch {
    /* ignore */
  }
  return '';
}

export function postToBoard(message) {
  if (!isEmbedded()) return;
  const knownOrigin = getBoardOrigin();
  const targets = knownOrigin ? [knownOrigin] : BOARD_ORIGINS;
  for (const origin of targets) {
    try {
      // Der Browser stellt die Nachricht nur zu, wenn das umgebende Fenster wirklich dieses Board ist
      window.parent.postMessage(message, origin);
    } catch {
      /* ignore */
    }
  }
}

export function isFromBoard(event) {
  if (!event || event.source !== window.parent) return false;
  if (!ALLOWED_BOARD_ORIGINS.has(event.origin)) return false;
  detectedBoardOrigin = event.origin;
  return true;
}

/**
 * Fragt einen gespeicherten Wert aus dem Board-Vault an (board-storage-get) und wartet kurz
 * auf die Antwort (board-storage-value). Gibt '' zurück, wenn nicht im Board eingebettet
 * oder kein Wert vorhanden ist.
 */
export function requestFromBoard(key, timeoutMs = 1000) {
  if (!isEmbedded() || !key || typeof window === 'undefined') {
    return Promise.resolve('');
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(typeof val === 'string' ? val : '');
    };
    const onMessage = (event) => {
      if (!isFromBoard(event)) return;
      const data = event.data;
      if (data && typeof data === 'object' && data.type === 'board-storage-value' && data.key === key) {
        finish(String(data.value || ''));
      }
    };
    const timer = setTimeout(() => finish(''), timeoutMs);
    window.addEventListener('message', onMessage);
    postToBoard({ type: 'board-storage-get', key });
  });
}
