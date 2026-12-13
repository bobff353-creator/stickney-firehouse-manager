"use client";
import { useEffect, useRef, useState } from "react";
import { History, LocateFixed, Radio } from "lucide-react";
import type { PlanRecord } from "../lib/preplan";
import { addressMatches, nearby, readRecent, recentPlans } from "../lib/crew";
import { request } from "../lib/client";
type Call = { address: string; city: string };
export default function FindPlan({
  records,
  userId,
  onOpen,
}: {
  records: PlanRecord[];
  userId: string;
  onOpen: (p: PlanRecord) => void;
}) {
  const [mode, setMode] = useState(""),
    [status, setStatus] = useState(""),
    [rows, setRows] = useState<{ record: PlanRecord; hint?: string }[]>([]);
  const [calls, setCalls] = useState<Call[]>([]);
  const sequence = useRef(0);
  useEffect(
    () => () => {
      sequence.current++;
    },
    [],
  );
  async function find(key: string) {
    const token = ++sequence.current;
    setMode(key === mode ? "" : key);
    setRows([]);
    setCalls([]);
    setStatus("");
    if (key === mode) return;
    if (key === "Recent") {
      const recent = recentPlans(readRecent(userId), records);
      setRows(recent.map((record) => ({ record })));
      if (!recent.length)
        setStatus("Open a building to see it here on this device.");
    } else if (key === "Near me") {
      setStatus("Finding nearby buildings…");
      if (!navigator.geolocation) {
        setStatus("Location unavailable. Search by street address.");
        return;
      }
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (sequence.current !== token) return;
          const matches = nearby(records, coords.longitude, coords.latitude);
          setStatus(
            matches.length
              ? "Closest mapped buildings within one mile. Check the address. GPS accuracy about " +
                  Math.round(coords.accuracy * 3.28084) +
                  " ft."
              : "No mapped buildings within one mile. Try a street search.",
          );
          setRows(
            matches.map(({ record, feet }) => ({ record, hint: feet + " ft" })),
          );
        },
        () => {
          if (sequence.current === token)
            setStatus(
              "Could not get your location. Allow location access or search by address.",
            );
        },
        { maximumAge: 15000, timeout: 10000, enableHighAccuracy: true },
      );
    } else {
      setStatus("Checking active calls…");
      try {
        const { activeCalls } = await request<{ activeCalls: Call[] }>(
          "/api/respond?fieldLookup=1",
        );
        if (sequence.current !== token) return;
        if (!activeCalls.length) {
          setStatus("No active calls returned. Check Respond for updates.");
          return;
        }
        const matches =
          activeCalls.length === 1
            ? addressMatches(
                records,
                activeCalls[0].address,
                activeCalls[0].city,
              )
            : [];
        if (matches.length === 1) {
          onOpen(matches[0]);
          return;
        }
        setStatus(
          "Active calls checked " +
            new Date().toLocaleTimeString() +
            ". Confirm the building before opening.",
        );
        setCalls(activeCalls);
      } catch {
        if (sequence.current === token)
          setStatus(
            "Could not check active calls. Search by address or open Respond.",
          );
      }
    }
  }
  return (
    <section className="crew-find">
      <div className="crew-buttons">
        {["Active call", "Near me", "Recent"].map((label, i) => {
          const Icon = [Radio, LocateFixed, History][i];
          return (
            <button
              key={label}
              className="sfm-button"
              aria-expanded={mode === label}
              onClick={() => void find(label)}
            >
              <Icon size={18} />
              {label}
            </button>
          );
        })}
      </div>
      {mode && (
        <div className="crew-results">
          {status && <p role="status">{status}</p>}
          {rows.map(({ record, hint }) => {
            const p = record.published || record.working;
            return (
              <button key={record.id} onClick={() => onOpen(record)}>
                <strong>{p.name}</strong> {p.address} ·{" "}
                {record.published ? "Published" : "Draft"} {hint}
              </button>
            );
          })}
          {calls.map((call, index) => {
            const list = addressMatches(records, call.address, call.city);
            return (
              <div key={index}>
                <b>
                  {call.address || "Address unavailable"} {call.city}
                </b>
                {list.length ? (
                  list.map((r) => (
                    <button key={r.id} onClick={() => onOpen(r)}>
                      {r.published?.name} · Open published plan
                    </button>
                  ))
                ) : (
                  <p>No matching published address. Check Respond.</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
