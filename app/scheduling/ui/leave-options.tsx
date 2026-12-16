"use client";
import { useState } from "react";
import {
  type Board,
  type Cmd,
  leaveOptions,
  leaveReviewers,
} from "../lib/board";
import { Plus, ChevronUp, ChevronDown } from "lucide-react";
export function LeaveOptions({
  b,
  mark,
  close,
  stage,
}: {
  b: Board;
  mark: (v: boolean) => void;
  close: () => void;
  stage: (v: Cmd) => void;
}) {
  const [policy, set] = useState(() => leaveOptions(b));
  const { reasons, reviewers } = policy;
  const enabled = reasons.some((r) => r.enabled);
  const officers = leaveReviewers({ ...b, leavePolicy: undefined });
  function patch(v: Partial<typeof policy>) {
    mark(true);
    set({ ...policy, ...v });
  }
  function move(i: number, j: number) {
    const next = [...reasons];
    next.splice(j, 0, ...next.splice(i, 1));
    patch({ reasons: next });
  }
  const inactive =
    reviewers?.filter((id) => !officers.some((x) => x.id === id)) || [];
  return (
    <form
      className="stack sheet"
      onSubmit={(e) => {
        e.preventDefault();
        stage({ action: "leaveOptions", value: policy });
      }}
    >
      {enabled ? (
        <button
          type="button"
          onClick={() =>
            patch({
              reasons: reasons.map((r) => ({ ...r, enabled: false })),
              reviewers: [],
            })
          }
        >
          Uncheck all leave options
        </button>
      ) : (
        <p role="status">
          New time off requests are off. Members can still trade or give away
          shifts. Existing requests keep their reason and reviewer.
        </p>
      )}
      <h3>Reviewing officers</h3>
      <small>
        Choose who appears in the Reviewing officer list for new requests.
        Members cannot review themselves. Include a backup for an officer’s own
        leave.
      </small>
      <label className="box">
        <input
          type="checkbox"
          checked={reviewers === null}
          onChange={(e) =>
            patch({
              reviewers: e.target.checked ? null : officers.map((x) => x.id),
            })
          }
        />
        All eligible officers, including new ones
      </label>
      {officers.map((o) => (
        <label className="box" key={o.id}>
          <input
            type="checkbox"
            checked={!reviewers || reviewers.includes(o.id)}
            onChange={(e) =>
              patch({
                reviewers: e.target.checked
                  ? [...(reviewers || []), o.id]
                  : (reviewers || officers.map((x) => x.id)).filter(
                      (id) => id !== o.id,
                    ),
              })
            }
          />
          {o.name} · {o.rank}
        </label>
      ))}
      {enabled && !officers.length && (
        <p>Set officer qualifications under People first.</p>
      )}
      {!!inactive.length && (
        <button
          type="button"
          onClick={() =>
            patch({
              reviewers: reviewers!.filter((id) => !inactive.includes(id)),
            })
          }
        >
          Remove ineligible selections ({inactive.length})
        </button>
      )}
      {enabled && reviewers?.length === 0 && (
        <small className="alert">Select at least one reviewing officer.</small>
      )}
      <h3>Leave reasons</h3>
      <small>
        Check reasons to show them. Edit the labels or change the order. The
        first checked reason is the default. Uncheck all reasons to turn off
        time off requests.
      </small>
      {reasons.map((r, i) => (
        <div key={i} className="reasonRow">
          <input
            aria-label={"Show " + (r.name || "new reason")}
            type="checkbox"
            checked={r.enabled}
            onChange={(e) =>
              patch({
                reasons: reasons.map((x, n) =>
                  n === i ? { ...x, enabled: e.target.checked } : x,
                ),
              })
            }
          />
          <input
            required
            maxLength={70}
            aria-label={"Reason " + (i + 1)}
            value={r.name}
            placeholder="Reason name"
            onChange={(e) =>
              patch({
                reasons: reasons.map((x, n) =>
                  n === i ? { ...x, name: e.target.value } : x,
                ),
              })
            }
          />
          <button
            type="button"
            aria-label={"Move " + r.name + " up"}
            disabled={!i}
            onClick={() => move(i, i - 1)}
          >
            <ChevronUp />
          </button>
          <button
            type="button"
            aria-label={"Move " + r.name + " down"}
            disabled={i === reasons.length - 1}
            onClick={() => move(i, i + 1)}
          >
            <ChevronDown />
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={reasons.length >= 60}
        onClick={() =>
          patch({ reasons: [...reasons, { name: "", enabled: true }] })
        }
      >
        <Plus />
        Add reason
      </button>
      {reasons.length > leaveOptions(b).reasons.length && (
        <button
          type="button"
          onClick={() => patch({ reasons: reasons.slice(0, -1) })}
        >
          Undo last addition
        </button>
      )}
      <div className="row foot">
        <button type="button" onClick={close}>
          Back
        </button>
        <button
          className="primary"
          type="submit"
          disabled={(enabled && reviewers?.length === 0) || !!inactive.length}
        >
          Review options
        </button>
      </div>
    </form>
  );
}
