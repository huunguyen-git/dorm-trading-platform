import english from './en.json';
import { currentLanguage, useLanguage } from './state';

type Message = keyof typeof english;

function format(text: string, values: unknown[]) {
  if (!values.length) return text;
  return text.replace(/\{(\d+)\}/g, (_, index) => String(values[index]));
}

function vi(key: Message, ...values: unknown[]) {
  return format(key, values);
}

function en(key: Message, ...values: unknown[]) {
  return format(english[key], values);
}

export function useTranslation() {
  return useLanguage() === 'en' ? en : vi;
}

// Outside React (formatters, validation, alerts), resolve at the time of use.
export function translate(key: Message, ...values: unknown[]) {
  return format(currentLanguage() === 'en' ? english[key] : key, values);
}

// Only for system messages and catalog labels, never member-authored text.
export function systemText(text: string): string;
export function systemText<T extends string | null | undefined>(text: T): string | Exclude<T, string>;
export function systemText(text: string | null | undefined) {
  if (text && currentLanguage() === 'en' && Object.prototype.hasOwnProperty.call(english, text)) {
    return english[text as Message];
  }
  return text;
}

export function locale() {
  return currentLanguage() === 'en' ? 'en-GB' : 'vi-VN';
}

const amounts = {
  vi: new Intl.NumberFormat('vi-VN'),
  en: new Intl.NumberFormat('en-GB'),
};

export function formatVndAmount(value: number) {
  return translate('{0}đ', amounts[currentLanguage()].format(value));
}
