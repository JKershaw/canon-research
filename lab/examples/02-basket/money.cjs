function cents(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('invalid cents');
  return n;
}
module.exports = { cents };
