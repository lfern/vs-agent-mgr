type Arg = string | number;
type Translator = (message: string, ...args: Arg[]) => string;

const fill: Translator = (message, ...args) => message.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)]));

let translate = fill;
let language = 'en';

/** Set once at start-up. Kept here so that logic modules can be translated without VS Code. */
export function useLanguage(locale: string, translator: Translator = fill): void {
  language = locale;
  translate = translator;
}

/**
 * Text for the user, in English. Its translations are in `l10n/`. Call it when the text is shown,
 * not when a module loads: the language is not known yet.
 */
export function t(message: string, ...args: Arg[]): string {
  return translate(message, ...args);
}

/** For dates and times. */
export function locale(): string {
  return language;
}
