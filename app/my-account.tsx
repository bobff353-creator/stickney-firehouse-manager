"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { MyAccountProfile } from "./api/my-account/route";
import type { PortalPage } from "./portal-navigation";
import { readPortalJson } from "./portal-status";
import { formatEmployeeName } from "./employee-names";
import "./my-account.css";
import CrewGroups from './crew-groups';

const sections = ["My Information", "My Records", "Settings & Notifications", "Groups & work"] as const;
type AccountSection = typeof sections[number];
type ProfileState = { kind: "loading" | "unavailable" } | { kind: "ready"; profile: MyAccountProfile | null };

function Fields({ fields }: { fields: [string, ReactNode][] }) {
  return <dl className="my-account-fields">{fields.map(([label, value]) => <div key={label}>
    <dt>{label}</dt><dd>{value || "Not recorded"}</dd>
  </div>)}</dl>;
}

export default function MyAccount({ email, allowedPages, onNavigate, onPushSettings, onSignOut }: {
  email: string;
  allowedPages: readonly PortalPage[];
  onNavigate: (page: PortalPage) => void;
  onPushSettings: () => void;
  onSignOut: () => void;
}) {
  const [section, setSection] = useState<AccountSection>('My Information');
  useEffect(() => { const timer = window.setTimeout(() => { const params = new URLSearchParams(window.location.search); if (params.get('crew') === 'work' || params.get('adminTask') === 'gear-work') setSection('Groups & work'); }, 0); return () => clearTimeout(timer); }, []);
  const [state, setState] = useState<ProfileState>({ kind: "loading" });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void readPortalJson<{ profile: MyAccountProfile | null }>("/api/my-account", "Your employee record could not load", controller.signal)
      .then(result => { if (!controller.signal.aborted) setState({ kind: "ready", profile: result.profile }); })
      .catch(() => { if (!controller.signal.aborted) setState({ kind: "unavailable" }); });
    return () => controller.abort();
  }, [retry]);

  const profile = state.kind === "ready" ? state.profile : null;
  const recordStatus = state.kind === "loading" ? <p role="status">Loading your employee record…</p>
    : state.kind === "unavailable" ? <div role="alert"><p>Your employee record could not load.</p><button type="button" onClick={() => { setState({ kind: "loading" }); setRetry(value => value + 1); }}>Try again</button></div>
    : !profile ? <p>This sign-in has no active employee record linked to it. Ask your department administrator to check the account link.</p> : null;
  const recordLinks = [
    { page: "My Timesheet", label: "My Timesheet", description: "Review your recorded hours and correction requests." },
    { page: "Scheduling", label: "My schedule", description: "See assignments, saved availability, and shift requests." },
    { page: "Training", label: "Training and credentials", description: "See training due, completed records, and credential proof in Training." },
  ] satisfies { page: PortalPage; label: string; description: string }[];

  return <section className="my-account" aria-labelledby="my-account-title">
    <header><h1 id="my-account-title">My Account</h1>{profile?.name && <p>{formatEmployeeName(profile.name)}</p>}</header>
    <nav className="my-account-nav" aria-label="My Account sections">
      {sections.map(item => <button key={item} type="button" aria-current={section === item ? "page" : undefined} onClick={() => setSection(item)}>{item}</button>)}
    </nav>

    <section className="my-account-panel" aria-labelledby="my-account-section">
      <h2 id="my-account-section">{section}</h2>
      {section === "My Information" && <>
        <Fields fields={[["Sign-in email", email]]} />
        {recordStatus}
        {profile && <>
          <h3>Department contact details</h3>
          <Fields fields={[["Phone", profile.phone], ["Email on file", profile.email], ["Alternate email", profile.secondaryEmail]]} />
          <h3>Emergency contact</h3>
          <Fields fields={[["Name", profile.emergencyName], ["Relationship", profile.emergencyRelationship], ["Phone", profile.emergencyPhone]]} />
          <p>Contact your department administrator to correct these saved details.</p>
        </>}
      </>}
      {section === "My Records" && <>
        {recordStatus}
        {profile && <>
          <h3>Employment</h3>
          <Fields fields={[["Rank", profile.rank], ["Employee number", profile.employeeNumber], ["Start date", profile.startDate], ["Employment type", profile.employmentType]]} />
        </>}
        <div className="my-account-record-links">{recordLinks.filter(item => allowedPages.includes(item.page)).map(item => <button key={item.page} type="button" onClick={() => onNavigate(item.page)}>
          <strong>{item.label}</strong><span>{item.description}</span>
        </button>)}</div>
      </>}
      {section === "Settings & Notifications" && <>
        <h3>Notification delivery</h3>
        <Fields fields={[["Automatic texts", "Off"], ["Group emails", "Choose per group under Groups & work → My notifications"]]} />
        <button type="button" onClick={onPushSettings}>Manage push on this device</button>
        <h3>Sign-in</h3>
        <Fields fields={[["Verified email", email]]} />
        <button type="button" onClick={onSignOut}>Sign out</button>
      </>}
      {section === 'Groups & work' && <CrewGroups personal />}
    </section>
  </section>;
}
