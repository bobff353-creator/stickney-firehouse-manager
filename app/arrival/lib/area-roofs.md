# Stickney roof suggestions

The server reads a fixed public GIS extract. It contains no department names, occupancy information, account IDs, local drafts or approval state. The application joins the typed street address to public points when an editor opens Location. An unconfirmed shape is never part of a plan. The original plan, imported address status and approval history stay in place.

## Public map sources

- [Overture Maps](https://docs.overturemaps.org/attribution/), release 2026-11-18.0, with address points from the National Address Database. Buildings include © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), USGS lidar and Microsoft ML Buildings.
- [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints), United States quadkey 030222231, February 2026, supplements gaps in the first layer.
- These are estimates of building footprints. The dates refer to the releases. Imagery and individual structures can be older. See the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/) for the public building data.

## Updating coverage

Use current public building and address extracts for the area between longitudes -87.812 and -87.735 and latitudes 41.790 and 41.832. The index includes the main corridors for imported addresses, including Harlem, Oak Park, Gunderson, Cicero, Laramie, Pershing, 40th, 41st and 43rd. Every key has one or more points. Each point contains longitude, latitude and a list of distance in meters paired with a building identifier. Each building contains one exterior ring and any interior holes. Coordinates are in longitude, latitude order and closing vertices are implicit.

The initial map uses up to six polygons within 70 m of each address point, extending to 120 m when that search returns none. It omits small structures below 45 square meters, known outbuildings and invalid shapes. Supplemental polygons are used near an uncovered point after checking for overlap. A street reference can help show the area when a number is missing, but it can never preselect a building. Keep the data and attribution together when refreshing this file. Run the roof lookup, geometry, and editor tests before deploying an update.
