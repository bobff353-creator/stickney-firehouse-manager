"use client";
import { lazy, Suspense, useState } from "react";
const Brief = lazy(() => import("./published-brief"));
export default function PublishedButton({
  id,
  label = "Approved preplan",
}: {
  id: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="crew-published-button"
        style={{ minHeight: 44 }}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {open && (
        <Suspense fallback={<span role="status">Opening preplan…</span>}>
          <Brief key={id} id={id} close={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
