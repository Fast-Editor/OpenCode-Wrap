/-
  Keel — a Lean 4 model of opencode-wrap's output-truncation contract.

  opencode-wrap exposes an OpenAI-compatible API in front of `opencode serve`.
  For a completion it applies `stop`-sequence truncation (`apply_stop_and_max_tokens`
  in src/translate.rs) so the delivered content is cut at the first stop sequence.

  This file:
    * models that truncation (`applyStop1`),
    * states the OpenAI-compatible output contract (`NoStop`: the delivered
      content contains no stop sequence),
    * PROVES the non-streaming path satisfies it (`noStop1`), and
    * MACHINE-CHECKS that the streaming path (src/turn.rs `run_stream_chat`,
      which emits raw deltas and only ever *appends* a reconciling tail) can
      deliver content that violates the contract (`streaming_can_leak`).

  Abstraction (trust base): a completion is modelled as a list of code points
  (`List Nat`); Rust `str::find`/`str::chars` positions are modelled as list
  indices. Stop sequences are assumed non-empty (an empty stop is degenerate).

  Checked with Lean 4.37.1, no Mathlib.
-/

namespace Keel

abbrev Text := List Nat
abbrev Stop := List Nat

/-- `s` occurs in `t` starting exactly at index `i`. -/
def occursAt (s t : Text) (i : Nat) : Bool :=
  decide ((t.drop i).take s.length = s)

/-- First index at which `s` occurs in `t`. Models Rust `str::find`. -/
def firstIdx (s t : Text) : Option Nat :=
  List.findIdx? (occursAt s t) (List.range (t.length + 1))

/-- Non-streaming truncation at the first stop: `apply_stop_and_max_tokens().text`
    for a single stop sequence. -/
def applyStop1 (s t : Text) : Text :=
  match firstIdx s t with
  | some i => t.take i
  | none   => t

/-- The output contract: stop sequence `s` does not occur anywhere in `out`. -/
@[reducible] def NoStop (s out : Text) : Prop := firstIdx s out = none

/-! ### Facts about `firstIdx` (occurrence + minimality), from core lemmas. -/

theorem occursAt_of_firstIdx {s t : Text} {i : Nat}
    (h : firstIdx s t = some i) : occursAt s t i = true := by
  rw [firstIdx, List.findIdx?_eq_some_iff_getElem] at h
  obtain ⟨hlt, hp, _⟩ := h
  simpa [List.getElem_range] using hp

theorem firstIdx_le_length {s t : Text} {i : Nat}
    (h : firstIdx s t = some i) : i ≤ t.length := by
  rw [firstIdx, List.findIdx?_eq_some_iff_getElem] at h
  obtain ⟨hlt, _, _⟩ := h
  have : i < t.length + 1 := by simpa [List.length_range] using hlt
  omega

theorem firstIdx_min {s t : Text} {i j : Nat}
    (h : firstIdx s t = some i) (hj : occursAt s t j = true)
    (_hjlen : j ≤ t.length) : i ≤ j := by
  rw [firstIdx, List.findIdx?_eq_some_iff_getElem] at h
  obtain ⟨hlt, _, hmin⟩ := h
  rcases Nat.lt_or_ge j i with hji | hge
  · have hcontra := hmin j hji
    simp only [List.getElem_range] at hcontra
    exact absurd hj hcontra
  · exact hge

/-! ### Key geometric lemma: an occurrence inside a prefix is an occurrence,
      and it fits entirely inside that prefix. -/

theorem occursAt_take {s t : Text} {c j : Nat} (hs : s ≠ [])
    (h : occursAt s (t.take c) j = true) :
    occursAt s t j = true ∧ j + s.length ≤ c := by
  have hsl : 1 ≤ s.length := by
    cases s with
    | nil => exact absurd rfl hs
    | cons a l => simp
  -- unfold and rewrite the nested take/drop
  simp only [occursAt, decide_eq_true_eq] at h ⊢
  rw [List.drop_take, List.take_take] at h
  -- h : (t.drop j).take (min s.length (c - j)) = s
  have hlen := congrArg List.length h
  rw [List.length_take, List.length_drop] at hlen
  -- hlen : min (min s.length (c - j)) (t.length - j) = s.length
  have hbound : j + s.length ≤ c := by omega
  have hmin : min s.length (c - j) = s.length := by omega
  rw [hmin] at h
  exact ⟨h, hbound⟩

/-! ### Main theorem: the non-streaming path obeys the contract. -/

theorem applyStop1_prefix (s t : Text) : applyStop1 s t <+: t := by
  unfold applyStop1
  cases firstIdx s t with
  | some i => exact List.take_prefix i t
  | none   => exact List.prefix_refl t

theorem noStop1 (s t : Text) (hs : s ≠ []) : NoStop s (applyStop1 s t) := by
  unfold NoStop
  cases hfi : firstIdx s t with
  | none =>
    have happ : applyStop1 s t = t := by unfold applyStop1; rw [hfi]
    rw [happ]; exact hfi
  | some i =>
    have happ : applyStop1 s t = t.take i := by unfold applyStop1; rw [hfi]
    rw [happ]
    -- goal: firstIdx s (t.take i) = none
    cases hk : firstIdx s (t.take i) with
    | none => rfl
    | some k =>
      exfalso
      have hocc : occursAt s (t.take i) k = true := occursAt_of_firstIdx hk
      obtain ⟨hocct, hbound⟩ := occursAt_take hs hocc
      have hklen : k ≤ t.length := by
        have := firstIdx_le_length hk
        have h2 : (t.take i).length ≤ t.length := by
          rw [List.length_take]; omega
        omega
      have hik : i ≤ k := firstIdx_min hfi hocct hklen
      have hsl : 1 ≤ s.length := by
        cases s with
        | nil => exact absurd rfl hs
        | cons a l => simp
      omega

/-! ### The PRE-FIX streaming path and its contract violation.

  The original `run_stream_chat` sent every backend delta to the client
  immediately (`streamed` = the full backend text `t`), then only ever APPENDED
  a tail: `if target.len() > streamed.len() && streamed.is_prefix_of(target)`.
  When truncation makes `target` SHORTER than `streamed`, that guard is false,
  nothing is retracted, and the client keeps the untruncated text. This is the
  behaviour `streaming_can_leak` (below) refutes, and the one the fix removes. -/

def streamVisible1 (s t : Text) : Text :=
  let streamed := t
  let target   := applyStop1 s t
  if target.length > streamed.length ∧ streamed.isPrefixOf target then
    target
  else
    streamed

/-! ### Concrete witness: backend text "hello STOP world", stop = "STOP". -/

def helloText : Text := [104,101,108,108,111,32,83,84,79,80,32,119,111,114,108,100]
def stopSTOP  : Stop := [83,84,79,80]

-- Non-streaming truncates to "hello " and obeys the contract:
example : applyStop1 stopSTOP helloText = [104,101,108,108,111,32] := by decide
example : NoStop stopSTOP (applyStop1 stopSTOP helloText) := by decide

-- Streaming delivers the full "hello STOP world" and VIOLATES the contract
-- (the stop sequence reappears at index 6):
example : streamVisible1 stopSTOP helloText = helloText := by decide
example : firstIdx stopSTOP (streamVisible1 stopSTOP helloText) = some 6 := by decide
example : ¬ NoStop stopSTOP (streamVisible1 stopSTOP helloText) := by decide

-- The two modes diverge on identical input + options:
example : applyStop1 stopSTOP helloText ≠ streamVisible1 stopSTOP helloText := by decide

/-- There exist inputs on which the non-streaming path satisfies the stop
    contract but the streaming path violates it. (Machine-checked.) -/
theorem streaming_can_leak :
    ∃ (s t : Text), s ≠ [] ∧
      NoStop s (applyStop1 s t) ∧ ¬ NoStop s (streamVisible1 s t) :=
  ⟨stopSTOP, helloText, by decide, by decide, by decide⟩

/-! ### The FIXED streaming path.

  The fix (src/turn.rs) buffers deltas whenever `stop`/`max_tokens` is set, so
  nothing is forwarded raw: the "already sent" baseline is empty and the client
  receives exactly the reconciled (truncated) target. `reconcileTail` models the
  Rust `reconcile_tail` helper — it can only ever *append*. -/

/-- Rust `reconcile_tail(already_sent, target)`: the unsent suffix of `target`. -/
def reconcileTail (alreadySent target : Text) : Option Text :=
  if target.length > alreadySent.length ∧ alreadySent.isPrefixOf target = true then
    some (target.drop alreadySent.length)
  else
    none

/-- Fixed streaming (buffered): no raw deltas sent, so `alreadySent = []` and the
    visible content is `alreadySent ++ reconcileTail alreadySent target`. -/
def streamVisibleFixed (s t : Text) : Text :=
  let target := applyStop1 s t
  match reconcileTail [] target with
  | some tail => [] ++ tail
  | none      => []

/-- The fixed streaming output equals the non-streaming output, exactly. -/
theorem streamingFixed_eq_nonstreaming (s t : Text) :
    streamVisibleFixed s t = applyStop1 s t := by
  unfold streamVisibleFixed reconcileTail
  generalize applyStop1 s t = target
  cases target with
  | nil => simp
  | cons a l => simp [List.isPrefixOf]

/-- Therefore the fixed streaming path upholds the stop contract — for all
    texts and all non-empty stops. (The red `streaming_can_leak` turns green.) -/
theorem streamingFixed_obeys (s t : Text) (hs : s ≠ []) :
    NoStop s (streamVisibleFixed s t) := by
  rw [streamingFixed_eq_nonstreaming]; exact noStop1 s t hs

-- Provenance: confirm the headline results rest on no `sorry` / extra axioms.
#print axioms noStop1
#print axioms applyStop1_prefix
#print axioms streaming_can_leak
#print axioms streamingFixed_eq_nonstreaming
#print axioms streamingFixed_obeys

end Keel
