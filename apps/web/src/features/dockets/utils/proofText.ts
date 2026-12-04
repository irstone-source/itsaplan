const HOURS_LINE = /^Time spent: .* hours\n\n?/m;

// The proof email text with the "Time spent" line added before the proof reference, or
// taken out. The rest of the text stays as the approver edited it.
export function withHoursLine(text: string, hours: number, include: boolean): string {
  const without = text.replace(HOURS_LINE, '');
  if (!include) return without;
  const line = `Time spent: ${hours.toFixed(1)} hours\n\n`;
  const at = without.indexOf('Proof reference:');
  return at === -1
    ? `${without.trimEnd()}\n\n${line.trimEnd()}`
    : without.slice(0, at) + line + without.slice(at);
}
