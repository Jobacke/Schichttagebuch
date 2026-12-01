/**
 * Kommunikation mit dem Board (board.vjbackhaus.de), wenn das Schichttagebuch dort eingebettet ist.
 * Nachrichten gehen nur an das echte Board, und nur Antworten vom echten Board werden angenommen –
 * so kann keine fremde Seite, die die App einbettet, Token oder Anmeldedaten abgreifen oder unterschieben.
 */
export const BOARD_ORIGIN = 'https://board.vjbackhaus.de';

export function isEmbedded() {
  try {
    return typeof window !== 'undefined' && !!window.parent && window.parent !== window;
  } catch {
    return false;
  }
}

export function postToBoard(message) {
  if (!isEmbedded()) return;
  try {
    // Der Browser stellt die Nachricht nur zu, wenn das umgebende Fenster wirklich das Board ist
    window.parent.postMessage(message, BOARD_ORIGIN);
  } catch {
    /* ignore */
  }
}

export function isFromBoard(event) {
  return !!event && event.origin === BOARD_ORIGIN && event.source === window.parent;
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
