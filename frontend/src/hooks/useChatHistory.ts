import { useState, useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { storageKey } from "@/lib/storage";
import { deleteBoard, listBoards, saveBoard } from "@/lib/api";

export interface ChatSession {
  id: string;
  name: string;
  icon: string;
  canvas_id: string | null;
  created_at: string;
  updated_at: string;
}

const SESSIONS_KEY = storageKey("chat-sessions");
const SESSION_ID_KEY = storageKey("active-session");

function generateUUID(): string {
  return crypto.randomUUID ? crypto.randomUUID() : 
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
}

function loadSessionsFromStorage(): ChatSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Deduplicate by id on load
    const seen = new Set<string>();
    return parsed.filter((s: ChatSession) => {
      if (!s.id || seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  } catch {
    return [];
  }
}

function saveSessionsToStorage(sessions: ChatSession[]) {
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
  } catch (e) {
    console.error("Failed to save sessions:", e);
  }
}

function loadActiveSessionId(): string | null {
  try {
    return localStorage.getItem(SESSION_ID_KEY);
  } catch {
    return null;
  }
}

function saveActiveSessionId(id: string | null) {
  try {
    if (id) {
      localStorage.setItem(SESSION_ID_KEY, id);
    } else {
      localStorage.removeItem(SESSION_ID_KEY);
    }
  } catch {
    // Storage unavailable: the active board simply is not remembered.
  }
}

function createSessionSync(): ChatSession {
  const id = generateUUID();
  const canvasId = generateUUID();
  const now = new Date().toISOString();
  return {
    id,
    name: "New Canvas",
    icon: "lightbulb",
    canvas_id: canvasId,
    created_at: now,
    updated_at: now,
  };
}

export function useChatHistory() {
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadSessionsFromStorage());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => loadActiveSessionId());
  const [isLoading, setIsLoading] = useState(false);
  const lastCreatedRef = useRef<number>(0);
  const initializedRef = useRef(false);
  const remoteSyncedRef = useRef(false);
  const sessionsRef = useRef(sessions);

  // Keep sessionsRef in sync
  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  // Persist sessions whenever they change
  useEffect(() => {
    saveSessionsToStorage(sessions);
  }, [sessions]);

  // Persist active session id
  useEffect(() => {
    saveActiveSessionId(activeSessionId);
  }, [activeSessionId]);

  // On mount: ensure at least one session exists, fix activeSessionId
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    setSessions((prev) => {
      if (prev.length === 0) {
        const newSession = createSessionSync();
        setActiveSessionId(newSession.id);
        return [newSession];
      }
      // Fix activeSessionId if it doesn't match any session
      const storedActiveId = loadActiveSessionId();
      if (!storedActiveId || !prev.find((s) => s.id === storedActiveId)) {
        setActiveSessionId(prev[0].id);
      }
      return prev;
    });
  }, []);

  // One-time reconciliation with the durable board list. Sessions that the
  // database has never seen are uploaded (first run after upgrading), and
  // boards created on another device are adopted. Names stay local unless the
  // remote copy is newer, so an offline rename is never lost.
  useEffect(() => {
    if (remoteSyncedRef.current || sessions.length === 0) return;
    remoteSyncedRef.current = true;
    let cancelled = false;

    listBoards()
      .then((remote) => {
        if (cancelled) return;
        const remoteById = new Map(remote.map((board) => [board.id, board]));

        const uploads: Promise<unknown>[] = [];
        for (const session of sessionsRef.current) {
          const boardId = session.canvas_id || session.id;
          if (!remoteById.has(boardId)) {
            uploads.push(saveBoard(boardId, { name: session.name, icon: session.icon }).catch(() => {}));
          }
        }
        // Uploads run in parallel: a first run with ten old canvases should not
        // pay ten round trips one after another.
        void Promise.allSettled(uploads);

        setSessions((prev) => {
          let changed = false;
          const next = prev.map((session) => {
            const board = remoteById.get(session.canvas_id || session.id);
            if (!board) return session;
            if ((Date.parse(board.updated_at) || 0) <= (Date.parse(session.updated_at) || 0)) {
              return session;
            }
            changed = true;
            return { ...session, name: board.name, icon: board.icon, updated_at: board.updated_at };
          });
          for (const board of remote) {
            if (next.some((session) => session.canvas_id === board.id)) continue;
            next.push({
              id: board.id,
              name: board.name,
              icon: board.icon,
              canvas_id: board.id,
              created_at: board.created_at,
              updated_at: board.updated_at,
            });
            changed = true;
          }
          return changed ? next : prev;
        });
      })
      .catch(() => {
        // Backend offline: localStorage keeps the app fully usable.
      });

    return () => { cancelled = true; };
  }, [sessions]);

  const createSession = useCallback(async (): Promise<ChatSession | null> => {
    const now = Date.now();
    if (now - lastCreatedRef.current < 2000) {
      toast.info("Please wait before creating another canvas");
      return null;
    }
    lastCreatedRef.current = now;

    const newSession = createSessionSync();
    setSessions((prev) => {
      // Guard against duplicate
      if (prev.some((s) => s.id === newSession.id)) return prev;
      return [newSession, ...prev];
    });
    setActiveSessionId(newSession.id);
    // Create the durable board immediately so the canvas has somewhere to sync.
    saveBoard(newSession.canvas_id || newSession.id, {
      name: newSession.name,
      icon: newSession.icon,
    }).catch(() => {});
    return newSession;
  }, []);

  const updateSessionName = useCallback(async (sessionId: string, name: string, icon?: string) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId
          ? { ...s, name, ...(icon ? { icon } : {}), updated_at: new Date().toISOString() }
          : s
      )
    );
    const session = sessionsRef.current.find((s) => s.id === sessionId);
    if (session) {
      saveBoard(session.canvas_id || session.id, { name, ...(icon ? { icon } : {}) }).catch(() => {});
    }
  }, []);

  const updateSessionIcon = useCallback(async (sessionId: string, icon: string) => {
    setSessions((prev) =>
      prev.map((s) => s.id === sessionId ? { ...s, icon, updated_at: new Date().toISOString() } : s)
    );
    const session = sessionsRef.current.find((s) => s.id === sessionId);
    if (session) saveBoard(session.canvas_id || session.id, { icon }).catch(() => {});
  }, []);

  const deleteSession = useCallback(async (sessionId: string) => {
    // Clean up canvas data using ref for fresh read
    const session = sessionsRef.current.find((s) => s.id === sessionId);
    if (session?.canvas_id) {
      localStorage.removeItem(storageKey(`canvas-nodes-${session.canvas_id}`));
      localStorage.removeItem(storageKey(`canvas-edges-${session.canvas_id}`));
      localStorage.removeItem(storageKey(`canvas-saved-${session.canvas_id}`));
      deleteBoard(session.canvas_id).catch(() => {});
    }

    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== sessionId);
      if (remaining.length === 0) {
        const fresh = createSessionSync();
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      return remaining;
    });

    // Fix active session if we just deleted it
    setActiveSessionId((prevActiveId) => {
      if (prevActiveId !== sessionId) return prevActiveId;
      const remaining = sessionsRef.current.filter((s) => s.id !== sessionId);
      if (remaining.length > 0) return remaining[0].id;
      // Will be handled by setSessions creating a fresh one
      return prevActiveId;
    });
  }, []);

  const selectSession = useCallback((sessionId: string) => {
    // Only select if session exists
    if (sessionsRef.current.some((s) => s.id === sessionId)) {
      setActiveSessionId(sessionId);
    }
  }, []);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || null;

  return {
    sessions,
    activeSession,
    activeSessionId,
    isLoading,
    createSession,
    selectSession,
    updateSessionName,
    updateSessionIcon,
    deleteSession,
    setActiveSessionId,
  };
}
