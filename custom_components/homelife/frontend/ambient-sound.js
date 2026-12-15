// A quiet, locally synthesized breeze. No context is created before a user gesture.
export class AmbientSound {
  constructor(createContext = () => new (window.AudioContext || window.webkitAudioContext)()) {
    this.createContext = createContext;
    this.enabled = false;
    this.visible = false;
    this.queue = Promise.resolve();
  }

  async enable(visible) {
    if (!this.context) {
      const context = this.createContext();
      this.context = context;
      try {
        const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.2;
        const source = context.createBufferSource();
        const filter = context.createBiquadFilter();
        const gain = context.createGain();
        source.buffer = buffer; source.loop = true;
        filter.type = "lowpass"; filter.frequency.value = 420;
        gain.gain.value = 0.045;
        source.connect(filter); filter.connect(gain); gain.connect(context.destination);
        source.start();
        this.source = source; this.filter = filter; this.gain = gain;
      } catch (err) {
        await this.dispose().catch(() => {});
        throw err;
      }
    }
    this.enabled = true;
    return this.setVisible(visible);
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    if (this.gain) this.gain.gain.value = this.enabled && this.visible ? 0.045 : 0;
    const context = this.context;
    if (!context) return Promise.resolve();
    // Serialize state transitions so rapid tab switches cannot resume hidden audio.
    this.queue = this.queue.catch(() => {}).then(async () => {
      if (context !== this.context || context.state === "closed") return;
      if (this.enabled && this.visible) await context.resume();
      else await context.suspend();
    });
    return this.queue;
  }

  mute() {
    this.enabled = false;
    return this.setVisible(this.visible);
  }

  async dispose() {
    this.enabled = false; this.visible = false;
    const context = this.context;
    this.context = null;
    if (!context) return;
    try { this.source?.stop(); } catch { /* AudioBufferSourceNode may not have started. */ }
    try { this.source?.disconnect(); } catch { /* Ignore disconnect errors. */ }
    try { this.filter?.disconnect(); } catch { /* Ignore disconnect errors. */ }
    try { this.gain?.disconnect(); } catch { /* Ignore disconnect errors. */ }
    this.source = this.filter = this.gain = null;
    await this.queue.catch(() => {});
    if (context.state !== "closed") await context.close();
  }
}
