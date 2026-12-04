const ukDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

// "4 December 2026", in the UK whatever the viewer's zone.
export const formatUkDate = (iso: string) => ukDate.format(new Date(iso));

// Integer pence in the order's currency, e.g. 15000 gbp -> "£150.00".
export function formatAmount(pence: number, currency: string): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(pence / 100);
}
