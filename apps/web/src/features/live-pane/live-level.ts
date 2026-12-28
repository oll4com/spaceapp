// Audio levels arrive on every animation frame, so they live outside React state:
// only what draws a level listens, and only when its whole percent changes.
export function createLevelStore() {
  let percent = 0;
  const listeners = new Set<() => void>();
  return {
    set(level: number) {
      const next = Math.min(100, Math.round(level * 100));
      if (Object.is(next, percent)) return;
      percent = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => percent
  };
}

export type LevelStore = ReturnType<typeof createLevelStore>;

/** Reports how loud a stream is (0..1) on every frame until the returned stop runs. */
export function meterStream(stream: MediaStream, report: (level: number) => void): () => void {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 256;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  let frame = 0;
  const read = () => {
    analyser.getByteTimeDomainData(samples);
    const rms = Math.sqrt(samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) / samples.length);
    // Speech sits around 0.05-0.3 RMS.
    report(Math.min(1, rms * 4));
    frame = requestAnimationFrame(read);
  };
  read();
  return () => {
    cancelAnimationFrame(frame);
    void context.close().catch(() => undefined);
  };
}
