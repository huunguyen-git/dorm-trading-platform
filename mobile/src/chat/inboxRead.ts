import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { useSession } from '../auth/session';
import { useChat } from './store';
import type { ConversationSummary } from './types';

type PersistedInboxRead = {
  seenThrough: number;
  byConversation?: Record<string, number>;
};

type InboxReadState = {
  viewerId: string | null;
  hydrated: boolean;
  initialized: boolean;
  seenThrough: number | null;
  seenByConversation: Record<string, number>;
  hydrate: (viewerId: string) => Promise<void>;
  syncBaseline: (viewerId: string, conversations: ConversationSummary[]) => void;
  markSeen: (viewerId: string, sequence: number) => void;
  markConversationSeen: (viewerId: string, conversationId: string, sequence: number) => void;
  reset: () => void;
};

function keyFor(viewerId: string): string {
  const apiScope = (process.env.EXPO_PUBLIC_API_URL ?? '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/[^\w.-]/g, '_');
  return `dorm.inbox.through.${apiScope}.${viewerId}`;
}

function parsePersistedState(raw: string | null | undefined): {
  initialized: boolean;
  seenThrough: number | null;
  seenByConversation: Record<string, number>;
} {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { initialized: false, seenThrough: null, seenByConversation: {} };
  }

  // Legacy numeric format: e.g. "42"
  if (/^\d+$/.test(raw.trim())) {
    const num = Number(raw.trim());
    if (Number.isSafeInteger(num) && num >= 0) {
      return { initialized: true, seenThrough: num, seenByConversation: {} };
    }
  }

  try {
    const parsed = JSON.parse(raw) as Partial<PersistedInboxRead>;
    const seenThrough =
      typeof parsed?.seenThrough === 'number' &&
      Number.isSafeInteger(parsed.seenThrough) &&
      parsed.seenThrough >= 0
        ? parsed.seenThrough
        : null;
    if (seenThrough === null) {
      return { initialized: false, seenThrough: null, seenByConversation: {} };
    }
    const seenByConversation: Record<string, number> = {};
    if (parsed.byConversation && typeof parsed.byConversation === 'object') {
      for (const [convId, seq] of Object.entries(parsed.byConversation)) {
        if (typeof seq === 'number' && Number.isSafeInteger(seq) && seq > seenThrough) {
          seenByConversation[convId] = seq;
        }
      }
    }
    return { initialized: true, seenThrough, seenByConversation };
  } catch {
    return { initialized: false, seenThrough: null, seenByConversation: {} };
  }
}

let pendingWrite = Promise.resolve();
let hydration: { viewerId: string; done: Promise<void> } | null = null;

function persistState(
  viewerId: string,
  seenThrough: number,
  seenByConversation: Record<string, number>,
): void {
  const payload: PersistedInboxRead = {
    seenThrough,
    ...(Object.keys(seenByConversation).length > 0 ? { byConversation: seenByConversation } : {}),
  };
  const storageKey = keyFor(viewerId);
  const serialized = JSON.stringify(payload);
  pendingWrite = pendingWrite
    .then(() => SecureStore.setItemAsync(storageKey, serialized))
    .catch(() => {});
}

function pruneMap(
  byConversation: Record<string, number>,
  baseline: number,
): Record<string, number> {
  const next: Record<string, number> = {};
  for (const [id, seq] of Object.entries(byConversation)) {
    if (seq > baseline) {
      next[id] = seq;
    }
  }
  return next;
}

export const useInboxRead = create<InboxReadState>((set, get) => ({
  viewerId: null,
  hydrated: false,
  initialized: false,
  seenThrough: null,
  seenByConversation: {},

  reset: () => {
    hydration = null;
    set({
      viewerId: null,
      hydrated: false,
      initialized: false,
      seenThrough: null,
      seenByConversation: {},
    });
  },

  hydrate: async (viewerId) => {
    const current = get();
    if (current.viewerId === viewerId && current.hydrated) return;
    if (hydration?.viewerId === viewerId) return hydration.done;
    set({
      viewerId,
      hydrated: false,
      initialized: false,
      seenThrough: null,
      seenByConversation: {},
    });
    const done = (async () => {
      await pendingWrite;
      let raw: string | null = null;
      try {
        raw = await SecureStore.getItemAsync(keyFor(viewerId));
      } catch {
        // Keep the badge usable in memory when device storage is unavailable.
      }
      if (get().viewerId === viewerId) {
        const parsed = parsePersistedState(raw);
        set({
          hydrated: true,
          initialized: parsed.initialized,
          seenThrough: parsed.seenThrough,
          seenByConversation: parsed.seenByConversation,
        });
      }
    })();
    hydration = { viewerId, done };
    await done;
    if (hydration?.done === done) hydration = null;
  },

  syncBaseline: (viewerId, conversations) => {
    const state = get();
    if (state.viewerId !== viewerId || !state.hydrated || state.initialized) return;
    const newest = conversations.reduce(
      (maxSeq, row) => Math.max(maxSeq, row.lastMessage?.sequenceNumber ?? 0),
      0,
    );
    const pruned = pruneMap(state.seenByConversation, newest);
    set({
      initialized: true,
      seenThrough: newest,
      seenByConversation: pruned,
    });
    persistState(viewerId, newest, pruned);
  },

  markSeen: (viewerId, sequence) => {
    const state = get();
    if (state.viewerId !== viewerId || !state.hydrated) return;
    const normalized = Number.isSafeInteger(sequence) && sequence >= 0 ? sequence : 0;
    const prev = state.seenThrough ?? -1;
    if (state.initialized && normalized <= prev && Object.keys(state.seenByConversation).length === 0) {
      return;
    }
    const nextThrough = Math.max(state.seenThrough ?? 0, normalized);
    const pruned = pruneMap(state.seenByConversation, nextThrough);
    set({
      initialized: true,
      seenThrough: nextThrough,
      seenByConversation: pruned,
    });
    persistState(viewerId, nextThrough, pruned);
  },

  markConversationSeen: (viewerId, conversationId, sequence) => {
    const state = get();
    if (state.viewerId !== viewerId || !state.hydrated || !conversationId) return;
    if (!Number.isSafeInteger(sequence) || sequence <= 0) return;
    const effective = Math.max(
      state.seenThrough ?? 0,
      state.seenByConversation[conversationId] ?? 0,
    );
    if (sequence <= effective) return;
    const nextMap = {
      ...state.seenByConversation,
      [conversationId]: sequence,
    };
    set({ seenByConversation: nextMap });
    if (state.initialized && state.seenThrough !== null) {
      persistState(viewerId, state.seenThrough, nextMap);
    }
  },
}));

if (typeof useSession?.subscribe === 'function') {
  useSession.subscribe((state, prev) => {
    if (!state.token || state.user?.id !== prev.user?.id) {
      useInboxRead.getState().reset();
    }
  });
}

export function isConversationUnread(
  conversation: ConversationSummary,
  viewerId: string | null | undefined,
  seenThrough: number | null,
  seenByConversation: Record<string, number>,
): boolean {
  if (!viewerId || seenThrough === null) return false;
  const last = conversation.lastMessage;
  if (!last || last.senderId === viewerId) return false;
  const effectiveSeen = Math.max(seenThrough, seenByConversation[conversation.id] ?? 0);
  return last.sequenceNumber > effectiveSeen;
}

export function useInboxUnreadCount(): number {
  const viewerId = useSession((state) => (state.token ? state.user?.id : null));
  const seenThrough = useInboxRead((state) =>
    state.viewerId === viewerId && state.initialized ? state.seenThrough : null,
  );
  const seenByConversation = useInboxRead((state) =>
    state.viewerId === viewerId ? state.seenByConversation : EMPTY_MAP,
  );
  const conversations = useChat((state) => state.conversations);
  if (!viewerId || seenThrough === null) return 0;
  return conversations.filter((conv) =>
    isConversationUnread(conv, viewerId, seenThrough, seenByConversation),
  ).length;
}

const EMPTY_MAP: Record<string, number> = {};
