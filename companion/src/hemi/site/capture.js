// Runs on the browser's audio thread. It hands the microphone's sound on in 32 ms pieces,
// the size the speech detector works in. Nothing here keeps or sends sound.
const PIECE = 512;

class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.piece = new Float32Array(PIECE);
    this.filled = 0;
  }

  process(inputs) {
    const sound = inputs[0]?.[0];
    if (!sound) return true;
    let taken = 0;
    while (taken < sound.length) {
      const room = Math.min(PIECE - this.filled, sound.length - taken);
      this.piece.set(sound.subarray(taken, taken + room), this.filled);
      this.filled += room;
      taken += room;
      if (this.filled === PIECE) {
        this.port.postMessage(this.piece.slice());
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor("hemi-capture", Capture);
