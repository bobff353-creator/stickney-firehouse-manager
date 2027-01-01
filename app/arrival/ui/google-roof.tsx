"use client";
import { useEffect, useRef } from "react";
import {
  loadGoogleMaps,
  subscribeGoogleMapFailure,
} from "../../google-field-map";
import { request } from "../lib/client";
import { alignedRoofSpan, roofZoom } from "../lib/roof-camera";
import type { SketchFrame } from "../lib/site-sketch";

export type SatelliteView = { url: string; span: number; requestedSpan: number };

// A display-only base layer. All operational information stays in the existing
// SVG and buttons. Never pass names, outlines or pins to the imagery provider.
export default function GoogleRoof({
  frame,
  visible,
  onView,
}: {
  frame: NonNullable<SketchFrame>;
  visible: boolean;
  onView: (view: SatelliteView | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const {
    center: { lat, lng },
    span,
    aerial: url,
  } = frame;
  useEffect(() => {
    const element = host.current;
    if (!element || !url) return;
    let active = true;
    const abort = new AbortController();
    const listeners: { remove(): void }[] = [];
    let observer: ResizeObserver | undefined;
    // Bounds can alternate between unusable and aligned as Chrome lays out
    // the dialog. Hide an invalid overlay immediately, then wait for stable
    // geometry before revealing it again. Duplicate tile events are harmless.
    let pending: number | undefined;
    let candidate: number | undefined;
    const invalidate = () => {
      window.clearTimeout(pending);
      candidate = undefined;
      onView(null);
    };
    const stop = () => {
      if (!active) return;
      active = false;
      abort.abort();
      window.clearTimeout(timeout);
      observer?.disconnect();
      listeners.forEach((l) => l.remove());
      element.replaceChildren();
      invalidate();
    };
    const timeout = window.setTimeout(stop, 10000);
    const unsubscribe = subscribeGoogleMapFailure(stop);

    async function start() {
      const config = await request<{ configured: boolean; apiKey?: string }>(
        "/api/maps-config",
        { signal: abort.signal },
      );
      if (!active || !config.configured || !config.apiKey) return stop();
      const { maps } = await loadGoogleMaps(config.apiKey);
      if (!active) return;
      const center = { lat, lng };
      const maximum = await new Promise<number>((resolve, reject) => {
        new maps.MaxZoomService().getMaxZoomAtLatLng(center, (r) => {
          if (r.status === "OK" && Number.isFinite(r.zoom)) resolve(r.zoom);
          else reject(new Error("Satellite resolution unavailable"));
        });
      });
      if (!active || !element || !element.clientWidth || !url) return stop();
      const target = () => roofZoom(element.clientWidth, span, maximum);
      const map = new maps.Map(element, {
        center,
        zoom: target(),
        mapTypeId: "satellite",
        renderingType: "RASTER",
        tilt: 0,
        heading: 0,
        isFractionalZoomEnabled: true,
        gestureHandling: "none",
        disableDefaultUI: true,
        keyboardShortcuts: false,
        clickableIcons: false,
        disableDoubleClickZoom: true,
        rotateControl: false,
        fullscreenControl: false,
      });
      let ready = false;
      function sync() {
        if (!active || !ready || !element || !url) return;
        const bounds = map.getBounds();
        if (!bounds || map.getTilt() || map.getHeading()) return invalidate();
        const sw = bounds.getSouthWest(),
          ne = bounds.getNorthEast();
        const size = alignedRoofSpan(
          [lng, lat],
          span,
          element.clientWidth,
          element.clientHeight,
          [sw.lng(), sw.lat()],
          [ne.lng(), ne.lat()],
        );
        if (!size) {
          invalidate();
          // Some devices render raster zoom as an integer. Round outward.
          const zoom = map.getZoom();
          if (zoom !== undefined && zoom > target() + 0.001)
            map.setZoom(Math.floor(target()));
          return;
        }
        if (candidate === size) return;
        invalidate();
        candidate = size;
        pending = window.setTimeout(() => {
          if (!active || candidate !== size) return;
          window.clearTimeout(timeout);
          onView({ url, span: size, requestedSpan: span });
        }, 220);
      }
      listeners.push(
        map.addListener("tilesloaded", () => {
          ready = true;
          sync();
        }),
        map.addListener("bounds_changed", sync),
      );
      let width = element.clientWidth;
      observer = new ResizeObserver(() => {
        if (!active || !element.clientWidth || element.clientWidth === width)
          return;
        width = element.clientWidth;
        invalidate();
        map.setCenter(center);
        map.setZoom(target());
        sync();
      });
      observer.observe(element);
    }
    void start().catch(stop);
    return () => {
      unsubscribe();
      stop();
    };
  }, [lat, lng, span, url, onView]);
  return (
    <div
      ref={host}
      className="crew-google-roof"
      style={{ visibility: visible ? "visible" : "hidden" }}
    />
  );
}
