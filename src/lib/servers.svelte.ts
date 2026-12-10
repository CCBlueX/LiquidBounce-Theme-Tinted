// Shared server list and ping stream across Title and Multiplayer, so opening Multiplayer from Title renders
// immediately with the servers and ping answers Title already collected instead of re-pinging from scratch.

import { request } from "./api/client";
import { on } from "./api/events";
import { servers as serversApi } from "./api/routes";
import type { LanServer, Server, ServerData } from "./api/types";

let saved = $state<Server[]>([]);
let lan = $state<LanServer[]>([]);
let pings = $state.raw<Record<string, ServerData>>({});
let loaded = $state(false);
let failed = $state(false);

let listening = false;
let refreshingSaved = false;
let prefetchedSaved = false;
let savedPromise: Promise<Server[]> | undefined;
let lanPromise: Promise<LanServer[]> | undefined;
const pendingPings = new Map<string, ServerData>();
const bufferedPings = new Map<string, ServerData>();
let frame = 0;

/** @agent gemini-4-neon */
function ensureListener() {
  if (listening) return;
  listening = true;
  on("serverPinged", ({ server }) => {
    if (refreshingSaved) pendingPings.set(server.address, server);
    bufferedPings.set(server.address, server);
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      const next = { ...pings };
      for (const [address, data] of bufferedPings) next[address] = data;
      bufferedPings.clear();
      pings = next;
    });
  });
}

/** @agent gemini-4-neon */
export const serverCache = {
  get saved(): Server[] {
    return saved;
  },
  get lan(): LanServer[] {
    return lan;
  },
  get pings(): Record<string, ServerData> {
    return pings;
  },
  get loaded(): boolean {
    return loaded;
  },
  get failed(): boolean {
    return failed;
  },
  setSaved(next: Server[]) {
    saved = next;
  },
  clearPings() {
    bufferedPings.clear();
    pendingPings.clear();
    pings = {};
  },
  /** Loads saved servers if not already prefetched for the current navigation. */
  ensureSaved(): Promise<Server[]> {
    ensureListener();
    if (prefetchedSaved && !failed) return Promise.resolve(saved);
    return savedPromise ?? this.refreshSaved(false);
  },
  /** Always reloads saved servers from the client, preserving pings that arrive while the request is in flight. */
  refreshSaved(clear = false): Promise<Server[]> {
    ensureListener();
    if (clear) this.clearPings();
    refreshingSaved = true;
    pendingPings.clear();
    const job = serversApi
      .list()
      .then((list) => {
        saved = list;
        if (pendingPings.size) {
          const next = { ...pings };
          for (const [address, data] of pendingPings) next[address] = data;
          pings = next;
          pendingPings.clear();
        }
        failed = false;
        loaded = true;
        prefetchedSaved = true;
        return list;
      })
      .catch((error) => {
        failed = true;
        loaded = true;
        prefetchedSaved = false;
        throw error;
      })
      .finally(() => {
        refreshingSaved = false;
        if (savedPromise === job) savedPromise = undefined;
      });
    savedPromise = job;
    return job;
  },
  /** Prefetches LAN servers once until cleared (used on Title hover/focus of Multiplayer). */
  prefetchLan(): Promise<LanServer[]> {
    ensureListener();
    return lanPromise ?? this.refreshLan();
  },
  /** Polls LAN servers from the client. */
  refreshLan(): Promise<LanServer[]> {
    ensureListener();
    const job = request<LanServer[]>("GET", "/servers/lan")
      .then((list) => {
        lan = list;
        return list;
      })
      .catch(() => {
        lan = [];
        return [];
      });
    lanPromise = job;
    return job;
  },
  /** Marks the Title-to-Multiplayer prefetch as spent so the next direct open reloads fresh. */
  clearPrefetch() {
    prefetchedSaved = false;
    lanPromise = undefined;
  },
};
