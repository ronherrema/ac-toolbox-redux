export { AcError, Ctx, Environment, makeDataSection, makeObject, type DataSectionInput, type ObjectRecord } from '../src/engine/index.js';
import { defaultPrefs, noteName } from '../src/engine/symbols.js';

export const noteNameOf = (m: number) => noteName(m, defaultPrefs());
