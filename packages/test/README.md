# `@workspace/test`

Test-only helpers for what `bun:test` lacks, shared by the client, dit, the server and the UI package as a
devDependency. Consumed as source through `"./*": "./src/*.ts"`.

| Module     | Helpers                                                                                                                                                                                                                                                   |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dom`      | Preload that registers happy-dom, sets `MotionGlobalConfig.skipAnimations` / `BASE_UI_ANIMATIONS_DISABLED`, patches `HTMLElement#outerHTML` formatting, and installs `ReachedObserver` (an `IntersectionObserver` stub honoring `unobserve`/`disconnect`) |
| `env`      | `stubEnv(name, value \| undefined)` and `unstubAllEnvs()`                                                                                                                                                                                                 |
| `fixture`  | `partial<T>(value)` constructs a type-checked partial stand-in for full API row types                                                                                                                                                                     |
| `gate`     | `gate()` returns `{ opened, open }` to pause an async handler under test at a deterministic point                                                                                                                                                         |
| `globals`  | `stubGlobal(name, value)` redefines a global property (so accessor globals like `navigator` can be replaced) and `unstubAllGlobals()` restores the original descriptors                                                                                   |
| `timers`   | `advanceTimersByTimeAsync(ms)` steps fake time a millisecond at a time with a real `setImmediate` between ticks, finishing the full `ms` advance once no timers remain                                                                                    |
| `wait-for` | `waitFor(fn, { timeout, interval })` retries until `fn` stops throwing; the way to wait on a database-backed job without fake timers                                                                                                                      |

Import as `@workspace/test/globals` and so on. Scripts: `bun run typecheck`, `bun run lint`, `bun run test`.
