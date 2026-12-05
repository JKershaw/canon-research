module.exports = function clamp(x, lo, hi) {
  if (![x, lo, hi].every(Number.isFinite) || lo > hi) throw new RangeError('invalid bounds or value');
  if (x < lo) return lo;
  if (x > hi) return hi;
  return x;
};
