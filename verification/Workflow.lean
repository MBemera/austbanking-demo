-- Finite wire protocol for a single accepted request.
inductive Event where
  | meta | evidence | started | localRoute | external | delta | completed | done | failed | error
  deriving DecidableEq, Repr
open Event

def routeOK (protectedInput : Bool) (r : Event) : Bool :=
  r == localRoute || (!protectedInput && r == external)

theorem protected_stays_local (r : Event) (h : routeOK true r = true) :
    r = localRoute := by
  simpa [routeOK] using h

def accepts (protectedInput : Bool) (trace : List Event) : Bool :=
  match trace with
  | meta :: evidence :: started :: r :: delta :: rest =>
    routeOK protectedInput r && (rest.dropWhile (· == delta) == [completed, done])
  | [meta, evidence, started, r, failed, error] => routeOK protectedInput r
  | _ => false

theorem screened_success (guard : Bool) (r : Event) (tail : List Event)
    (h : accepts guard (meta :: evidence :: started :: r :: delta :: tail) = true) :
    tail.dropWhile (· == delta) = [completed, done] := by
  simp [accepts] at h
  exact h.2

example : accepts true [meta,evidence,started,external,delta,completed,done] = false := by decide
example : accepts false [meta,evidence,started,localRoute,delta,done] = false := by decide
example : accepts false [meta,evidence,started,external,failed,done] = false := by decide

inductive Decision where
  | resolve | escalate | reopen
  deriving DecidableEq

def mayRecord (urgent closed checked : Bool) (d : Decision) : Bool :=
  match d with
  | .resolve => !closed && checked && !urgent
  | .escalate => !closed && checked
  | .reopen => closed

theorem urgent_never_resolved (closed checked : Bool) :
    mayRecord true closed checked .resolve = false := by simp [mayRecord]

theorem no_incomplete_closure (urgent closed : Bool) :
    mayRecord urgent closed false .resolve = false ∧
    mayRecord urgent closed false .escalate = false := by simp [mayRecord]
