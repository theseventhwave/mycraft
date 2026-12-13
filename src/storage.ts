import { chunk, key, type Changes, type Edit } from './world.ts'
import type { Water, Cell } from './water.ts'
import type { Save } from './save.ts'

type Header = Omit<Save, 'edits' | 'water' | 'channels'>
type Stored = Header & { revision: number }
export class Conflict extends Error {}
export class UpgradeBlocked extends Error {}

function partition<T extends Edit | Cell>(edits: T[]) {
  const chunks = new Map<string, T[]>()
  for (const edit of edits) {
    const k = key(chunk(edit[0]), chunk(edit[2]))
    let entries = chunks.get(k)
    if (!entries) chunks.set(k, (entries = []))
    entries.push(edit)
  }
  return chunks
}

function writeChunks(
  tx: IDBTransaction,
  storeName: 'chunks' | 'water' | 'channels',
  id: string,
  chunks: Map<string, Edit[]> | Map<string, Cell[]>,
) {
  const store = tx.objectStore(storeName)
  for (const [k, values] of chunks) {
    if (values.length) store.put(values, [id, k])
    else store.delete([id, k])
  }
}

let connection: Promise<IDBDatabase> | undefined
function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('mycraft-v1', 4)
    req.onupgradeneeded = ({ oldVersion }) => {
      const db = req.result
      if (oldVersion < 2) db.createObjectStore('chunks')
      db.createObjectStore('channels')
      if (oldVersion >= 3) return
      db.createObjectStore('water')
      if (!oldVersion) {
        db.createObjectStore('worlds', { keyPath: 'id' })
        return
      }
      // v1 held the edits in the header. v2 had chunked edits and could
      // contain pending water from the preview. Preserve existing revisions.
      const tx = req.transaction!
      const cursor = tx.objectStore('worlds').openCursor()
      cursor.onsuccess = () => {
        const row = cursor.result
        if (!row) return
        const { edits, water, revision = 1, ...header } = row.value as Save & { revision?: number }
        if (oldVersion === 1) writeChunks(tx, 'chunks', header.id, partition(edits))
        if (water) writeChunks(tx, 'water', header.id, partition(water))
        if (oldVersion === 1 || water) row.update({ ...header, revision })
        row.continue()
      }
    }
    let blocked = false
    req.onblocked = () => {
      blocked = true
      reject(new UpgradeBlocked('Close older MyCraft tabs, then retry to upgrade saves.'))
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      if (blocked) {
        db.close()
        connection = undefined
        return
      }
      db.onversionchange = () => {
        db.close()
        connection = undefined
      }
      resolve(db)
    }
  }))
}

function complete(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? Error('Save aborted'))
  })
}
export async function list(): Promise<Stored[]> {
  const tx = (await database()).transaction('worlds')
  const result = tx.objectStore('worlds').getAll()
  await complete(tx)
  return result.result
}

export async function load(id: string) {
  const tx = (await database()).transaction(['worlds', 'chunks', 'water', 'channels'])
  const header = tx.objectStore('worlds').get(id)
  const range = IDBKeyRange.bound([id], [id, []])
  const chunks = tx.objectStore('chunks').getAll(range)
  const water = tx.objectStore('water').getAll(range)
  const channels = tx.objectStore('channels').getAll(range)
  await complete(tx)
  const { revision, ...info } = header.result as Stored
  const world: Save = {
    ...info,
    edits: chunks.result.flat(),
    water: water.result.flat(),
    channels: channels.result.flat(),
  }
  return { world, revision }
}

export async function insert(world: Save) {
  const { edits, water, channels, ...header } = world
  const tx = (await database()).transaction(['worlds', 'chunks', 'water', 'channels'], 'readwrite')
  tx.objectStore('worlds').add({ ...header, revision: 1 })
  writeChunks(tx, 'chunks', world.id, partition(edits))
  if (water) writeChunks(tx, 'water', world.id, partition(water))
  if (channels) writeChunks(tx, 'channels', world.id, partition(channels))
  await complete(tx)
}

// Each open world has its own queue. Serialize this tab's requests, but
// compare against other tabs inside the same transaction as both writes.
export class Writer {
  private tail = Promise.resolve()
  private revision: number
  constructor(revision: number) {
    this.revision = revision
  }

  save(world: Save, changes: Changes, water: Water) {
    const operation = this.tail.then(() => this.commit(world, changes, water))
    this.tail = operation.catch(() => {})
    return operation
  }
  private async commit(world: Save, changes: Changes, water: Water) {
    const db = await database()
    // The revision read can wait behind another tab. Freeze the mutable
    // header fields in the same turn as the chunk snapshot.
    const { edits: _, water: _water, channels: _channels, player, bar, ...info } = world
    const flow = water.pending()
    const header: Header = {
      ...info,
      version: 2,
      operations: flow.operations,
      player: { ...player },
      bar: [...bar],
      updated: Date.now(),
    }
    const pending = changes.pending()
    const tx = db.transaction(['worlds', 'chunks', 'water', 'channels'], 'readwrite')
    const store = tx.objectStore('worlds')
    const previous = store.get(header.id)
    let stale = false
    previous.onsuccess = () => {
      if ((previous.result?.revision ?? 0) !== this.revision) {
        stale = true
        return
      }
      store.put({ ...header, revision: this.revision + 1 })
      writeChunks(tx, 'chunks', header.id, pending.chunks)
      writeChunks(tx, 'water', header.id, flow.chunks)
      writeChunks(tx, 'channels', header.id, flow.channels)
    }
    await complete(tx)
    if (stale) throw new Conflict()
    this.revision++
    pending.committed()
    flow.committed()
    world.updated = header.updated
  }
}
