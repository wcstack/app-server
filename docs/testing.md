# How it is tested

[日本語](testing.ja.md)

The ways are those of [wcstack](https://github.com/wcstack/wcstack), as far as they fit one server. Each finds what the others do not.

| What | Where | When |
|---|---|---|
| Examples: one behaviour, one test | `__tests__/*.test.ts` | each pull request, with coverage |
| Every short sequence of operations | `*.exhaustive.test.ts` | each pull request; deeper once a week |
| Random inputs | `*.property.test.ts` | each pull request, the same inputs each time; new ones once a week |
| The changed lines, broken on purpose | `.github/workflows/mutation.yml` | each pull request that changes `src/`; it never fails one |
| The examples in a real browser, and the packed package | `e2e/` | each pull request; on the newest Node.js, Bun, Deno and browser once a week |
| What users get: no dependency with a known vulnerability | `.github/workflows/audit.yml` | once a week; a finding opens an issue |

## Every short sequence

A world (`__tests__/worlds.ts`, `room.ts`) is the real app, with a record beside it of what has to be in the store. `explore()` does every sequence of the world's operations up to a length, and after each operation asks whether the laws hold. It goes from short to long, so what it reports is the shortest sequence that breaks a law.

| World | Operations | Laws |
|---|---|---|
| `Disk`: a SQLite table and a text file | two pages and another program add, change and remove; the server starts again | **Taken**: a page's change is not refused. **Kept**: what was answered `ok` is in the store, and nothing another program wrote is lost. **Seen**: a page opened now shows the store. **Told**: so does one that was open all along |
| `Files2`: uploads, two at most | send, rename, remove; somebody deletes on the disk; the server starts again | Taken, Seen, and **Full**: never more than the limit. **Read**: what is in the list can be read. **Gone**: what is not cannot |
| `Room`: a Cloudflare Durable Object | write, come, leave; the alarm rings; memory is lost | Taken, Kept, Seen, Told, and **Connected**: a page stays connected while the room sleeps |

The laws come from README, not from the code. A page does only what its user could do: it writes to rows that it shows, and does not send a value that is there already.

A test that finds nothing could be a test that cannot find anything. So each file also runs a broken variant, and checks the sequence that is found. The variant is always on the test's side, never a switch in `src/`.

```bash
DEPTH=4 npx vitest run __tests__/kept.exhaustive.test.ts     # deeper
```

## Random inputs

For what is too wide to list ([fast-check](https://fast-check.dev)): paths with `..` and links, addresses, names, signatures, shapes, and sequences of up to 16 operations in the worlds above. fast-check shortens an input that fails, and prints a `seed`. `FRESH=1` takes new inputs. On Windows and macOS CI tries fewer (`SHARE`, `DEPTH`), for writing to the disk is slow there.

## Lines broken on purpose

[mutator](https://github.com/mizchi/mutator) changes one thing in a line, and runs the tests. When none fails, it says so on the diff and in the job's summary. Read each: is there a behaviour in README that no test looks at? Then write the test. Is the line not needed? Then remove it. Some, a message's words for instance, need nothing.

## When one of them finds something

1. Decide whether the app or the test's record is wrong. README decides.
2. Pin the shortest sequence as a test of its own, next to the fix.
3. Do not make a test pass by running it again. The browser tests have no retries.

## Not taken over from wcstack

Its gates for the size and the coupling of modules, the check of changes to those gates, and the diff checklist are for a repository of many packages that are copied into each other. There is no mutation test of `src/components/buckets.ts` or of what only `e2e/` runs.
