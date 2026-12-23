// Kept in memory, so every preview starts as a fresh install.
const items = new Map();

module.exports = {
  getItem: (key) => items.get(key) ?? null,
  setItem: (key, value) => void items.set(key, value),
  getItemAsync: async (key) => items.get(key) ?? null,
  setItemAsync: async (key, value) => void items.set(key, value),
  deleteItemAsync: async (key) => void items.delete(key),
};
