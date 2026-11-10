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

// ---------- files kept with the project (read-text-file, read-spectrum-file, load-sound-file) ----------

export interface ProjectFileData { name: string; encoding: 'text' | 'base64'; data: string }

/** Ask for a file and read it for the project: text as text, anything else as base64. */
export async function pickProjectFile(accept: string, keepName?: string): Promise<ProjectFileData | undefined> {
  const textual = /text|\.txt|\.csv/.test(accept);
  const f = await openBinaryFile(accept);
  if (!f) return undefined;
  const name = keepName ?? f.name;
  if (textual && !/\.(wav|aif|aiff|mid|midi|het)$/i.test(f.name)) return { name, encoding: 'text', data: new TextDecoder().decode(f.bytes) };
  let bin = '';
  for (let i = 0; i < f.bytes.length; i += 0x8000) bin += String.fromCharCode(...f.bytes.subarray(i, i + 0x8000));
  return { name, encoding: 'base64', data: btoa(bin) };
}

/**
 * Put the chosen file's name into the expression, so it is read again without asking:
 * (read-text-file) -> (read-text-file "name"); (read-spectrum-file ...) -> (read-spectrum-file :file "name" ...).
 * A call that already names a file is left alone (the missing file is then added under that name).
 */
export function withFileName(text: string, fn: string, name: string): string {
  const esc = fn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\(\\s*${esc}(?=[\\s)])`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const after = text.slice(m.index + m[0].length);
    const named = fn === 'read-text-file' ? /^\s*"/.test(after) : /^[^()]*:file\s/.test(after.split(')')[0] + ')');
    if (named) continue;
    const ins = fn === 'read-text-file' ? ` ${JSON.stringify(name)}` : ` :file ${JSON.stringify(name)}`;
    return text.slice(0, m.index + m[0].length) + ins + after;
  }
  return text;
}
