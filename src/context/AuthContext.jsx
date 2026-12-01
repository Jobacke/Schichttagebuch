import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { auth } from '../firebase';
import { onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import { postToBoard, isEmbedded, isFromBoard, requestFromBoard } from '../utils/boardBridge';

const AuthContext = createContext();

const REQUIRE_PASSWORD_KEY = 'schichttagebuch_require_password';
const AUTO_AUTH_KEY = 'schichttagebuch_auto_auth_v1';
const DEFAULT_JOHANNES_USER = {
    uid: 'johannes_default',
    email: 'johannes@vjbackhaus.com',
    displayName: 'Johannes',
    isDefaultUser: true
};

// In-memory fallback so Board auto-auth still works if Safari/ITP blocks localStorage in cross-origin iframes
let memoryAutoAuthRaw = '';
let pendingAutoSignIn = null;

function readStoredAutoAuthRaw() {
    if (memoryAutoAuthRaw) return memoryAutoAuthRaw;
    try {
        const raw = localStorage.getItem(AUTO_AUTH_KEY) || '';
        if (raw) memoryAutoAuthRaw = raw;
        return raw;
    } catch {
        return '';
    }
}

function writeStoredAutoAuthRaw(raw, { syncToBoard = false } = {}) {
    if (!raw) return;
    memoryAutoAuthRaw = raw;
    try {
        localStorage.setItem(AUTO_AUTH_KEY, raw);
    } catch {
        /* ignore iframe storage restrictions */
    }
    if (syncToBoard) {
        postToBoard({ type: 'board-storage-set', key: AUTO_AUTH_KEY, value: raw });
    }
}

function parseAutoAuthRaw(raw) {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(decodeURIComponent(escape(atob(raw))));
        if (parsed && parsed.e && parsed.p) return parsed;
    } catch {
        /* ignore malformed value */
    }
    return null;
}

// Synchronously absorb #board_schicht_auth=... from Board parent window if present
(function absorbBoardHashAuth() {
    if (typeof window === 'undefined') return;
    try {
        const hash = window.location.hash || '';
        const m = hash.match(/[#&]board_schicht_auth=([^&]+)/);
        if (m) {
            const raw = decodeURIComponent(m[1]);
            if (raw) {
                writeStoredAutoAuthRaw(raw);
            }
            const cleaned = hash
                .replace(/([#&])board_schicht_auth=[^&]+&?/, '$1')
                .replace(/[?&]+$/, '');
            window.history.replaceState({}, document.title, window.location.pathname + window.location.search + (cleaned === '#' ? '' : cleaned));
        }
    } catch {
        /* ignore */
    }
})();

function saveAutoAuth(email, password) {
    if (!email || !password) return;
    try {
        const encoded = btoa(unescape(encodeURIComponent(JSON.stringify({ e: email.trim(), p: password }))));
        writeStoredAutoAuthRaw(encoded, { syncToBoard: true });
    } catch {
        /* ignore */
    }
}

function getSavedAutoAuth(rawOverride) {
    return parseAutoAuthRaw(rawOverride || readStoredAutoAuthRaw());
}

async function tryBackgroundSignIn(rawOverride) {
    if (!auth || auth.currentUser || isPasswordRequired()) return false;
    const saved = getSavedAutoAuth(rawOverride);
    if (!saved) return false;
    if (pendingAutoSignIn) {
        return pendingAutoSignIn;
    }
    pendingAutoSignIn = signInWithEmailAndPassword(auth, saved.e, saved.p)
        .then(() => true)
        .catch(() => false)
        .finally(() => {
            pendingAutoSignIn = null;
        });
    return pendingAutoSignIn;
}

export function isPasswordRequired() {
    try { return localStorage.getItem(REQUIRE_PASSWORD_KEY) === 'true'; } catch { return false; }
}

export function setPasswordRequiredStorage(val) {
    try {
        if (val) localStorage.setItem(REQUIRE_PASSWORD_KEY, 'true');
        else localStorage.removeItem(REQUIRE_PASSWORD_KEY);
    } catch {
        /* ignore */
    }
}

export function AuthProvider({ children }) {
    const [firebaseUser, setFirebaseUser] = useState(null);
    const [requirePassword, setRequirePasswordState] = useState(() => isPasswordRequired());
    const [forceLogin, setForceLogin] = useState(false);
    const [loading, setLoading] = useState(true);
    const isBoardEmbedded = isEmbedded();

    const openCloudLogin = useCallback(() => {
        setForceLogin(true);
    }, []);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onOpenLogin = () => setForceLogin(true);
        window.addEventListener('schichttagebuch-open-cloud-login', onOpenLogin);
        return () => window.removeEventListener('schichttagebuch-open-cloud-login', onOpenLogin);
    }, []);

    useEffect(() => {
        if (!auth) {
            setLoading(false);
            return;
        }
        let cancelled = false;
        let autoLoginAttempted = false;
        const unsubscribe = onAuthStateChanged(auth, async (user) => {
            if (cancelled) return;
            if (user) {
                setFirebaseUser(user);
                setForceLogin(false);
                try {
                    localStorage.setItem('schichttagebuch_last_uid', user.uid);
                    if (user.email) localStorage.setItem('schichttagebuch_last_email', user.email);
                } catch {
                    /* ignore */
                }
                // Keep Board vault in sync with saved credentials & cloud GitHub bridge token
                const existingRaw = readStoredAutoAuthRaw();
                if (existingRaw && isEmbedded()) {
                    postToBoard({ type: 'board-storage-set', key: AUTO_AUTH_KEY, value: existingRaw });
                }
                import('../utils/integrationSecrets.js')
                    .then((m) => m.getBridgeToken?.())
                    .catch(() => {});
                setLoading(false);
                return;
            }
            if (!autoLoginAttempted && !isPasswordRequired()) {
                autoLoginAttempted = true;
                let raw = readStoredAutoAuthRaw();
                if (!raw && isEmbedded()) {
                    raw = await requestFromBoard(AUTO_AUTH_KEY, 900);
                    if (raw) {
                        writeStoredAutoAuthRaw(raw);
                    }
                }
                if (raw && !cancelled) {
                    const ok = await tryBackgroundSignIn(raw);
                    if (ok || cancelled) return;
                }
            }
            if (!cancelled) {
                setFirebaseUser(null);
                setLoading(false);
            }
        });
        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, []);

    useEffect(() => {
        if (!isEmbedded()) return undefined;
        const onMessage = async (event) => {
            if (!isFromBoard(event)) return;
            const data = event.data;
            if (!data || typeof data !== 'object') return;
            if (data.type === 'board-storage-value' && data.key === AUTO_AUTH_KEY && data.value) {
                writeStoredAutoAuthRaw(String(data.value));
                await tryBackgroundSignIn(String(data.value));
            }
        };
        window.addEventListener('message', onMessage);
        postToBoard({ type: 'board-storage-get', key: AUTO_AUTH_KEY });
        return () => window.removeEventListener('message', onMessage);
    }, []);

    const setRequirePassword = (val) => {
        setPasswordRequiredStorage(val);
        setRequirePasswordState(Boolean(val));
    };

    const login = async (email, password) => {
        setForceLogin(false);
        const cred = await signInWithEmailAndPassword(auth, email, password);
        saveAutoAuth(email, password);
        return cred;
    };

    const register = async (email, password) => {
        setForceLogin(false);
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        saveAutoAuth(email, password);
        return cred;
    };

    const logout = async () => {
        setForceLogin(true);
        if (firebaseUser) {
            await signOut(auth);
        }
    };

    const skipLogin = () => {
        setForceLogin(false);
        setRequirePassword(false);
    };

    const currentUser = firebaseUser || ((!requirePassword && !forceLogin) ? DEFAULT_JOHANNES_USER : null);

    return (
        <AuthContext.Provider value={{
            currentUser,
            firebaseUser,
            requirePassword,
            setRequirePassword,
            isBoardEmbedded,
            openCloudLogin,
            skipLogin,
            login,
            register,
            logout,
            loading
        }}>
            {!loading && children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    return useContext(AuthContext);
}
