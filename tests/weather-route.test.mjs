import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("weather route requests two Stickney forecast days in Fahrenheit", async () => {
  const source = await readFile(new URL("../app/lib/weather-source.ts", import.meta.url), "utf8");
  assert.match(source, /forecast_days: "2"/);
  assert.match(source, /temperature_unit: "fahrenheit"/);
  assert.equal(source.includes('timezone: "America/Chicago"'), true);
  assert.match(source, /hourly: "weather_code,temperature_2m,precipitation_probability,wind_speed_10m"/);
  assert.match(source, /forecastHourly/);
  assert.match(source, /nextFourHours/);
  assert.equal(source.includes('latitude: "41.8189"'), true);
  assert.equal(source.includes("https://api.weather.gov/points/41.8189,-87.7734"), true);
  assert.equal(source.includes("https://forecast.weather.gov/MapClick.php?lat=41.8189&lon=-87.7734"), true);
});

test("operations board cycles title, today, next four hours, and tomorrow", async () => {
  const source = await readFile(new URL("../app/operations-board.tsx", import.meta.url), "utf8");
  assert.equal(source.includes('["title", "today", "hourly", "tomorrow"]'), true);
  assert.match(source, /Today’s .*forecastPlace.* weather/);
  assert.match(source, /Next 4 hours/);
  assert.match(source, /.*forecastPlace.* hourly outlook/);
  assert.match(source, /Tomorrow’s .*forecastPlace.* weather/);
});
