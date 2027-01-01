import { create } from 'zustand';
import { reorderByIds } from './logic.js';

// حالة التطبيق عبر Zustand. الحفظ في Dexie يتم بالاشتراك في App.jsx.
export const useStore = create((set) => ({
  loaded: false,
  tab: 'dashboard',
  pbc: [], workpapers: [], samples: [], findings: [],
  setTab: (tab) => set({ tab }),
  setAll: (data) => set({
    pbc: data.pbc || [], workpapers: data.workpapers || [],
    samples: data.samples || [], findings: data.findings || [], loaded: true,
  }),
  upsert: (kind, item) => set((s) => {
    const list = s[kind];
    const exists = list.some((x) => x.id === item.id);
    return { [kind]: exists ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item] };
  }),
  remove: (kind, id) => set((s) => ({ [kind]: s[kind].filter((x) => x.id !== id) })),
  reorderPbc: (activeId, overId) => set((s) => ({ pbc: reorderByIds(s.pbc, activeId, overId) })),
  clearAll: () => set({ pbc: [], workpapers: [], samples: [], findings: [] }),
}));
