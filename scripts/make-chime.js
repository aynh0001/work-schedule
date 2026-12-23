/* 生成提醒铃声 assets/chime.wav（不依赖任何外部库）
   6 秒无缝循环：开头 3 个上行音「叮—咚—叮」，后面留静音，循环播放时约每 6 秒响一次。
   运行：node scripts/make-chime.js */
const fs = require('fs');
const path = require('path');

const SR = 44100;
const DUR = 6.0;
const CHANNELS = 1;
const BITS = 16;
const N = Math.round(SR * DUR);

// G5 → C6 → E6，三连音上行，温和但清晰
const NOTES = [
  { at: 0.00, freq: 783.99, gain: 0.82 },
  { at: 0.18, freq: 1046.50, gain: 0.92 },
  { at: 0.36, freq: 1318.51, gain: 1.00 }
];
const NOTE_LEN = 1.75;
const ATTACK = 0.006;   // 6ms 起音，避免爆音
const DECAY = 0.30;     // 指数衰减

const samples = new Float64Array(N);
for (const n of NOTES) {
  const i0 = Math.round(n.at * SR);
  const len = Math.round(NOTE_LEN * SR);
  for (let i = 0; i < len && i0 + i < N; i++) {
    const t = i / SR;
    const env = (1 - Math.exp(-t / ATTACK)) * Math.exp(-t / DECAY);
    const ph = 2 * Math.PI * n.freq * t;
    // 基频 + 少量二、三次谐波，带一点钟琴/木琴的清脆感
    const wave = Math.sin(ph) + 0.32 * Math.sin(2 * ph) * Math.exp(-t / (DECAY * 0.6)) + 0.10 * Math.sin(3 * ph) * Math.exp(-t / (DECAY * 0.35));
    samples[i0 + i] += n.gain * env * wave;
  }
}

let peak = 0;
for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(samples[i]));
const scale = peak > 0 ? 0.82 / peak : 1;

// 16-bit PCM WAV
const dataBytes = N * CHANNELS * (BITS / 8);
const buf = Buffer.alloc(44 + dataBytes);
buf.write('RIFF', 0, 'ascii');
buf.writeUInt32LE(36 + dataBytes, 4);
buf.write('WAVE', 8, 'ascii');
buf.write('fmt ', 12, 'ascii');
buf.writeUInt32LE(16, 16);              // fmt chunk size
buf.writeUInt16LE(1, 20);               // PCM
buf.writeUInt16LE(CHANNELS, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * CHANNELS * (BITS / 8), 28);
buf.writeUInt16LE(CHANNELS * (BITS / 8), 32);
buf.writeUInt16LE(BITS, 34);
buf.write('data', 36, 'ascii');
buf.writeUInt32LE(dataBytes, 40);

for (let i = 0; i < N; i++) {
  // 末尾 50ms 淡出，保证循环接缝处为 0，不产生“咔哒”声
  const fadeOut = Math.min(1, (N - 1 - i) / (0.05 * SR));
  const v = Math.max(-1, Math.min(1, samples[i] * scale * fadeOut));
  buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
}

const out = path.join(__dirname, '..', 'assets', 'chime.wav');
fs.writeFileSync(out, buf);
console.log(`已生成 ${out}（${DUR}s / ${SR}Hz / ${CHANNELS} 声道 / ${(buf.length / 1024).toFixed(0)} KB）`);
