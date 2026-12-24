// IndexedDB structured cloning preserves non-extractable Web Crypto keys across
// browser restarts. Never put raw keys or unencrypted draft data in localStorage.
const database = "voiceup.fc.recovery.v1";
const storeName = "profile";
const lifetime = 12 * 60 * 60 * 1000;

async function transaction<T>(work: (store: IDBObjectStore, result: (value: T) => void) => void): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error("Recovery transaction failed"));
      work(tx.objectStore(storeName), value => { result = value; });
    });
  } finally { db.close(); }
}

export async function profileKey(account: string, workspace: string, create: boolean, legacy?: CryptoKey) {
  const candidate = legacy ?? (create
    ? await crypto.subtle.generateKey({name:"AES-GCM", length:256}, false, ["encrypt","decrypt"])
    : null);
  return transaction<CryptoKey | null>((store, done) => {
    const slot = [account, workspace, "draft-key"];
    const read = store.get(slot);
    read.onsuccess = () => {
      const key = read.result ?? candidate;
      if (!read.result && key) store.put(key, slot);
      done(key);
    };
  });
}

export interface PendingLocation {
  batchKey: string;
  geography: import("./collectionGeography").CollectionGeography;
}
type Envelope = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; cipher: ArrayBuffer; expires: number; batchKey: string };

export async function queueLocation(account: string, scope: string, pending: PendingLocation) {
  const key = await crypto.subtle.generateKey({name:"AES-GCM", length:256}, false, ["encrypt","decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const expires = Date.now() + lifetime;
  const additionalData = new TextEncoder().encode(JSON.stringify([account, scope, expires]));
  const cipher = await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData},key,
    new TextEncoder().encode(JSON.stringify(pending)));
  await transaction<void>(store => {
    store.put({key, iv, cipher, expires, batchKey: pending.batchKey}, [account, scope, pending.batchKey]);
  });
}

export async function pendingLocations(account: string, scope: string): Promise<PendingLocation[]> {
  const rows = await transaction<Envelope[]>((store, done) => {
    const found: Envelope[] = [];
    const read = store.openCursor(IDBKeyRange.bound([account,scope],[account,scope,[]]));
    read.onsuccess = () => {
      const cursor = read.result;
      if (!cursor) return done(found);
      if (cursor.value.expires > Date.now()) found.push(cursor.value);
      else cursor.delete();
      cursor.continue();
    };
  });
  return Promise.all(rows.map(async ({key,iv,cipher,expires,batchKey}) => {
    const additionalData = new TextEncoder().encode(JSON.stringify([account, scope, expires]));
    const bytes = await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData},key,cipher);
    const pending: PendingLocation = JSON.parse(new TextDecoder().decode(bytes));
    if (pending.batchKey !== batchKey) throw new Error("Recovery key mismatch");
    return pending;
  }));
}

export function clearPending(account: string, scope: string, batchKey: string) {
  return transaction<void>(store => { store.delete([account,scope,batchKey]); });
}

export function clearProfile(account?: string) {
  return transaction<void>(store => {
    if (account) store.delete(IDBKeyRange.bound([account],[account,[]]));
    else store.clear();
  });
}

// Wait for the transaction commit. A successful localStorage write alone can
// still be lost if the browser process is terminated before its disk flush.
export function readSnapshot(account: string, key: string) {
  return transaction<string | undefined>((store, done) => {
    const read = store.get([account,"snapshot",key]);
    read.onsuccess = () => done(read.result);
  });
}

export function writeSnapshot(account: string, key: string, value: string | null) {
  return transaction<void>(store => {
    const slot = [account,"snapshot",key];
    if(value===null) store.delete(slot);
    else store.put(value,slot);
  });
}

type Batch = import("../fieldCollectionRecovery").ResumableFieldCollectionBatch;
type Scope = import("../fieldCollectionRecovery").FieldCollectionRecoveryScope;

// A single read/write transaction merges independent tabs. Retain an empty
// manifest after completion so an old localStorage snapshot cannot reappear.
export function batchManifest(scope: Scope, legacy: Batch|null, add?: Batch, completed?: string) {
  const {accountKey,workspaceId,campaignId}=scope;
  return transaction<Batch|null>((store,done)=>{
    const key=[accountKey,"uploads",workspaceId,campaignId];
    const read=store.get(key);
    read.onsuccess=()=>{
      const prior:Batch|null=read.result ?? legacy;
      if(!add && !completed) return done(prior);
      const base=add ?? prior;
      if(!base) return done(null);
      const files=new Map(prior?.files.map(file=>[file.sha256,file]));
      for(const file of add?.files ?? []) files.set(file.sha256,file);
      if(completed) files.delete(completed);
      const next={...base,files:[...files.values()]};
      store.put(next,key);
      done(next);
    };
  });
}
