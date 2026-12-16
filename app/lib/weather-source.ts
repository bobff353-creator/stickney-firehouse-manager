import 'server-only';
// Scheduler-only retrieval. The public weather route never imports this file.
const forecastUrl = new URL("https://api.open-meteo.com/v1/forecast");
// Same Stickney overview point as Respond, closures and NWS alert filtering.
const detailUrl = "https://forecast.weather.gov/MapClick.php?lat=41.8189&lon=-87.7734";
forecastUrl.search = new URLSearchParams({
  latitude: "41.8189",
  longitude: "-87.7734",
  daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_gusts_10m_max",
  hourly: "weather_code,temperature_2m,precipitation_probability,wind_speed_10m",
  temperature_unit: "fahrenheit",
  wind_speed_unit: "mph",
  precipitation_unit: "inch",
  timezone: "America/Chicago",
  timeformat: "unixtime",
  forecast_days: "2",
}).toString();

function reading(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error("Missing weather reading");
  return value;
}
function highest(values: (number | undefined | null)[]) {
  const available = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return available.length ? Math.max(...available) : null;
}
function condition(code: number) {
  if (code === 0) return "Clear";
  if ([1, 2].includes(code)) return "Partly cloudy";
  if (code === 3) return "Cloudy";
  if ([45, 48].includes(code)) return "Fog";
  if (code >= 51 && code <= 57) return "Drizzle";
  if (code >= 61 && code <= 67) return "Rain";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return "Rain showers";
  if (code >= 85 && code <= 86) return "Snow showers";
  if (code >= 95) return "Thunderstorms";
  return "Mixed conditions";
}

type ForecastDay = { date: string; condition: string; high: number | null; low: number | null; precipitationChance: number | null; windGust: number | null };
type ForecastHour = { time: string; condition: string; temperature: number; precipitationChance: number | null; windSpeed: number | null };
type ForecastBundle = { days: ForecastDay[]; hours: ForecastHour[] };

function nextFourHours<T extends { time: string }>(periods: T[]) {
  const now = Date.now();
  const future = periods.filter((period) => new Date(period.time).getTime() >= now);
  if (future.length < 4) throw Error("Incomplete hourly outlook");
  return future.slice(0, 4);
}

async function openMeteoForecast(): Promise<ForecastBundle> {
  const response = await fetch(forecastUrl, {
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    });
  if (!response.ok) throw new Error("Open-Meteo unavailable");
  const payload = await response.json() as {
      daily?: {
        time?: number[];
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
        wind_gusts_10m_max?: number[];
      };
      hourly?: {
        time?: number[];
        weather_code?: number[];
        temperature_2m?: number[];
        precipitation_probability?: number[];
        wind_speed_10m?: number[];
      };
    };
  const daily = payload.daily;
  if (!daily?.time || daily.time.length < 2) throw new Error("Incomplete Open-Meteo forecast");
  // Absolute hours retain the two distinct 1 AM periods when DST ends.
  const chicago = new Intl.DateTimeFormat("en-CA", { timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit" });
  const days = daily.time.slice(0, 2).map((day, index) => ({
      date: chicago.format(new Date(reading(day) * 1000)),
      condition: condition(reading(daily.weather_code?.[index])),
      high: Math.round(reading(daily.temperature_2m_max?.[index])),
      low: Math.round(reading(daily.temperature_2m_min?.[index])),
      precipitationChance: Math.round(reading(daily.precipitation_probability_max?.[index])),
      windGust: Math.round(reading(daily.wind_gusts_10m_max?.[index])),
  }));
  const hourly = payload.hourly;
  if (!hourly?.time?.length) throw new Error("Incomplete Open-Meteo hourly forecast");
  const hours = nextFourHours(hourly.time.map((time, index) => ({
    time: new Date(reading(time) * 1000).toISOString(),
    condition: condition(reading(hourly.weather_code?.[index])),
    temperature: Math.round(reading(hourly.temperature_2m?.[index])),
    precipitationChance: Math.round(reading(hourly.precipitation_probability?.[index])),
    windSpeed: Math.round(reading(hourly.wind_speed_10m?.[index])),
  })));
  return { days, hours };
}

async function nationalWeatherServiceForecast(): Promise<ForecastBundle> {
  const headers = { "user-agent": "Stickney Station Display (stickney-firehouse-manager.vercel.app)", accept: "application/geo+json" };
  const pointsResponse = await fetch("https://api.weather.gov/points/41.8189,-87.7734", {
    headers,
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  });
  if (!pointsResponse.ok) throw new Error("NWS location lookup unavailable");
  const points = await pointsResponse.json() as { properties?: { forecast?: string; forecastHourly?: string } };
  const endpoint = points.properties?.forecast;
  const hourlyEndpoint = points.properties?.forecastHourly;
  if (!endpoint?.startsWith("https://api.weather.gov/") || !hourlyEndpoint?.startsWith("https://api.weather.gov/")) throw new Error("Invalid NWS forecast endpoint");
  const nwsOptions = {
    headers,
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  } satisfies RequestInit;
  const [forecastResponse, hourlyResponse] = await Promise.all([fetch(endpoint, nwsOptions), fetch(hourlyEndpoint, nwsOptions)]);
  if (!forecastResponse.ok || !hourlyResponse.ok) throw new Error("NWS forecast unavailable");
  const forecast = await forecastResponse.json() as {
    properties?: {
      periods?: Array<{
        startTime: string;
        isDaytime: boolean;
        temperature: number;
        temperatureUnit: string;
        shortForecast: string;
        probabilityOfPrecipitation?: { value?: number | null };
        windSpeed?: string;
      }>;
    };
  };
  const hourlyForecast = await hourlyResponse.json() as typeof forecast;
  const grouped = new Map<string, NonNullable<NonNullable<typeof forecast.properties>["periods"]>>();
  for (const period of forecast.properties?.periods ?? []) {
    if (period.temperatureUnit !== 'F' || !Number.isFinite(period.temperature) || !Number.isFinite(Date.parse(period.startTime))) throw Error("Invalid NWS forecast");
    const date = period.startTime.slice(0, 10);
    grouped.set(date, [...(grouped.get(date) ?? []), period]);
  }
  const days = [...grouped.entries()].slice(0, 2).map(([date, periods]) => {
    const daytime = periods.find((period) => period.isDaytime);
    const nighttime = periods.find((period) => !period.isDaytime);

    const precipitationChance = highest(periods.map(period => period.probabilityOfPrecipitation?.value));
    const windGust = highest(periods.flatMap(period => period.windSpeed?.match(/\d+/g)?.map(Number) ?? []));
    return {
      date,
      condition: daytime?.shortForecast ?? nighttime?.shortForecast ?? "Forecast available",
      high: daytime?.temperature ?? null,
      low: nighttime?.temperature ?? null,
      precipitationChance,
      windGust,
    };
  });
  if (days.length < 2) throw new Error("Incomplete NWS forecast");
  const hours = nextFourHours((hourlyForecast.properties?.periods ?? []).map((period) => ({
    time: period.startTime,
    condition: period.shortForecast,
    temperature: reading(period.temperatureUnit === 'F' ? period.temperature : undefined),
    precipitationChance: period.probabilityOfPrecipitation?.value ?? null,
    windSpeed: highest(period.windSpeed?.match(/\d+/g)?.map(Number) ?? []),
  })));
  if (hours.length < 4) throw new Error("Incomplete NWS hourly forecast");
  return { days, hours };
}

export async function loadWeather() {
    let forecast: ForecastBundle;
    let source: string;
    try {
      forecast = await nationalWeatherServiceForecast();
      source = "National Weather Service";
    } catch {
      forecast = await openMeteoForecast();
      source = "Open-Meteo backup";
    }
    return { location: "Stickney, IL", ...forecast, source, detailUrl };
}
