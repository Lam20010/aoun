// The phone's location picks the person's neighbourhood once per launch. Only the nearest covered
// district is kept on the server; the coordinates are never stored.
import * as Location from 'expo-location';
import { api, refresh } from './api';

let pending: Promise<string | null> | null = null;

export function syncNeighbourhood(): Promise<string | null> {
  pending ??= (async () => {
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) return null;
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const r = await api.here(pos.coords.latitude, pos.coords.longitude);
      refresh().catch(() => {});
      return r.district;
    } catch {
      pending = null;  // try again next time (permission sheet dismissed, no signal, server waking)
      return null;
    }
  })();
  return pending;
}

/** Wait for the neighbourhood, but never hold a call up for long. */
export function neighbourhoodWithin(ms: number): Promise<string | null> {
  return Promise.race([syncNeighbourhood(), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}
