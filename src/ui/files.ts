// Saving and opening text files. Uses the File System Access API (Chrome, Edge)
// so you choose where a project goes; other browsers download it instead.

type SaveHandle = { createWritable(): Promise<{ write(d: string): Promise<void>; close(): Promise<void> }>; name: string };
type PickerWindow = Window & {
  showSaveFilePicker?: (o: object) => Promise<SaveHandle>;
};

/** Returns the file name saved to, or undefined if the user cancelled. */
export async function saveTextFile(text: string, suggestedName: string, description: string): Promise<string | undefined> {
  const w = window as PickerWindow;
  if (w.showSaveFilePicker) {
    try {
      const handle = await w.showSaveFilePicker({
        suggestedName,
        types: [{ description, accept: { 'application/json': ['.json'] } }],
      });
      const out = await handle.createWritable();
      await out.write(text);
      await out.close();
      return handle.name;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return undefined;
      // Fall through to a download if the picker is blocked (e.g. inside an iframe).
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: suggestedName });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return suggestedName;
}

/** Ask for a file and read it as text; undefined if cancelled. */
export function openTextFile(accept = '.json,application/json'): Promise<{ name: string; text: string } | undefined> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, text: await f.text() } : undefined);
    });
    input.addEventListener('cancel', () => resolve(undefined));
    input.click();
  });
}

export const safeFileName = (name: string) => (name.trim() || 'untitled').replace(/[\\/:*?"<>|]+/g, '-');

/** Ask for a file and read its bytes; undefined if cancelled. */
export function openBinaryFile(accept: string): Promise<{ name: string; bytes: Uint8Array } | undefined> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : undefined);
    });
    input.addEventListener('cancel', () => resolve(undefined));
    input.click();
  });
}
