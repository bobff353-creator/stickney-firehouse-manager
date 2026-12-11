"use client";

import { useEffect, useState } from "react";
import type { AccountActivityKind, AccountActivityPage } from "./account-activity-access";
import { departmentTimestamp } from "./department-time";
import { readPortalJson } from "./portal-status";
import "./account-activity.css";

const eventLabels: Record<AccountActivityKind, string> = {
  sign_in: "Signed in",
  pin_setup: "Set up PIN and entered portal",
  pin_reset: "Reset PIN and entered portal",
  pin_unlock: "Unlocked an existing session",
};

export default function AccountActivity() {
  const [query, setQuery] = useState<{ before: string | null }>({ before: null });
  const [result, setResult] = useState<{ query: typeof query; data: AccountActivityPage | null } | null>(null);
  const loading = result?.query !== query;
  const page = loading ? null : result.data;

  useEffect(() => {
    const controller = new AbortController();
    const url = query.before ? `/api/account-activity?before=${encodeURIComponent(query.before)}` : "/api/account-activity";
    void readPortalJson<AccountActivityPage>(url, "Account activity could not be loaded.", controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ query, data });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ query, data: null });
    });
    return () => controller.abort();
  }, [query]);

  return <section className="content-card account-activity no-print" aria-labelledby="account-activity-heading">
    <header>
      <div>
        <h2 id="account-activity-heading">Account Activity</h2>
        <p>See which accounts signed in and when. Times are shown in Central time.</p>
      </div>
      <button type="button" className="quiet-button" disabled={loading} onClick={() => setQuery({ before: null })}>
        {query.before ? "Back to newest" : "Refresh activity"}
      </button>
    </header>
    <p className="account-activity-help">History begins when this feature was enabled. PIN unlocks are listed separately from new sign-ins.</p>
    <div aria-busy={loading}>
      {loading ? <p role="status">Loading account activity…</p> : page ? (
        page.entries.length ? <ol className="account-activity-list">
          {page.entries.map(entry => <li key={entry.id}>
            <div><strong>{entry.email}</strong><span>{eventLabels[entry.kind]}</span></div>
            <time dateTime={entry.occurredAt}>{departmentTimestamp(entry.occurredAt)}</time>
          </li>)}
        </ol> : <p role="status">{query.before ? "No older activity is available." : "No account activity has been recorded yet."}</p>
      ) : <div className="error-banner" role="alert">
        <span>Account activity could not be loaded.</span>
        <button type="button" onClick={() => setQuery({ ...query })}>Retry</button>
      </div>}
    </div>
    {page?.nextBefore && <button type="button" className="quiet-button" onClick={() => setQuery({ before: page.nextBefore })}>Show older activity</button>}
  </section>;
}
