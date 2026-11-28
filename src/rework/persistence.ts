import type { ReworkDocument } from './domain';

const DB_NAME = 'rework-workbench';
const DB_VERSION = 1;
const STORE = 'rework';
const ACTIVE_KEY = 'active';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('返工库打开被阻塞，请关闭其它标签页后重试'));
  });
  return dbPromise;
}

function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = run(transaction.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        transaction.onerror = () => reject(transaction.error);
      }),
  );
}

interface StoredDoc {
  key: string;
  doc: ReworkDocument;
  savedAt: number;
}

export async function putReworkDoc(doc: ReworkDocument): Promise<void> {
  const record: StoredDoc = { key: ACTIVE_KEY, doc, savedAt: Date.now() };
  await tx('readwrite', (store) => store.put(record));
}

export async function getReworkDoc(): Promise<ReworkDocument | undefined> {
  const record = await tx<StoredDoc | undefined>('readonly', (store) =>
    store.get(ACTIVE_KEY),
  );
  return record?.doc;
}

export async function resetReworkStore(): Promise<void> {
  const db = await openDb();
  db.close();
  dbPromise = null;
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('删除返工库被阻塞'));
  });
}
