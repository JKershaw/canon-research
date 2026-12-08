# Interface

Language: JavaScript, a single ECMAScript module file named `queue.mjs`, no dependencies, runnable on Node.js 24.

```js
import Queue from './queue.mjs';
const q = new Queue();
q.enqueue(run, options?);   // options: { priority?: number, id?: string, ...ignored }
q.dequeue();                // run | undefined
q.setPriority(id, priority);
q.filter({ priority });     // run[]
q.size;                     // number (getter)
```

Accepted inputs, which are the only inputs the behaviour is defined for:

- `run` is any value other than `undefined` and is treated as opaque.
- Every priority, whether passed to `enqueue` or to `setPriority`, is a finite number. When the `priority` key is present in `enqueue` options, its value is a finite number.
- Every id is a string.
- `options`, when passed, is a plain object.

Behaviour outside these inputs is unspecified. That includes non-finite or non-number priorities, non-string ids and `setPriority` with an undefined id.

Each rule in `spec.json` has a stable id. The root is `pq`, and `requires` lists the rules each one depends on.
