"use client";
/* eslint-disable @next/next/no-img-element -- match the portal's direct, fixed-size department patch without an image proxy. */
/* eslint-disable @next/next/no-html-link-for-pages -- explicit full-page module navigation; never prefetch other operational workspaces. */

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { featuredNavItems, portalToolGroups, portalNavigationForPermissions } from "../portal-menu-items";
import { portalPageLabel, portalPageUrl, type PortalPage } from "../portal-navigation";
import { confirmLeavingWork } from "../use-unsaved-work";
import PortalToolDirectory from "./PortalToolDirectory";
import "./portal-module-menu.css";

const marks: Partial<Record<PortalPage, string>> = { Dashboard: "⌂", Respond: "!", "Operations Board": "▤", "Field Preplans": "⌖", "Daily Log": "▤", Scheduling: "◷", Inventory: "□" };

/** Navigation only: reuse verified grants; never mount or poll another portal screen. */
export default function PortalModuleMenu({ permissions, currentPage, departmentName, canTestMember = false }: {
  permissions: readonly string[];
  currentPage: PortalPage;
  departmentName: string;
  canTestMember?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const pages = portalNavigationForPermissions(permissions, canTestMember);
  const featured = featuredNavItems.filter(item => pages.includes(item.page));
  const groups = portalToolGroups(pages);
  const hasAccount = pages.includes("My Account");

  useEffect(() => {
    if (!open || !dialog.current) return;
    const panel = dialog.current; const returnFocus = trigger.current;
    const previousOverflow = document.body.style.overflow;
    panel.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      panel.close();
      document.body.style.overflow = previousOverflow;
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    };
  }, [open]);

  function follow(event: MouseEvent<HTMLAnchorElement>, page: PortalPage) {
    if (page === currentPage) { event.preventDefault(); setOpen(false); return; }
    if (!confirmLeavingWork()) { event.preventDefault(); return; }
    setOpen(false);
  }
  function href(page: PortalPage) { return page === "Inventory" ? "/inventory" : portalPageUrl("/", "", page); }
  function link(page: PortalPage, label: string, tone?: string) {
    return <a key={page} href={href(page)} aria-current={page === currentPage ? "page" : undefined} onClick={event => follow(event, page)}>
      <span aria-hidden="true" className={`portal-module-mark ${tone || "tool"}`}>{marks[page] || "›"}</span>
      <span className="portal-module-label">{label}</span>{page === currentPage && <span className="portal-module-current" aria-hidden="true">Current</span>}
    </a>;
  }

  return <>
    <button ref={trigger} type="button" className="portal-module-menu-trigger" aria-label={open ? "Hide menu" : "Show menu"} aria-controls={id} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg><span>{open ? "Hide menu" : "Show menu"}</span>
    </button>
    <dialog ref={dialog} id={id} className="portal-module-menu" aria-labelledby={`${id}-title`} onClose={() => setOpen(false)} onCancel={event => { event.preventDefault(); setOpen(false); }} onKeyDown={event => {
      if (event.key === "Escape" && event.target instanceof HTMLInputElement && event.target.type === "search") {
        event.preventDefault();
        setOpen(false);
      }
    }} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) setOpen(false);
    }}>
      <header className="portal-module-menu-heading">
        <img src="/stickney-fd-patch.png?v=3" alt="" width={48} height={48}/>
        <div><strong id={`${id}-title`}>{departmentName}</strong><span>Operations Portal</span></div>
        <button type="button" aria-label="Close navigation" onClick={() => setOpen(false)}>×</button>
      </header>
      <nav aria-label="Portal navigation" className="portal-module-menu-links">
        <h2 className="portal-module-core-title">On shift</h2>
        <div className="portal-module-core">{featured.map(item => link(item.page, item.label, item.tone))}</div>
        {open && (groups.length > 0 || featured.length > 0) && <PortalToolDirectory groups={groups} shortcuts={featured} currentPage={currentPage} renderLink={item => link(item.page, item.label)}/>}
      </nav>
      <footer className="portal-module-menu-footer">{hasAccount ? link("My Account", portalPageLabel("My Account")) : <a href="/?display=portal" onClick={event => { if (!confirmLeavingWork()) { event.preventDefault(); return; } setOpen(false); }}>Portal home</a>}</footer>
    </dialog>
  </>;
}
