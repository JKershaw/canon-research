// How an amount is divided among pieces of work, so that as many as possible of them are done.
// A piece is { kind, limit, weight, before }: `weight` is the number of its lines, and `before` what the same work cost last time, or null.

/** What a line needs at the least, in dollars. Of the light, `weight` counts pages. */
const LEAST = { build: 0.10, check: 0.05, light: 0.15 }
/** What changing something may cost, if nobody has done it here yet: a third of making it, going by what it has cost so far. */
export const changeCosts = made => made == null ? null : made / 3
const sum = list => list.reduce((all, one) => all + one, 0)
const down = dollars => Math.floor(dollars * 100 + 1e-6) / 100

/** What it cost last time and a quarter more. Going through the answers, if nobody ever has, is given a small part of the whole. */
function wish(piece, most) {
  if (piece.before != null) return Math.min(piece.limit, Math.max(0.01, piece.before * 1.25))
  return piece.kind === 'sort' ? Math.min(piece.limit / 3, Math.max(0.05, most * 0.15)) : null
}
/** With less than this, a piece isn't begun. */
export function lowest(piece) {
  const low = piece.kind === 'sort' ? 0.05 : LEAST[piece.kind] ? LEAST[piece.kind] * Math.max(1, piece.weight) : piece.limit / 3
  return Math.min(piece.limit, low, piece.before != null ? wish(piece) : Infinity)
}
/** With this much, none of them is left out. */
export const enough = pieces => Math.ceil(sum(pieces.map(lowest)) * 100 - 1e-6) / 100

/** The largest number up to `top` for which something still holds. */
function largest(holds, top) {
  if (holds(top)) return top
  let low = 0, high = top
  for (let n = 0; n < 60; n++) { const middle = (low + high) / 2; if (holds(middle)) low = middle; else high = middle }
  return low
}

/** Gives each piece its amount, or null if it is left out. */
export function divide(pieces, most) {
  if (sum(pieces.map(one => one.limit)) <= most + 1e-9) return pieces.map(one => one.limit)
  const taken = [...pieces]
  while (taken.length && sum(taken.map(lowest)) > most + 1e-6) {
    // Whatever needs the most goes first, because then the most others stay.
    const others = taken.filter(one => one.kind !== 'sort'), from = others.length ? others : taken
    const need = Math.max(...from.map(lowest))
    taken.splice(taken.indexOf(from.findLast(one => lowest(one) === need)), 1)
  }
  const got = new Map()
  const known = taken.filter(one => wish(one, most) != null), fresh = taken.filter(one => !known.includes(one))
  const over = sum(known.map(one => wish(one, most) - lowest(one))), room = most - sum(taken.map(lowest))
  const part = over > 0 ? Math.min(1, Math.max(0, room) / over) : 1
  for (const one of known) got.set(one, lowest(one) + Math.max(0, wish(one, most) - lowest(one)) * part)
  // The others get a share by the number of their lines, as far as it is there, and none gets more than its limit.
  const rest = most - sum([...got.values()]), lines = sum(taken.filter(one => one.kind !== 'sort').map(one => Math.max(1, one.weight))), at = perLine => fresh.map(one => Math.min(one.limit, Math.max(lowest(one), perLine * Math.max(1, one.weight))))
  const low = largest(perLine => sum(at(perLine)) <= rest + 1e-9, most / Math.max(1, lines))
  at(low).forEach((dollars, i) => got.set(fresh[i], dollars))
  // If there is more, all of them get more in the same measure, up to their limits.
  const larger = by => taken.map(one => Math.min(one.limit, got.get(one) * by)), by = largest(by => sum(larger(by)) <= most + 1e-9, 1e4)
  larger(Math.max(1, by)).forEach((dollars, i) => got.set(taken[i], dollars))
  return pieces.map(one => got.has(one) ? Math.max(0.01, down(got.get(one))) : null)
}

/** Pieces that share an amount: what one doesn't use goes to those that come after it. */
export function together(pieces) {
  const group = { pot: 0, waiting: new Set(pieces) }
  for (const piece of pieces) piece.group = group
}
/** Has a piece begin, with its share of what is left over from those before it. Gives how much more that is. */
export function spare(piece) {
  const { group } = piece
  if (!group?.waiting.delete(piece)) return 0
  const lines = piece.weight + sum([...group.waiting].map(one => one.weight))
  const more = Math.max(0, down(Math.min(piece.limit - piece.dollars, lines ? group.pot * piece.weight / lines : group.pot)))
  group.pot -= more
  piece.dollars = Math.round((piece.dollars + more) * 100) / 100
  return more
}
