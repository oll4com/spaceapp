/** A setState updater that keeps the current value when a poll brought the same data, so React skips the re-render (postD 4/12: ~177 ms a Nous poll). */
export const keepSame = <T>(next: T) => (current: T): T => JSON.stringify(current) === JSON.stringify(next) ? current : next;
