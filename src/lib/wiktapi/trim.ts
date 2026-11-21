import type {
  FormOfRef,
  TrimmedEntry,
  TrimmedExample,
  TrimmedForm,
  TrimmedSense,
  TrimmedSound,
  TrimmedWordResponse,
} from "./types";

/** Rows that describe the inflection table, not a word form. */
const FORM_META_TAGS = new Set([
  "table-tags",
  "inflection-template",
  "class",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const strings = value.filter((item): item is string => typeof item === "string");
  return strings.length > 0 ? strings : undefined;
}

function trimFormOf(value: unknown): FormOfRef[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const refs: FormOfRef[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (record && typeof record.word === "string" && record.word.length > 0) {
      refs.push({ word: record.word });
    }
  }
  return refs.length > 0 ? refs : undefined;
}

function trimLinks(value: unknown): [string, string][] | undefined {
  if (!Array.isArray(value)) return undefined;
  const links: [string, string][] = [];
  for (const item of value) {
    if (
      Array.isArray(item) &&
      item.length >= 2 &&
      typeof item[0] === "string" &&
      typeof item[1] === "string"
    ) {
      links.push([item[0], item[1]]);
    }
  }
  return links.length > 0 ? links : undefined;
}

function trimExample(value: unknown): TrimmedExample | null {
  const record = asRecord(value);
  if (!record) return null;

  const example: TrimmedExample = {};
  if (typeof record.text === "string") example.text = record.text;
  if (typeof record.translation === "string") {
    example.translation = record.translation;
  }
  if (typeof record.english === "string") example.english = record.english;
  if (typeof record.ref === "string") example.ref = record.ref;
  if (typeof record.type === "string") example.type = record.type;

  return Object.keys(example).length > 0 ? example : null;
}

function trimSense(value: unknown): TrimmedSense | null {
  const record = asRecord(value);
  if (!record) return null;

  const sense: TrimmedSense = {};
  // Prefer raw_glosses: they keep dialect labels, hapax notes, etc.
  // that the cleaned `glosses` field often strips.
  const glosses =
    asStringArray(record.raw_glosses) ?? asStringArray(record.glosses);
  if (glosses) sense.glosses = glosses;

  const tags = asStringArray(record.tags);
  if (tags) sense.tags = tags;

  const formOf = trimFormOf(record.form_of);
  if (formOf) sense.form_of = formOf;

  const altOf = trimFormOf(record.alt_of);
  if (altOf) sense.alt_of = altOf;

  const links = trimLinks(record.links);
  if (links) sense.links = links;

  if (Array.isArray(record.examples)) {
    const examples = record.examples
      .map(trimExample)
      .filter((example): example is TrimmedExample => example !== null);
    if (examples.length > 0) sense.examples = examples;
  }

  return Object.keys(sense).length > 0 ? sense : null;
}

function trimSound(value: unknown): TrimmedSound | null {
  const record = asRecord(value);
  if (!record) return null;

  const sound: TrimmedSound = {};
  if (typeof record.ipa === "string") sound.ipa = record.ipa;
  if (typeof record.rhymes === "string") sound.rhymes = record.rhymes;
  return Object.keys(sound).length > 0 ? sound : null;
}

function isMetaForm(tags: string[] | undefined): boolean {
  if (!tags || tags.length === 0) return false;
  return tags.some((tag) => FORM_META_TAGS.has(tag));
}

function trimForm(value: unknown): TrimmedForm | null {
  const record = asRecord(value);
  if (!record || typeof record.form !== "string") return null;

  const tags = asStringArray(record.tags);
  if (isMetaForm(tags)) return null;

  const form: TrimmedForm = { form: record.form };
  if (tags) form.tags = tags;
  if (typeof record.source === "string") form.source = record.source;
  return form;
}

function trimEntry(
  value: unknown,
  lang: string | null,
): TrimmedEntry | null {
  const record = asRecord(value);
  if (!record) return null;

  if (
    lang &&
    typeof record.lang_code === "string" &&
    record.lang_code !== lang
  ) {
    return null;
  }

  const senses = Array.isArray(record.senses)
    ? record.senses
        .map(trimSense)
        .filter((sense): sense is TrimmedSense => sense !== null)
    : [];

  const sounds = Array.isArray(record.sounds)
    ? record.sounds
        .map(trimSound)
        .filter((sound): sound is TrimmedSound => sound !== null)
    : [];

  const forms = Array.isArray(record.forms)
    ? record.forms
        .map(trimForm)
        .filter((form): form is TrimmedForm => form !== null)
    : [];

  const entry: TrimmedEntry = { senses, sounds, forms };
  if (typeof record.pos === "string") entry.pos = record.pos;
  if (typeof record.lang === "string") entry.lang = record.lang;
  if (typeof record.lang_code === "string") entry.lang_code = record.lang_code;

  return entry;
}

/**
 * Keep only fields Glossamer uses. Drops categories, translations,
 * and inflection-table metadata rows. Sense gloss text prefers
 * raw_glosses over glosses when both are present.
 * Pass `lang: null` to keep entries for every language.
 */
export function trimWordResponse(
  raw: unknown,
  lang: string | null,
): TrimmedWordResponse | null {
  const record = asRecord(raw);
  if (!record || typeof record.word !== "string") return null;

  const edition =
    typeof record.edition === "string" ? record.edition : undefined;
  if (!edition) return null;

  const entries = Array.isArray(record.entries)
    ? record.entries
        .map((entry) => trimEntry(entry, lang))
        .filter((entry): entry is TrimmedEntry => entry !== null)
    : [];

  return {
    word: record.word,
    edition,
    entries,
  };
}
