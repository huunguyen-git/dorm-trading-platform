import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { RestrictedAccountError } from '../api/client';
import { useSession } from '../auth/session';
import type { ConversationLoadOptions } from './types';

const POLL_INTERVAL_MS = 5000;

type FocusRefresh = {
  controller: AbortController;
  inFlight: boolean;
  stopped: boolean;
};

export function useConversationRefresh(
  load: (options: ConversationLoadOptions) => Promise<unknown>,
  clearError: () => void,
) {
  const canRead = useSession((state) =>
    Boolean(state.token && state.user?.roles.includes('MEMBER')),
  );
  const userId = useSession((state) => state.user?.id);
  const focusRef = useRef<FocusRefresh | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const run = useCallback(async (focus: FocusRefresh, silent: boolean) => {
    const { signal } = focus.controller;
    if (signal.aborted || focus.inFlight || focus.stopped) return;

    focus.inFlight = true;
    if (!silent) {
      clearError();
      setRefreshing(true);
    }
    try {
      await load({ silent: true, signal });
    } catch (error) {
      if (signal.aborted) return;
      const { status, code } = (error ?? {}) as { status?: number; code?: string };
      focus.stopped =
        (typeof RestrictedAccountError === 'function' && error instanceof RestrictedAccountError) ||
        status === 401 ||
        status === 403 ||
        status === 404 ||
        code === 'ACCOUNT_RESTRICTED' ||
        code === 'ACCOUNT_NOT_ACTIVE' ||
        code === 'CONVERSATION_NOT_FOUND';
    } finally {
      focus.inFlight = false;
      if (!silent && !signal.aborted) setRefreshing(false);
    }
  }, [clearError, load]);

  useFocusEffect(
    useCallback(() => {
      setRefreshing(false);
      if (!canRead) return;

      const focus = { controller: new AbortController(), inFlight: false, stopped: false };
      focusRef.current = focus;
      void run(focus, false);

      let isAppActive = AppState.currentState === 'active';
      const intervalId = setInterval(() => {
        if (isAppActive) void run(focus, true);
      }, POLL_INTERVAL_MS);
      const subscription = AppState.addEventListener('change', (nextState) => {
        const wasActive = isAppActive;
        isAppActive = nextState === 'active';
        if (!wasActive && isAppActive) void run(focus, true);
      });

      return () => {
        focusRef.current = null;
        focus.controller.abort();
        clearInterval(intervalId);
        subscription?.remove();
      };
    }, [canRead, userId, run]),
  );

  const refresh = useCallback(() => {
    const focus = focusRef.current;
    if (focus) {
      focus.stopped = false;
      void run(focus, false);
    }
  }, [run]);

  return { refreshing, refresh };
}
