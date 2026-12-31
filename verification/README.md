# Lean verification (MVP)

A small, self-contained [Lean 4](https://lean-lang.org/) model of one
cross-component invariant in `opencode-wrap`, plus a machine-checked proof that
the **streaming** completion path can violate it while the **non-streaming**
path does not.

This is an MVP of a larger idea: keep an executable Lean model of the wrapper's
observable contract, prove the invariants that must hold, and use the same model
to catch places where the implementation diverges from them.

## The invariant

`opencode-wrap` truncates a completion at the first configured `stop` sequence
(`apply_stop_and_max_tokens` in [`src/translate.rs`](../src/translate.rs)). The
OpenAI-compatible contract is:

> The content delivered to the client never contains a configured stop sequence,
> and this is true regardless of whether the response is streamed.

## What Lean checks

[`StopContract.lean`](./StopContract.lean) models text as a list of code points
and models the two code paths:

| Result | Lean name | Meaning |
| --- | --- | --- |
| **Proved (model)** | `noStop1` | The non-streaming truncation (`applyStop1`) always satisfies the contract — for *every* text and *every* non-empty stop sequence. |
| **Proved (model)** | `applyStop1_prefix` | The truncated output is always a prefix of the backend text (it never fabricates content). |
| **Counterexample (machine-checked)** | `streaming_can_leak` | There exist inputs where the non-streaming path satisfies the contract but the **pre-fix** streaming model (`streamVisible1`) violates it. |
| **Proved (model)** | `streamingFixed_eq_nonstreaming` | The **fixed** streaming path (`streamVisibleFixed`, buffering + `reconcileTail`) delivers exactly the non-streaming output. |
| **Proved (model)** | `streamingFixed_obeys` | Therefore the fixed streaming path upholds the stop contract — for every text and every non-empty stop. |

The model keeps both the pre-fix path (`streamVisible1`, the regression witness
`streaming_can_leak` refutes) and the post-fix path (`streamVisibleFixed`).
`reconcileTail` mirrors the Rust `reconcile_tail` helper in `src/turn.rs`.

The streaming model mirrors `run_stream_chat` in
[`src/turn.rs`](../src/turn.rs): it emits every backend delta immediately and
then only ever **appends** a reconciling tail
(`if target.len() > streamed.len() && streamed.is_prefix_of(target)`). When a
stop sequence makes `target` *shorter* than what was already streamed, that
guard is false, nothing is retracted, and the client keeps the untruncated text.

Concrete witness, fully evaluated by Lean:

```
backend text : "hello STOP world"
stop         : "STOP"
non-streaming → "hello "               -- obeys the contract
streaming     → "hello STOP world"     -- leaks the stop sequence (and past it)
```

### Trust base

These are proofs *about the model*, not about the Rust binary. The claims hold
for the implementation to the extent that:

1. the abstraction is faithful (text as a list of code points; `str::find` /
   `str::chars` positions as list indices), and
2. `streamVisible1` faithfully reflects the reconciliation logic in
   `run_stream_chat`.

`#print axioms` at the end of the file confirms the headline results rest on no
`sorry`: `streaming_can_leak` depends on **no axioms**, and `noStop1` depends
only on Lean's three standard axioms (`propext`, `Classical.choice`,
`Quot.sound`).

## Check it yourself

With [`elan`](https://github.com/leanprover/elan) installed (it reads
`lean-toolchain` and fetches Lean 4.37.1 automatically):

```bash
cd verification
lake build
```

A successful build *is* the proof. CI runs this on every PR
([`.github/workflows/lean-verification.yml`](../.github/workflows/lean-verification.yml)).
