import "../../app/globals.css";
import "../../app/mobile-usability.css";
import "../../app/portal-usability.css";
import "../../app/admin-usability.css";
import "../../app/workflow-usability.css";
import "../../app/home-bento.css";
import "../../app/operations-bento.css";
import "../../app/respond-bento.css";
import "../../app/daily-log-bento.css";
import "../../app/scheduler-bento.css";
import "../../app/preplans/bento.css";
import "../../app/road-closures-bento.css";
import "../../app/remaining-bento.css";
import "../../app/portal-contrast.css";
import "../../app/payroll-administration.css";
import "../../app/portal-search.css";
import "../../app/connected-work.css";
import "../../app/daily-log-contrast.css";
import "../../app/operational-programs.css";
import "../../app/portal-layout.css";
import "../../app/readability.css";

import React from "react";
import { createRoot } from "react-dom/client";
import EmployeeLocker from "../../app/locker/employee-locker";
import { defaults, type RecordItem } from "../../app/locker/model";
const past:RecordItem[]=[];
let policy=defaults;
let fail=true;
window.fetch=async (url,init)=>{
  if(!String(url).startsWith("/api/employee-locker?employee=fixture")) throw Error("Unexpected request");
  if(init?.body) {
    const cmd=JSON.parse(String(init.body));
    if(fail){fail=false;return Response.json({error:"Save not confirmed. Retry."},{status:503});}
    if(cmd.action==="policy")policy=cmd.value;
    else past.unshift({...cmd,at:new Date().toISOString(),version:cmd.version+1});
    return Response.json({saved:true});
  }
  return Response.json({items:past.slice(0,1),history:past,policy,version:0,today:"2026-12-23",
    canConfigure:!location.search.includes("manager"),staffed:2,devices:1});
};
createRoot(document.getElementById("root")!).render(
  <main className="app-shell sidebar-collapsed"><section id="portal-workspace" className="workspace bento-rest" data-page="Employees">
  <section className="employee-page"><form className="content-card employee-profile-form" onSubmit={event=>{event.preventDefault();throw Error("Profile submitted");}}>
    <fieldset className="employee-save-fields"><fieldset id="employee-locker"><legend>Locker</legend>
      <EmployeeLocker employee="fixture"/>
    </fieldset></fieldset>
  </form></section></section></main>);
