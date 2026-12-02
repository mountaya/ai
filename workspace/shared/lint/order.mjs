// The one order names are sorted in: the lint rules' and the JSON check's.
//
// Natural, so `prop9` comes before `prop10`, and blind to case until two names differ in nothing
// else: the capital then comes first, where they differ. `scrollbarSize` is before `scrollbars`.

const DIGITS = /\d/;

/** The run of digits a name holds at a position, or nothing where it holds none. */
const numberAt = (name, at) => /^\d+/.exec(name.slice(at))?.[0];

/** compareNames orders two names: negative where `left` comes first. */
export const compareNames = (left, right) => {
  let a = 0;
  let b = 0;

  while (a < left.length && b < right.length) {
    if (DIGITS.test(left[a]) && DIGITS.test(right[b])) {
      const [one, other] = [numberAt(left, a), numberAt(right, b)];
      const difference = Number(one) - Number(other) || one.length - other.length;
      if (difference !== 0) {
        return difference;
      }
      a += one.length;
      b += other.length;
      continue;
    }

    const [one, other] = [left[a], right[b]];
    if (one !== other) {
      const [lower, lowerOther] = [one.toLowerCase(), other.toLowerCase()];

      return lower === lowerOther ? (one < other ? -1 : 1) : lower < lowerOther ? -1 : 1;
    }
    a += 1;
    b += 1;
  }

  return left.length - a - (right.length - b);
};

/** Whether names are in order, each before or beside the next. */
export const inOrder = (names) =>
  names.every((name, index) => index === 0 || compareNames(names[index - 1], name) <= 0);
