/** Synchronous preferences keep the original desktop keys. Large datasets use MarketRepository. */
export type Preferences = Pick<Storage,'getItem'|'setItem'|'removeItem'>;

let active: Preferences | undefined;

export function usePreferences(storage: Preferences | undefined) {
  active = storage;
}

// Resolve lazily: importing calculation modules in a worker must not open browser storage.
export const preferences: Preferences = {
  getItem: key => (active ?? globalThis.localStorage).getItem(key),
  setItem: (key,value) => (active ?? globalThis.localStorage).setItem(key,value),
  removeItem: key => (active ?? globalThis.localStorage).removeItem(key)
};
