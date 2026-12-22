import { openDB, type DBSchema } from 'idb'
import { exportHistory } from './index'

export const backupChannel = 'afterglance-history-backup'
type Access = FileSystemFileHandle & {
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
}
export type Destination = {
  handle: Access
  savedAt: number
  modified: number
  bytes: number
  failed: boolean
}
interface Files extends DBSchema {
  files: { key: 'current'; value: Destination }
}
function database() {
  return openDB<Files>(backupChannel, 1, {
    upgrade(db) {
      db.createObjectStore('files')
    },
  })
}
export async function destination() {
  const db = await database()
  try {
    return await db.get('files', 'current')
  } finally {
    db.close()
  }
}
async function store(value?: Destination) {
  const db = await database()
  try {
    if (value) await db.put('files', value, 'current')
    else await db.delete('files', 'current')
    const channel = new BroadcastChannel(backupChannel)
    channel.postMessage('changed')
    channel.close()
  } finally {
    db.close()
  }
}

export function disconnect() {
  return navigator.locks.request(backupChannel, () => store())
}

// The picker runs in Library. A structured clone of its single file handle
// lets the service worker update it after Library closes, while access lasts.
export async function connect() {
  const picker = (
    window as Window & {
      showSaveFilePicker?: (options: object) => Promise<Access>
    }
  ).showSaveFilePicker
  if (!picker) throw Error('File picker unavailable')
  const handle = await picker.call(window, {
    suggestedName: 'afterglance-history-' + Date.now() + '.json',
    types: [
      {
        description: 'Afterglance history',
        accept: { 'application/json': ['.json'] },
      },
    ],
  })
  await syncFile(handle)
}

export async function syncFile(newFile?: Access, retry = false) {
  // Cover the snapshot as well as the write, so an old snapshot cannot win
  // over a more recent removal, another window or a disconnect.
  return navigator.locks.request(backupChannel, async () => {
    const previous = newFile ? undefined : await destination()
    const handle = newFile ?? previous?.handle
    if (!handle || (previous?.failed && !retry)) return
    try {
      const current = await handle.getFile()
      if (
        !current.name.toLowerCase().endsWith('.json') ||
        (previous
          ? current.size !== previous.bytes ||
            current.lastModified !== previous.modified
          : current.size !== 0)
      )
        throw Error('Choose a new JSON file')
      const data = await exportHistory()
      const out = await handle.createWritable()
      try {
        await out.write(JSON.stringify(data))
        await out.close()
      } catch (error) {
        await out.abort().catch(() => {})
        throw error
      }
      const saved = await handle.getFile()
      await store({
        handle,
        savedAt: data.savedAt,
        modified: saved.lastModified,
        bytes: saved.size,
        failed: false,
      })
    } catch (error) {
      if (previous) await store({ ...previous, failed: true })
      throw error
    }
  })
}
