import { locale, t } from './l10n';

export function ago(time: number, now = Date.now()): string {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return t('now');
  if (minutes < 60) return t('{0} min ago', minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('{0} h ago', hours);
  const days = Math.floor(hours / 24);
  if (days === 1) return t('yesterday');
  if (days < 30) return t('{0} days ago', days);
  return new Date(time).toLocaleDateString(locale());
}
