"use client";
import { useState } from "react";
import { type Board, type Cmd } from "../lib/board";
import {
  approvalDefault,
  approvalNames,
  offerKinds,
  groupFor,
  type OfferKind,
  type ApprovalPolicy,
} from "../lib/approval-policy";
export function Approvals({ b, open }: { b: Board; open: () => void }) {
  return (
    <section className="panel pad stack">
      <h3>Trades and giveaways</h3>
      <p>
        Both members must agree. An open trade also requires the original member
        to accept the proposed return shift.
      </p>
      {offerKinds.map((kind) => {
        const policy = groupFor(b, kind);
        return (
          <div className="limitRow" key={kind}>
            <strong>
              {kind}s ·{" "}
              {policy.automatic
                ? "Auto-approve if all checks pass"
                : "Manual approval"}
            </strong>
            <span>
              {policy.automatic ? "Backup reviewers" : "Reviewers"} ·{" "}
              {approvalNames(b, kind)}
            </span>
            <small>
              {
                b.tickets.filter(
                  (t) => t.kind === kind && t.state === "Pending",
                ).length
              }{" "}
              waiting for review
            </small>
          </div>
        );
      })}
      <button className="primary" onClick={open}>
        Edit approvals
      </button>
      <small>
        Named reviewers use My schedule / Requests. A schedule admin uses
        Requests. Neither participant can act as their own reviewer.
      </small>
    </section>
  );
}
export function ApprovalEditor({
  b,
  mark,
  stage,
  close,
}: {
  b: Board;
  mark: (v: boolean) => void;
  stage: (c: Cmd) => void;
  close: () => void;
}) {
  const [policy, set] = useState(b.approvals || approvalDefault);
  const people = b.people
    .filter((p) => p.active)
    .sort((a, c) => a.name.localeCompare(c.name));
  const [query, search] = useState<Record<OfferKind, string>>({
    Trade: "",
    Giveaway: "",
  });
  function patch(kind: OfferKind, change: Partial<ApprovalPolicy[OfferKind]>) {
    mark(true);
    set({ ...policy, [kind]: { ...policy[kind], ...change } });
  }
  return (
    <form
      className="sheet stack"
      onSubmit={(e) => {
        e.preventDefault();
        stage({ action: "approvals", value: policy });
      }}
    >
      <p>
        Choose who can approve each type. Any one selected reviewer can decide
        after both members agree. Participants cannot review their own request.
      </p>
      {offerKinds.map((kind) => {
        const rule = policy[kind],
          count = rule.reviewers.length + Number(rule.admin);
        return (
          <section key={kind} className="panel pad stack">
            <h3>{kind}s</h3>
            <label className="box">
              <input
                type="checkbox"
                checked={rule.automatic}
                onChange={(e) => patch(kind, { automatic: e.target.checked })}
              />
              Auto-approve {kind.toLowerCase()}s when all checks pass
            </label>
            {rule.automatic && (
              <small>
                Automatic approval runs on final acceptance. Clearance, service
                dates, full availability for incoming hours, leave, conflicts,
                both hour limits, rest and continuous hours are checked.
                Warnings require review.
              </small>
            )}
            <strong>
              {rule.automatic ? "Backup reviewers" : "Reviewers"} · {count}{" "}
              selected
            </strong>
            <label className="box">
              <input
                type="checkbox"
                aria-label={kind + "s · Schedule admin"}
                checked={rule.admin}
                onChange={(e) => patch(kind, { admin: e.target.checked })}
              />
              Schedule admin
            </label>
            <small>
              Checking a name grants that member review authority for{" "}
              {kind.toLowerCase()}s only.
            </small>
            <input
              type="search"
              aria-label={"Find " + kind.toLowerCase() + " reviewers"}
              placeholder="Find a member"
              value={query[kind]}
              onChange={(e) => search({ ...query, [kind]: e.target.value })}
            />
            <div className="choices">
              {people
                .filter((p) =>
                  p.name
                    .toLowerCase()
                    .includes(query[kind].toLowerCase().trim()),
                )
                .map((p) => (
                  <label key={p.id} className="box">
                    <input
                      type="checkbox"
                      aria-label={kind + "s · " + p.name}
                      checked={rule.reviewers.includes(p.id)}
                      onChange={(e) =>
                        patch(kind, {
                          reviewers: e.target.checked
                            ? [...rule.reviewers, p.id]
                            : rule.reviewers.filter((id) => id !== p.id),
                        })
                      }
                    />
                    {p.name} · {p.rank}
                  </label>
                ))}
            </div>
            <small>
              {[
                ...(rule.admin ? ["Schedule admin"] : []),
                ...people
                  .filter((p) => rule.reviewers.includes(p.id))
                  .map((p) => p.name),
              ].join(", ")}
            </small>
            {!count ? (
              <p className="alert">
                Select a reviewer, including for exceptions.
              </p>
            ) : !rule.admin && count < 3 ? (
              <small className="alert">
                Include a backup for requests involving your selected reviewers.
              </small>
            ) : null}
          </section>
        );
      })}
      <small>
        These reviewers also handle pending requests. Saving settings never
        approves an existing request.
      </small>
      <div className="row foot">
        <button type="button" onClick={close}>
          Back
        </button>
        <button
          className="primary"
          disabled={offerKinds.some(
            (k) => !policy[k].admin && !policy[k].reviewers.length,
          )}
          type="submit"
        >
          Review settings
        </button>
      </div>
    </form>
  );
}
