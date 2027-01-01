import type { DokodTransport } from "../transport/client.js";

export function createRealtimeClient({ api }: DokodTransport<"realtime">) {
  return {
    endpoint: (signal: AbortSignal) => api.getRealtimeEndpoint<{ url: string; tenantId: string }>(signal),
    demand: (id: string, clientId: string, leaseId: string, signal: AbortSignal) =>
      api.retainLiveDemand<{ expiresAt: string }>(signal, {
        path: { id },
        body: {
          clientId,
          leaseId,
        },
      }),
    releaseDemand: async (id: string, clientId: string, leaseId: string, signal: AbortSignal) => {
      await api.releaseLiveDemand(signal, { path: { id, leaseId }, query: { clientId }, keepalive: true });
    },
  };
}
