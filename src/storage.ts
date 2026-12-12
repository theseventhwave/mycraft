import { chunk, key, type Changes, type Edit } from './world.ts'
import type { Water } from './water.ts'
import type { Save } from './save.ts'

type Header = Omit<Save, 'edits'>
type Stored = Header & { revision: number }
export class Conflict extends Error {}
export class UpgradeBlocked extends Error {}

function partition(edits: Edit[]) {
  const chunks = new Map<string, Edit[]>()
  for (const edit of edits) {
    const k = key(chunk(edit[0]), chunk(edit[2]))
    let entries = chunks.get(k)
    if (!entries) chunks.set(k, (entries = []))
    entries.push(edit)
  }
  return chunks
}

function writeChunks(tx: IDBTransaction, id: string, chunks: Map<string, Edit[]>) {
  const store = tx.objectStore('chunks')
  for (const [k, edits] of chunks) store.put(edits, [id, k])
}

let connection: Promise<IDBDatabase> | undefined
function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('mycraft-v1', 2)
    req.onupgradeneeded = ({ oldVersion }) => {
      const db = req.result
      db.createObjectStore('chunks')
      if (!oldVersion) {
        db.createObjectStore('worlds', { keyPath: 'id' })
        return
      }
      // Upgrade existing flat saves atomically. Portable files stay at version 1.
      const tx = req.transaction!
      const cursor = tx.objectStore('worlds').openCursor()
      cursor.onsuccess = () => {
        const row = cursor.result
        if (!row) return
        const { edits, ...header } = row.value as Save
        writeChunks(tx, header.id, partition(edits))
        row.update({ ...header, revision: 1 })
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
  const tx = (await database()).transaction(['worlds', 'chunks'])
  const header = tx.objectStore('worlds').get(id)
  const range = IDBKeyRange.bound([id], [id, []])
  const chunks = tx.objectStore('chunks').getAll(range)
  await complete(tx)
  const { revision, ...info } = header.result as Stored
  const world: Save = { ...info, edits: chunks.result.flat() }
  return { world, revision }
}

export async function insert(world: Save) {
  const { edits, ...header } = world
  const tx = (await database()).transaction(['worlds', 'chunks'], 'readwrite')
  tx.objectStore('worlds').add({ ...header, revision: 1 })
  writeChunks(tx, world.id, partition(edits))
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
    const { edits: _, player, bar, ...info } = world
    const header: Header = {
      ...info,
      water: water.snapshot(),
      player: { ...player },
      bar: [...bar],
      updated: Date.now(),
    }
    const pending = changes.pending()
    const tx = db.transaction(['worlds', 'chunks'], 'readwrite')
    const store = tx.objectStore('worlds')
    const previous = store.get(header.id)
    let stale = false
    previous.onsuccess = () => {
      if ((previous.result?.revision ?? 0) !== this.revision) {
        stale = true
        return
      }
      store.put({ ...header, revision: this.revision + 1 })
      writeChunks(tx, header.id, pending.chunks)
    }
    await complete(tx)
    if (stale) throw new Conflict()
    this.revision++
    pending.committed()
    world.updated = header.updated
  }
}
