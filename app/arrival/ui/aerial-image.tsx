"use client";
import { useEffect, useRef, useState } from "react";
import { aerialTiles } from "../lib/aerial-tiles";

export const esriCredit =
  "Esri World Imagery · Vantor, Earthstar Geographics, GIS User Community";
export type AerialSource = "county" | "esri";

// Key by the view URL so late image events cannot approve a different view.
export default function AerialImage({
  url,
  onReady,
  onFailure,
}: {
  url: string;
  onReady: (source: AerialSource) => void;
  onFailure: () => void;
}) {
  const [backup, setBackup] = useState(false);
  const loaded = useRef(new Set<string>());
  const done = useRef(false);
  useEffect(() => {
    if (backup) return;
    const timer = window.setTimeout(() => {
      if (!done.current) setBackup(true);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [backup]);
  if (!backup)
    return (
      <image
        href={url}
        width="1000"
        height="700"
        onLoad={() => {
          done.current = true;
          onReady("county");
        }}
        onError={() => setBackup(true)}
      />
    );
  const query = new URLSearchParams(url.split("?")[1]);
  const tiles = aerialTiles(
    Number(query.get("lng")),
    Number(query.get("lat")),
    Number(query.get("span")),
  );
  return (
    <g>
      {tiles.map((tile) => (
        <image
          key={tile.href}
          href={tile.href}
          width={tile.size}
          height={tile.size}
          x={tile.x}
          y={tile.y}
          onLoad={() => {
            loaded.current.add(tile.href);
            if (!done.current && loaded.current.size === tiles.length) {
              done.current = true;
              onReady("esri");
            }
          }}
          onError={() => {
            if (!done.current) {
              done.current = true;
              onFailure();
            }
          }}
        />
      ))}
    </g>
  );
}
