import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { authApi } from '../services/authApi';
import { setActiveWorkspaceUser } from '../lib/workspaceStore';
import { AuthResponse, User, UserPreferences } from '../types/auth';
import { PinLength, PinStatus, PinVerifyResult } from '../types/pin';

const TAB_UNLOCK_KEY = 'pfm_tab_unlocked';
const PIN_SYNC_CHANNEL = 'pfm_pin_sync';
const PIN_SYNC_STORAGE_KEY = 'pfm_pin_sync_evt';

interface AuthContextType {
  user: User | null;
  preferences: UserPreferences | null;
  pinStatus: PinStatus | null;
  isPinLocked: boolean;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<User>;
  register: (fullName: string, email: string, password: string) => Promise<AuthResponse>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  refreshPinStatus: () => Promise<PinStatus | null>;
  setupPin: (pin: string, confirmPin: string, pinLength?: PinLength) => Promise<PinStatus>;
  verifyPin: (pin: string) => Promise<PinVerifyResult>;
  lockApp: () => Promise<void>;
  updatePreferences: (pref: Partial<UserPreferences>) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function markTabUnlockedSession(unlocked: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (unlocked) {
        window.sessionStorage.setItem(TAB_UNLOCK_KEY, '1');
      } else {
        window.sessionStorage.removeItem(TAB_UNLOCK_KEY);
      }
    }
  } catch {
    // Ignore storage restrictions
  }
}

function hasTabUnlockedMarker(): boolean {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem(TAB_UNLOCK_KEY) === '1';
    }
  } catch {
    // Ignore
  }
  return false;
}

function broadcastPinSyncEvent(type: 'LOCKED' | 'UNLOCKED' | 'ACTIVITY', ts = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(PIN_SYNC_CHANNEL);
      ch.postMessage({ type, ts });
      ch.close();
    }
  } catch {
    // Ignore BroadcastChannel errors
  }
  try {
    if (window.localStorage) {
      window.localStorage.setItem(PIN_SYNC_STORAGE_KEY, JSON.stringify({ type, ts }));
    }
  } catch {
    // Ignore localStorage restrictions
  }
}

async function checkAnotherOpenTabUnlocked(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    typeof BroadcastChannel === 'undefined' ||
    import.meta.env.MODE === 'test'
  ) {
    return false;
  }
  return await new Promise<boolean>((resolve) => {
    let settled = false;
    let ch: BroadcastChannel | null = null;
    const finish = (val: boolean) => {
      if (settled) return;
      settled = true;
      try {
        ch?.close();
      } catch {
        // Ignore
      }
      resolve(val);
    };
    try {
      ch = new BroadcastChannel(PIN_SYNC_CHANNEL);
      ch.onmessage = (evt: MessageEvent<{ type?: string }>) => {
        if (evt.data?.type === 'TAB_ACTIVE_PONG' || evt.data?.type === 'UNLOCKED') {
          finish(true);
        }
      };
      ch.postMessage({ type: 'TAB_ACTIVE_PING' });
      window.setTimeout(() => finish(false), 75);
    } catch {
      finish(false);
    }
  });
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [pinStatus, setPinStatus] = useState<PinStatus | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const lastActivityTsRef = useRef<number>(Date.now());
  const lastServerHeartbeatTsRef = useRef<number>(0);
  const lockInFlightRef = useRef<boolean>(false);

  const fetchPinStatusSafe = useCallback(async (): Promise<PinStatus | null> => {
    if (typeof authApi.getPinStatus !== 'function') {
      return null;
    }
    try {
      const st = await authApi.getPinStatus();
      setPinStatus(st);
      return st;
    } catch {
      return null;
    }
  }, []);

  const lockApp = useCallback(async (): Promise<void> => {
    if (lockInFlightRef.current) return;
    lockInFlightRef.current = true;
    markTabUnlockedSession(false);
    setPinStatus((prev) => (prev ? { ...prev, is_locked: prev.pin_enabled } : prev));
    broadcastPinSyncEvent('LOCKED');
    try {
      if (typeof authApi.lockPinSession === 'function') {
        const st = await authApi.lockPinSession();
        setPinStatus(st);
      }
    } catch {
      // Keep local lock active if backend already returned 423 or is briefly unreachable
    } finally {
      lockInFlightRef.current = false;
    }
  }, []);

  const fetchSession = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      await authApi.getCsrf();
      const me = await authApi.getMe();
      setActiveWorkspaceUser(me.id);
      setUser(me);
      try {
        const prefs = await authApi.getPreferences();
        setPreferences(prefs);
      } catch {
        // Fallback default
      }

      const st = await fetchPinStatusSafe();
      if (st && st.pin_enabled && !st.is_locked) {
        // Detect browser reopening vs same-tab F5 refresh or multi-tab navigation
        const sameTab = hasTabUnlockedMarker();
        const otherTabActive = sameTab ? true : await checkAnotherOpenTabUnlocked();
        if (!sameTab && !otherTabActive && import.meta.env.MODE !== 'test') {
          if (typeof authApi.lockPinSession === 'function') {
            try {
              const lockedSt = await authApi.lockPinSession();
              setPinStatus(lockedSt);
            } catch {
              setPinStatus({ ...st, is_locked: true });
            }
          } else {
            setPinStatus({ ...st, is_locked: true });
          }
        } else {
          markTabUnlockedSession(true);
          lastActivityTsRef.current = Date.now();
        }
      } else if (st && !st.pin_enabled) {
        markTabUnlockedSession(false);
      }
    } catch {
      markTabUnlockedSession(false);
      setActiveWorkspaceUser(null);
      setUser(null);
      setPreferences(null);
      setPinStatus(null);
    } finally {
      setIsLoading(false);
    }
  }, [fetchPinStatusSafe]);

  useEffect(() => {
    void fetchSession();
  }, [fetchSession]);

  // Listen to global session expiry (401) and server PIN lock (423) events
  useEffect(() => {
    const handleSessionExpired = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      markTabUnlockedSession(false);
      setActiveWorkspaceUser(null);
      setUser(null);
      setPreferences(null);
      setPinStatus(null);
      setError(detail || 'Your session has expired. Please sign in again.');
    };
    const handleServerPinLocked = () => {
      markTabUnlockedSession(false);
      setPinStatus((prev) => (prev ? { ...prev, is_locked: prev.pin_enabled } : prev));
      broadcastPinSyncEvent('LOCKED');
    };
    window.addEventListener('pfm:session-expired', handleSessionExpired);
    window.addEventListener('pfm:pin-locked', handleServerPinLocked);
    return () => {
      window.removeEventListener('pfm:session-expired', handleSessionExpired);
      window.removeEventListener('pfm:pin-locked', handleServerPinLocked);
    };
  }, []);

  // Multi-tab lock / unlock / activity synchronization
  useEffect(() => {
    if (typeof window === 'undefined' || !user) return;
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(PIN_SYNC_CHANNEL);
        bc.onmessage = (evt: MessageEvent<{ type?: string; ts?: number }>) => {
          const msg = evt.data;
          if (!msg?.type) return;
          if (msg.type === 'TAB_ACTIVE_PING') {
            if (pinStatus?.pin_enabled && !pinStatus?.is_locked && hasTabUnlockedMarker()) {
              bc?.postMessage({ type: 'TAB_ACTIVE_PONG', ts: Date.now() });
            }
          } else if (msg.type === 'LOCKED') {
            markTabUnlockedSession(false);
            setPinStatus((prev) => (prev ? { ...prev, is_locked: prev.pin_enabled } : prev));
          } else if (msg.type === 'UNLOCKED') {
            markTabUnlockedSession(true);
            lastActivityTsRef.current = msg.ts || Date.now();
            void fetchPinStatusSafe();
          } else if (msg.type === 'ACTIVITY' && typeof msg.ts === 'number') {
            lastActivityTsRef.current = Math.max(lastActivityTsRef.current, msg.ts);
          }
        };
      } catch {
        bc = null;
      }
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key !== PIN_SYNC_STORAGE_KEY || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue) as { type?: string; ts?: number };
        if (parsed.type === 'LOCKED') {
          markTabUnlockedSession(false);
          setPinStatus((prev) => (prev ? { ...prev, is_locked: prev.pin_enabled } : prev));
        } else if (parsed.type === 'UNLOCKED') {
          markTabUnlockedSession(true);
          lastActivityTsRef.current = parsed.ts || Date.now();
          void fetchPinStatusSafe();
        } else if (parsed.type === 'ACTIVITY' && typeof parsed.ts === 'number') {
          lastActivityTsRef.current = Math.max(lastActivityTsRef.current, parsed.ts);
        }
      } catch {
        // Ignore malformed event
      }
    };

    window.addEventListener('storage', onStorage);
    return () => {
      try {
        bc?.close();
      } catch {
        // Ignore
      }
      window.removeEventListener('storage', onStorage);
    };
  }, [user, pinStatus?.pin_enabled, pinStatus?.is_locked, fetchPinStatusSafe]);

  // Automatic inactivity lock tracker & server heartbeat sync
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      import.meta.env.MODE === 'test' ||
      !user ||
      !pinStatus?.pin_enabled ||
      pinStatus?.is_locked
    ) {
      return;
    }

    lastActivityTsRef.current = Date.now();
    const timeoutSec = pinStatus.pin_auto_lock_seconds;
    let immediateArmed = false;
    const armTimer = window.setTimeout(() => {
      immediateArmed = true;
    }, 800);

    const recordInteraction = () => {
      const now = Date.now();
      lastActivityTsRef.current = now;
      if (now - lastServerHeartbeatTsRef.current >= 45000) {
        lastServerHeartbeatTsRef.current = now;
        broadcastPinSyncEvent('ACTIVITY', now);
        if (typeof authApi.recordPinActivity === 'function') {
          void authApi.recordPinActivity().catch(() => {});
        }
      }
    };

    const handleVisibilityOrBlur = () => {
      if (timeoutSec === 0 && immediateArmed) {
        if (document.visibilityState === 'hidden' || !document.hasFocus()) {
          void lockApp();
        }
      }
    };

    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((evt) => window.addEventListener(evt, recordInteraction, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibilityOrBlur);
    window.addEventListener('blur', handleVisibilityOrBlur);

    const idleInterval = window.setInterval(() => {
      const effectiveMs = (timeoutSec === 0 ? 15 : timeoutSec) * 1000;
      if (Date.now() - lastActivityTsRef.current >= effectiveMs) {
        void lockApp();
      }
    }, 5000);

    return () => {
      window.clearTimeout(armTimer);
      window.clearInterval(idleInterval);
      events.forEach((evt) => window.removeEventListener(evt, recordInteraction));
      document.removeEventListener('visibilitychange', handleVisibilityOrBlur);
      window.removeEventListener('blur', handleVisibilityOrBlur);
    };
  }, [user, pinStatus?.pin_enabled, pinStatus?.is_locked, pinStatus?.pin_auto_lock_seconds, lockApp]);

  const login = async (email: string, password: string): Promise<User> => {
    setError(null);
    const res = await authApi.login(email, password);
    setActiveWorkspaceUser(res.user.id);
    setUser(res.user);
    markTabUnlockedSession(true);
    lastActivityTsRef.current = Date.now();
    try {
      const prefs = await authApi.getPreferences();
      setPreferences(prefs);
    } catch {
      // Ignored
    }
    const st = await fetchPinStatusSafe();
    markTabUnlockedSession(!st || !st.pin_enabled || !st.is_locked);
    if (st && st.pin_enabled && st.is_locked) {
      broadcastPinSyncEvent('LOCKED');
    } else {
      broadcastPinSyncEvent('UNLOCKED');
    }
    return res.user;
  };

  const register = async (
    fullName: string,
    email: string,
    password: string
  ): Promise<AuthResponse> => {
    setError(null);
    return await authApi.register(fullName, email, password);
  };

  const logout = async (): Promise<void> => {
    try {
      await authApi.logout();
    } catch {
      // Clear client state even if network fails
    } finally {
      markTabUnlockedSession(false);
      broadcastPinSyncEvent('LOCKED');
      setActiveWorkspaceUser(null);
      setUser(null);
      setPreferences(null);
      setPinStatus(null);
    }
  };

  const refreshUser = async (): Promise<void> => {
    try {
      const me = await authApi.getMe();
      setActiveWorkspaceUser(me.id);
      setUser(me);
      try {
        const prefs = await authApi.getPreferences();
        setPreferences(prefs);
      } catch {
        // Keep existing preferences
      }
      await fetchPinStatusSafe();
    } catch {
      markTabUnlockedSession(false);
      setActiveWorkspaceUser(null);
      setUser(null);
      setPinStatus(null);
    }
  };

  const setupPin = async (
    pin: string,
    confirmPin: string,
    pinLength: PinLength = 6
  ): Promise<PinStatus> => {
    const st = await authApi.setupPin(pin, confirmPin, pinLength);
    setPinStatus(st);
    markTabUnlockedSession(true);
    lastActivityTsRef.current = Date.now();
    broadcastPinSyncEvent('UNLOCKED');
    await refreshUser();
    return st;
  };

  const verifyPin = async (pin: string): Promise<PinVerifyResult> => {
    const res = await authApi.verifyPin(pin);
    if (res.ok) {
      markTabUnlockedSession(true);
      lastActivityTsRef.current = Date.now();
      setPinStatus((prev) => (prev ? { ...prev, is_locked: false } : prev));
      broadcastPinSyncEvent('UNLOCKED');
      await fetchPinStatusSafe();
    }
    return res;
  };

  const handleUpdatePreferences = async (pref: Partial<UserPreferences>): Promise<void> => {
    const updated = await authApi.updatePreferences(pref);
    setPreferences(updated);
  };

  const isPinLocked = Boolean(user && pinStatus?.pin_enabled && pinStatus?.is_locked);

  return (
    <AuthContext.Provider
      value={{
        user,
        preferences,
        pinStatus,
        isPinLocked,
        isAuthenticated: !!user,
        isLoading,
        error,
        login,
        register,
        logout,
        refreshUser,
        refreshPinStatus: fetchPinStatusSafe,
        setupPin,
        verifyPin,
        lockApp,
        updatePreferences: handleUpdatePreferences,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export function useOptionalAuth(): AuthContextType | null {
  return useContext(AuthContext) ?? null;
}
