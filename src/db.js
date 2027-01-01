import Dexie from 'dexie';

// حفظ محلي في متصفح المستخدم فقط عبر Dexie / IndexedDB. لا خادم ولا ارسال خارجي.
export const db = new Dexie('audit-evidence-workpapers');
db.version(1).stores({
  pbc: 'id, code, status, sortOrder',
  workpapers: 'id, code, status',
  samples: 'id, code',
  findings: 'id, code, status',
});

const KINDS = ['pbc', 'workpapers', 'samples', 'findings'];

export async function loadAll() {
  const out = {};
  for (const k of KINDS) out[k] = await db[k].toArray();
  out.pbc.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  return out;
}

export async function saveAll(state) {
  await db.transaction('rw', KINDS.map((k) => db[k]), async () => {
    for (const k of KINDS) {
      await db[k].clear();
      if (state[k]?.length) await db[k].bulkPut(state[k]);
    }
  });
}

export async function wipeAll() {
  await db.transaction('rw', KINDS.map((k) => db[k]), async () => {
    for (const k of KINDS) await db[k].clear();
  });
}
