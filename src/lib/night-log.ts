import { create } from "zustand";
import { entryKey, uniqueEntries, type LogEntry, type JournalChange } from "./journal/types";
type EntryValidator = typeof import("./journal/schema").logEntrySchema;

export const DEVICE_LOG = "after-hours-log";
type DeviceJournal = { entries: LogEntry[]; ready: boolean; unavailable: boolean };
export const useNightLog = create<DeviceJournal>(() => ({
  entries: [],
  ready: false,
  unavailable: false,
}));

// Keep the original v0 localStorage envelope. Do not overwrite unreadable or newer formats.
function readDeviceBox(logEntrySchema: EntryValidator) {
  const raw = localStorage.getItem(DEVICE_LOG);
  if (raw == null) return { entries: [] as LogEntry[], unrecognized: [] as unknown[] };
  const box = JSON.parse(raw);
  if (box?.version !== 0 || !Array.isArray(box?.state?.entries))
    throw new Error("Invalid local journal");
  const unrecognized: unknown[] = [];
  const entries: LogEntry[] = box.state.entries.flatMap((item: unknown) => {
    const parsed = logEntrySchema.safeParse(item);
    if (!parsed.success) {
      unrecognized.push(item);
      return [];
    }
    const revision = (item as LogEntry).revision;
    return [{ ...parsed.data, revision: typeof revision === "string" ? revision : "0" }];
  });
  return { entries: uniqueEntries(entries), unrecognized };
}
export async function syncDevice() {
  try {
    // Most visitors have no local rows. Keep the import validator out of the
    // critical path and re-read storage after it loads, never before saving.
    const entries =
      localStorage.getItem(DEVICE_LOG) == null
        ? []
        : readDeviceBox((await import("./journal/schema")).logEntrySchema).entries;
    useNightLog.setState({ entries, ready: true, unavailable: false });
  } catch {
    useNightLog.setState({ ready: true, unavailable: true });
  }
}

// Fallback for browsers without Web Locks. A read/write transaction on this one
// store serializes the synchronous localStorage read-modify-write across windows.
function withIdbLock<T>(work: () => T) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open("after-hours-local-lock", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("journal");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("journal", "readwrite");
      let value: T;
      tx.objectStore("journal").get("lock").onsuccess = () => {
        try {
          value = work();
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(value);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

export async function updateDevice(change: JournalChange) {
  const { logEntrySchema } = await import("./journal/schema");
  function apply() {
    if (change.action === "interrupt" || (change.action === "take" && change.resumeAt != null))
      return false;
    const box = readDeviceBox(logEntrySchema);
    let entries = box.entries;
    const id = entryKey(change.action === "take" ? change.entry.id : change.id);
    const current = entries.find((e) => entryKey(e.id) === id);
    if (change.action === "take") {
      if (current) {
        syncDevice();
        return true;
      }
      entries = [{ ...change.entry, revision: crypto.randomUUID() }, ...entries];
    } else {
      if (!current || current.revision !== change.expected) {
        syncDevice();
        return false;
      }
      if (change.action === "drop") entries = entries.filter((e) => e !== current);
      else
        entries = entries.map((e) =>
          e === current ? { ...e, status: change.status, revision: crypto.randomUUID() } : e,
        );
    }
    localStorage.setItem(
      DEVICE_LOG,
      JSON.stringify({ state: { entries: [...entries, ...box.unrecognized] }, version: 0 }),
    );
    useNightLog.setState({ entries, ready: true, unavailable: false });
    return true;
  }
  return navigator.locks ? navigator.locks.request(DEVICE_LOG, apply) : withIdbLock(apply);
}
