// What the person says a phrase always means, such as "my usual shake is the bottle, never the
// powder". Usual amounts need nothing saved: agent_known_foods reads them from the diary.
import { MAX_GRAMS } from "./meals.ts";

const MAX_PHRASE = 100;

export class MemoryError extends Error {}

// Only the parts of a diary row that a remembered phrase needs.
export interface RememberedRow {
  id?: string;
  food_id: string | null;
  name: string;
  grams: number;
}

export interface Remembered {
  phrase: string;
  food_id?: string | null;
  entry_id?: string | null;
  default_grams?: number | null;
  note?: string | null;
  forget?: boolean;
}

// `rows` are this submit's foods in order, and `kept` the ones that go into the diary. A food
// outside the food tables is remembered by its diary row, so that row gets its id here.
export function rememberPhrases(value: unknown, rows: RememberedRow[], kept: Set<RememberedRow>, newId: () => string) {
  if (value === undefined || value === null) return { remember: [] as Remembered[], notes: [] as string[] };
  if (!Array.isArray(value)) throw new MemoryError("remember must be a list");

  const remember: Remembered[] = [];
  const notes: string[] = [];
  for (const item of value) {
    const phrase = typeof item?.phrase === "string" ? item.phrase.trim().replace(/\s+/g, " ") : "";
    if (!phrase || phrase.length > MAX_PHRASE) {
      throw new MemoryError(`remember needs a phrase of 1 to ${MAX_PHRASE} characters`);
    }
    if (item.forget === true) {
      remember.push({ phrase, forget: true });
      notes.push(`Forgot what "${phrase}" means.`);
      continue;
    }

    const note = typeof item.note === "string" && item.note.trim() ? item.note.trim() : null;
    const row = item.food === undefined ? null : Number.isInteger(item.food) ? rows[item.food] : undefined;
    if (row === undefined) {
      throw new MemoryError(`remember.food must be an index into foods, counted from 0, and foods has ${rows.length} items`);
    }
    if (!row && !item.food_id && !item.same_as) {
      throw new MemoryError(`${phrase}: remember needs food, food_id or same_as`);
    }
    const grams = item.grams === undefined || item.grams === null ? row?.grams : Number(item.grams);
    if (!(Number(grams) > 0) || Number(grams) > MAX_GRAMS) {
      throw new MemoryError(`${phrase}: grams must be more than 0 and at most ${MAX_GRAMS}`);
    }
    // Said without eating it now: "my shake is always the bottle".
    if (!row) {
      remember.push({
        phrase,
        food_id: item.food_id ?? null,
        entry_id: item.food_id ? null : item.same_as,
        default_grams: grams,
        note,
      });
      notes.push(`Remembered what "${phrase}" means, ${grams} g.`);
      continue;
    }
    if (!row.food_id) {
      if (!kept.has(row)) throw new MemoryError(`${phrase}: ${row.name} has to be logged to be remembered`);
      row.id ??= newId();
    }
    remember.push({
      phrase,
      food_id: row.food_id,
      entry_id: row.food_id ? null : row.id,
      default_grams: grams,
      note,
    });
    notes.push(`Remembered: "${phrase}" means ${row.name}, ${grams} g.`);
  }
  return { remember, notes };
}
