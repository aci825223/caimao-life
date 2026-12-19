export interface MemoryStorage {
  __store: Map<string, string>;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  multiGet(keys: readonly string[]): Promise<Array<[string, string | null]>>;
  multiRemove(keys: readonly string[]): Promise<void>;
  getAllKeys(): Promise<string[]>;
  clear(): Promise<void>;
}

export function createMemoryStorage(): MemoryStorage {
  const store = new Map<string, string>();
  return {
    __store: store,
    async getItem(key) {
      return store.has(key) ? (store.get(key) as string) : null;
    },
    async setItem(key, value) {
      store.set(key, value);
    },
    async removeItem(key) {
      store.delete(key);
    },
    async multiGet(keys) {
      return keys.map((key) => [key, store.has(key) ? (store.get(key) as string) : null] as [string, string | null]);
    },
    async multiRemove(keys) {
      keys.forEach((key) => store.delete(key));
    },
    async getAllKeys() {
      return [...store.keys()];
    },
    async clear() {
      store.clear();
    },
  };
}
