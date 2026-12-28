/** The first moment strictly after `after` that is `hour`:00 in `timeZone` (DST and half-hour zones included). */
export function nextScheduledRun(after: Date, hour: number, timeZone: string): Date {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hourCycle: "h23" });
  const quarter = 15 * 60 * 1000;
  const start = Math.floor(after.getTime() / quarter) * quarter;
  for (let index = 1; index <= 4 * 50; index += 1) {
    const candidate = new Date(start + index * quarter);
    const parts = format.formatToParts(candidate);
    const localHour = Number(parts.find((part) => part.type === "hour")?.value);
    const localMinute = Number(parts.find((part) => part.type === "minute")?.value);
    if (localHour === hour && localMinute === 0) return candidate;
  }
  return new Date(start + 24 * 60 * 60 * 1000);
}
