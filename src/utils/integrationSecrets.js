/**
 * Private integration secrets of the signed-in user:
 *   users/{uid}/data/integrations  { githubBridgeToken, updatedAt }
 * Includes an in-memory + local cache of the user's own token and bidirectional Board vault sync
 * (board-storage-set / board-storage-get), so the Cloud-Autopilot token is also available inside
 * the Board iframe when 3rd-party localStorage is isolated.
 * There is deliberately NO built-in fallback token: the repository is public, so any token
 * in the source code (even obfuscated) can be read by anyone.
 */
import { doc, getDoc, setDoc, deleteField } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { postToBoard, isEmbedded, isFromBoard, requestFromBoard } from './boardBridge';

const LOCAL_TOKEN_KEY = 'schichttagebuch_bridge_token_v1';
let memoryToken = '';

function getLocalCachedToken() {
  if (memoryToken) return memoryToken;
  try {
    const val = (localStorage.getItem(LOCAL_TOKEN_KEY) || '').trim();
    if (val) memoryToken = val;
    return val;
  } catch {
    return '';
  }
}

function setLocalCachedToken(val, { syncToBoard = true } = {}) {
  const clean = String(val || '').trim();
  memoryToken = clean;
  try {
    if (clean) {
      localStorage.setItem(LOCAL_TOKEN_KEY, clean);
    } else {
      localStorage.removeItem(LOCAL_TOKEN_KEY);
    }
  } catch {
    /* ignore iframe storage restrictions */
  }
  if (syncToBoard) {
    postToBoard(
      clean
        ? { type: 'board-storage-set', key: LOCAL_TOKEN_KEY, value: clean }
        : { type: 'board-storage-remove', key: LOCAL_TOKEN_KEY }
    );
  }
}

// Proactively hydrate token from Board vault when running embedded in board.vjbackhaus.de
if (typeof window !== 'undefined' && isEmbedded()) {
  window.addEventListener('message', (event) => {
    if (!isFromBoard(event)) return;
    const data = event.data;
    if (data && typeof data === 'object' && data.type === 'board-storage-value' && data.key === LOCAL_TOKEN_KEY && data.value) {
      setLocalCachedToken(String(data.value), { syncToBoard: false });
    }
  });
  postToBoard({ type: 'board-storage-get', key: LOCAL_TOKEN_KEY });
}

function ref() {
  const uid = auth?.currentUser?.uid;
  if (!uid) return null;
  return doc(db, `users/${uid}/data`, 'integrations');
}

export async function getBridgeToken() {
  try {
    const docRef = ref();
    if (docRef) {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const cloudTok = String(snap.data().githubBridgeToken || '').trim();
        if (cloudTok) {
          setLocalCachedToken(cloudTok, { syncToBoard: true });
          return cloudTok;
        }
      }
    }
  } catch {
    // Fallback to local cache / Board vault below
  }
  const local = getLocalCachedToken();
  if (local) return local;

  if (isEmbedded()) {
    const fromBoard = (await requestFromBoard(LOCAL_TOKEN_KEY, 1200)).trim();
    if (fromBoard) {
      setLocalCachedToken(fromBoard, { syncToBoard: false });
      return fromBoard;
    }
  }
  return '';
}

export async function saveBridgeToken(token) {
  const value = String(token || '').trim();
  setLocalCachedToken(value, { syncToBoard: true });
  const docRef = ref();
  if (docRef) {
    await setDoc(
      docRef,
      { githubBridgeToken: value ? value : deleteField(), updatedAt: Date.now() },
      { merge: true }
    );
  }
}
