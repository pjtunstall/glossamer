/** Fields we keep after trimming a Wiktapi word response. */

export type FormOfRef = {
  word: string;
};

export type TrimmedExample = {
  text?: string;
  translation?: string;
  english?: string;
  ref?: string;
  type?: string;
};

export type TrimmedSense = {
  glosses?: string[];
  tags?: string[];
  form_of?: FormOfRef[];
  alt_of?: FormOfRef[];
  links?: [string, string][];
  examples?: TrimmedExample[];
};

export type TrimmedSound = {
  ipa?: string;
  rhymes?: string;
};

export type TrimmedForm = {
  form: string;
  tags?: string[];
  source?: string;
};

export type TrimmedEntry = {
  pos?: string;
  lang?: string;
  lang_code?: string;
  senses: TrimmedSense[];
  sounds: TrimmedSound[];
  forms: TrimmedForm[];
};

export type TrimmedWordResponse = {
  word: string;
  edition: string;
  entries: TrimmedEntry[];
};
