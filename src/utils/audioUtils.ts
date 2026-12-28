export function createReverbNodes(ctx: AudioContext, amount: number) {
  const duration = 1 + (amount / 100) * 2;
  const rate = ctx.sampleRate;
  const length = rate * duration;
  const impulse = ctx.createBuffer(2, length, rate);
  const decay = 2 + (100 - amount) / 10;
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  const convolver = ctx.createConvolver();
  convolver.buffer = impulse;
  const dryNode = ctx.createGain();
  const wetNode = ctx.createGain();
  const wetMix = amount / 100;
  dryNode.gain.value = 1 - wetMix;
  wetNode.gain.value = wetMix;
  return { convolver, dryNode, wetNode };
}
