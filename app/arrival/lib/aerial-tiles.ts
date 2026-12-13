import { mapBounds } from "./footprint.ts";

// Fixed north-up Web Mercator tile grid. Limit the fallback to zoom 19 so a
// roof stays visible where closer zooms return placeholder imagery.
export function aerialTiles(lng: number, lat: number, span: number) {
  const [west, south, east, north] = mapBounds(lng, lat, span);
  const world = 2 * Math.PI * 6378137;
  const zoom = Math.min(19, Math.floor(Math.log2((world * 4) / span)));
  const size = world / 2 ** zoom;
  const unit = 1000 / span;
  const tiles = [];
  for (
    let y = Math.floor((world / 2 - north) / size);
    y < (world / 2 - south) / size;
    y++
  ) {
    for (
      let x = Math.floor((west + world / 2) / size);
      x < (east + world / 2) / size;
      x++
    ) {
      tiles.push({
        href:
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/" +
          zoom +
          "/" +
          y +
          "/" +
          x,
        x: (x * size - world / 2 - west) * unit,
        y: (north - world / 2 + y * size) * unit,
        size: size * unit,
      });
    }
  }
  return tiles;
}
