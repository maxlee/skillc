import assert from 'node:assert/strict';

export const DEFAULT_SEED = Number(process.env.SKILLC_SEED) || 0x5111c202;

export function createRng(seed = DEFAULT_SEED) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(min, max) {
      return min + Math.floor(next() * (max - min + 1));
    },
    bool(prob = 0.5) {
      return next() < prob;
    },
    pick(list) {
      return list[Math.floor(next() * list.length)];
    },
  };
}

function arb(gen, shrink = () => []) {
  return { gen, shrink };
}

export function shrinkInt(value, min = 0) {
  const out = [];
  if (value === min) return out;
  out.push(min);
  let delta = value - min;
  while (Math.abs(delta) > 1) {
    delta = delta > 0 ? Math.floor(delta / 2) : Math.ceil(delta / 2);
    const candidate = value - delta;
    if (candidate !== value && candidate !== min) out.push(candidate);
  }
  return out;
}

export const constant = value => arb(() => value, () => []);
export const bool = () => arb(rng => rng.bool(), v => (v ? [false] : []));
export const int = (min, max) => arb(rng => rng.int(min, max), v => shrinkInt(v, min));
export const nat = (max = 50) => int(0, max);

export function oneOf(values) {
  return arb(
    rng => rng.pick(values),
    v => {
      const idx = values.indexOf(v);
      return idx > 0 ? values.slice(0, idx) : [];
    },
  );
}

export function array(itemArb, { min = 0, max = 8 } = {}) {
  return arb(
    rng => {
      const len = rng.int(min, max);
      return Array.from({ length: len }, () => itemArb.gen(rng));
    },
    list => {
      const out = [];
      if (list.length > min) {
        const half = Math.max(min, Math.floor(list.length / 2));
        out.push(list.slice(0, half));
        if (list.length - 1 >= min) {
          for (let i = 0; i < list.length && out.length < 10; i++) {
            out.push([...list.slice(0, i), ...list.slice(i + 1)]);
          }
        }
      }
      for (let i = 0; i < list.length && out.length < 18; i++) {
        for (const s of itemArb.shrink(list[i]).slice(0, 2)) {
          const copy = list.slice();
          copy[i] = s;
          out.push(copy);
        }
      }
      return out;
    },
  );
}

export function record(shape) {
  const keys = Object.keys(shape);
  return arb(
    rng => {
      const obj = {};
      for (const k of keys) obj[k] = shape[k].gen(rng);
      return obj;
    },
    obj => {
      const out = [];
      for (const k of keys) {
        for (const s of shape[k].shrink(obj[k]).slice(0, 3)) {
          out.push({ ...obj, [k]: s });
        }
      }
      return out;
    },
  );
}

export function tuple(...arbs) {
  return arb(
    rng => arbs.map(a => a.gen(rng)),
    vals => {
      const out = [];
      for (let i = 0; i < arbs.length; i++) {
        for (const s of arbs[i].shrink(vals[i]).slice(0, 2)) {
          const copy = vals.slice();
          copy[i] = s;
          out.push(copy);
        }
      }
      return out;
    },
  );
}

export function string(alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789-_', { min = 0, max = 16 } = {}) {
  return arb(
    rng => {
      const len = rng.int(min, max);
      let s = '';
      for (let i = 0; i < len; i++) s += alphabet[rng.int(0, alphabet.length - 1)];
      return s;
    },
    s => {
      const out = [];
      if (s.length > min) {
        out.push(s.slice(0, min));
        const half = Math.max(min, Math.floor(s.length / 2));
        if (half !== s.length && half !== min) out.push(s.slice(0, half));
        if (s.length - 1 >= min) out.push(s.slice(0, s.length - 1));
      }
      return out;
    },
  );
}

const UNICODE_POOL = ['a', 'b', 'Z', '0', '-', '_', '中', '文', '技', '能', 'é', 'e\u0301', '😀', ' '];
export function unicodeString({ min = 0, max = 14 } = {}) {
  return arb(
    rng => {
      const len = rng.int(min, max);
      let s = '';
      for (let i = 0; i < len; i++) s += rng.pick(UNICODE_POOL);
      return s;
    },
    s => {
      const chars = [...s];
      if (chars.length <= min) return [];
      const out = [chars.slice(0, min).join('')];
      const half = Math.max(min, Math.floor(chars.length / 2));
      if (half !== chars.length && half !== min) out.push(chars.slice(0, half).join(''));
      if (chars.length - 1 >= min) out.push(chars.slice(0, chars.length - 1).join(''));
      return out;
    },
  );
}

const ANSI_CODES = ['31', '32', '33', '36', '1', '2', '1;36', '90'];
export function ansiString({ min = 1, max = 16 } = {}) {
  const plainArb = unicodeString({ min, max });
  return arb(
    rng => {
      const parts = Array.from({ length: rng.int(1, 3) }, () => {
        const text = plainArb.gen(rng);
        return rng.bool(0.6) ? `\x1b[${rng.pick(ANSI_CODES)}m${text}\x1b[0m` : text;
      });
      return parts.join('');
    },
    s => {
      const stripped = s.replace(/\x1b\[[0-9;]*m/g, '');
      return stripped !== s ? [stripped] : plainArb.shrink(s);
    },
  );
}

export function skillName({ min = 2, max = 12 } = {}) {
  return string('abcdefghijklmnopqrstuvwxyz0123456789-', { min, max }).gen
    ? arb(
      rng => {
        const base = string('abcdefghijklmnopqrstuvwxyz0123456789', { min: 1, max: 1 }).gen(rng);
        const rest = string('abcdefghijklmnopqrstuvwxyz0123456789-', { min: Math.max(0, min - 1), max: max - 1 }).gen(rng);
        return (base + rest).replace(/-+$/, '') || base;
      },
      s => (s.length > 2 ? [s.slice(0, Math.max(2, Math.floor(s.length / 2)))] : []),
    )
    : constant('sk');
}

function tryPredicate(predicate, value) {
  try {
    const res = predicate(value);
    return res === false ? new Error('property returned false') : null;
  } catch (error) {
    return error;
  }
}

export function forAll(generator, predicate, { runs = 50, seed = DEFAULT_SEED, label = 'property' } = {}) {
  const rng = createRng(seed);
  for (let i = 0; i < runs; i++) {
    const sample = generator.gen(rng);
    let err = tryPredicate(predicate, sample);
    if (!err) continue;
    let best = sample;
    for (let round = 0; round < 12; round++) {
      let shrunk = false;
      for (const candidate of generator.shrink(best)) {
        const nextErr = tryPredicate(predicate, candidate);
        if (nextErr) {
          best = candidate;
          err = nextErr;
          shrunk = true;
          break;
        }
      }
      if (!shrunk) break;
    }
    assert.fail(
      `Property "${label}" failed (seed=${seed}, run=${i + 1}/${runs}).\n` +
      `Shrunk counterexample: ${JSON.stringify(best)}\n` +
      `Error: ${err.message}`,
    );
  }
}

export async function runModel(cmdArb, initFn, stepFn, { runs = 20, maxSteps = 8, seed = DEFAULT_SEED, label = 'model' } = {}) {
  const rng = createRng(seed);
  for (let i = 0; i < runs; i++) {
    const ctx = await initFn(rng, i);
    const history = [];
    const steps = rng.int(1, maxSteps);
    try {
      for (let s = 0; s < steps; s++) {
        const cmd = cmdArb.gen(rng);
        history.push(cmd);
        await stepFn(ctx, cmd, s, rng);
      }
    } catch (error) {
      assert.fail(
        `Model "${label}" failed (seed=${seed}, run=${i + 1}/${runs}).\n` +
        `Commands: ${JSON.stringify(history)}\n` +
        `Error: ${error.message}`,
      );
    } finally {
      await ctx.cleanup?.();
    }
  }
}
