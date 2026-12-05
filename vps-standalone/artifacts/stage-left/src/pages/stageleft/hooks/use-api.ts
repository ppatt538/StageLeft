/**
 * React Query wrappers for the Stage Left API, backed by the generated client
 * in @workspace/api-client-react. Query keys are kept identical to the original
 * inline hooks (['stageleft-objects', params]) so cache behaviour is unchanged.
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  listDeskObjects,
  updateDeskObject,
  reorderDeskObjects,
  sendDeskChat,
  getLinkPreview,
  type DeskObjectUpdate,
  type ListDeskObjectsParams,
} from '@workspace/api-client-react';
import type { DaydeskObject } from '../types';

export {
  createDeskObject,
  getLinkPreview,
  deleteDeskObject,
  undoDeskChat,
  uploadDeskImage,
  listDeskMessages,
  listDeskTokens,
  createDeskToken,
  revokeDeskToken,
  loginStageleft,
  setupStageleft,
  generateStageleftAccess,
  logoutStageleft,
  useGetStageleftSession,
  getGetStageleftSessionQueryKey,
} from '@workspace/api-client-react';

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Prefix an API path with the app base (import.meta.env.BASE_URL). */
export function apiUrl(path: string, absolute = false): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  const rel = `${base}${path}`;
  return absolute ? `${window.location.origin}${rel}` : rel;
}

export function errorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === 'object') {
      const m = (data as { error?: unknown; message?: unknown }).error ?? (data as { message?: unknown }).message;
      if (typeof m === 'string' && m) return m;
    }
    const status = (err as { status?: number }).status;
    if (status === 401) return 'Your session has ended. Sign in again.';
  }
  return fallback;
}

// ─── Query key helpers ───────────────────────────────────────────────────────

export function getListObjectsQueryKey(params: { bucket?: string; q?: string }) {
  return ['stageleft-objects', params] as const;
}

// ─── List objects ────────────────────────────────────────────────────────────

export function useListObjects(
  params: { bucket?: string; q?: string },
  opts?: { query?: { queryKey?: unknown[] } },
) {
  const key = opts?.query?.queryKey ?? getListObjectsQueryKey(params);
  return useQuery({
    queryKey: key as unknown[],
    queryFn: async ({ signal }) => {
      const p: ListDeskObjectsParams = {};
      if (params.bucket && params.bucket !== 'all') p.bucket = params.bucket as ListDeskObjectsParams['bucket'];
      if (params.q) p.q = params.q;
      return (await listDeskObjects(p, { signal })) as unknown as DaydeskObject[];
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useLinkPreview(url?: string) {
  return useQuery({
    queryKey: ['stageleft-link-preview', url],
    queryFn: async () => getLinkPreview({ url: url! }),
    enabled: Boolean(url),
    staleTime: 24 * 60 * 60 * 1000,
    retry: false,
  });
}

// ─── Update object ───────────────────────────────────────────────────────────

export function useUpdateObject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      updateDeskObject(id, data as DeskObjectUpdate),
    onSuccess: (updated) => {
      // Reflect acknowledged fields immediately, before refetch. In particular,
      // an Agent Task editor can now clear its saved Request draft without
      // falling back briefly to stale text or an older external-agent Response.
      queryClient.setQueriesData<DaydeskObject[]>({ queryKey: ['stageleft-objects'] }, (cards) =>
        cards?.map((card) => card.id === updated.id ? updated as unknown as DaydeskObject : card));
      queryClient.invalidateQueries({ queryKey: ['stageleft-objects'] });
    },
  });
}

export function useReorderTodayObjects() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => reorderDeskObjects({ ids }),
    onSuccess: (cards) => {
      queryClient.setQueryData(getListObjectsQueryKey({ bucket: 'today' }), cards);
      queryClient.invalidateQueries({ queryKey: ['stageleft-objects'] });
    },
  });
}

// ─── Send chat ───────────────────────────────────────────────────────────────

export interface ChatMessageMeta {
  webSearch?: boolean;
  objectIds?: string[];
  undoMessageId?: string;
}

export interface SendChatResponse {
  message: { id: string; role: string; content: string; created_at: string; meta?: ChatMessageMeta };
  objectsChanged: unknown[];
  undoMessageId: string;
}

export function useSendChat() {
  return useMutation<
    SendChatResponse,
    Error,
    { data: { message: string; mediaIds?: string[]; timeZone?: string } }
  >({
    mutationFn: async ({ data }) => (await sendDeskChat(data)) as unknown as SendChatResponse,
  });
}
