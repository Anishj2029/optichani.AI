// Twelve real cases in which bad weather held up transport, and the same places 30 days before and after.
// They show how often the weather service sees a storm that everyone on the ground saw.
//
// The events and their hours were taken from news and port reports before the weather was looked up. The
// weather is that of the 7 hours up to the event, from the services that the app uses (Open-Meteo.com,
// CC BY 4.0), read on 31 December 2026. `modes` says whose traffic was held up.
const EVENTS = [
  {
    place: "Dubai", at: "2024-04-16T12:00Z", modes: ["air", "road"], what: "Record rain floods the airport and its access roads",
    source: "https://www.khaleejtimes.com/business/aviation/dubai-dxb-temporarily-suspends-operations-flights-may-be-affected-tomorrow",
    event: { wind: [15.2, 17.8, 10, 13.1, 19, 21.5, 26], gust: [46.1, 49, 44.6, 41, 47.5, 49.7, 47.9], rain: [2, 4.3, 8.9, 14.4, 11.1, 8, 7], visibility: [5040, 4380, 3340, 4980, 23400, 23360, 11420], code: [80, 95, 96, 96, 95, 95, 95] },
    before: { wind: [10.8, 11, 11.3, 12.1, 12, 11, 12.3], gust: [16.6, 23.4, 24.1, 25.6, 25.9, 25.6, 23.4], rain: 0, visibility: 24140, code: [1, 0, 1, 1, 2, 2, 2] },
    after: { wind: [14.8, 14.4, 12.6, 14.4, 17.2, 16.8, 18.4], gust: [33.1, 33.1, 30.2, 31, 36, 36, 36.4], rain: 0, visibility: 24140, code: 0 },
  },
  {
    place: "Chennai", at: "2023-12-04T06:00Z", modes: ["air", "road"], what: "Cyclone Michaung closes the airport and floods the roads",
    source: "https://www.downtoearth.org.in/natural-disasters/chennai-airport-opens-for-traffic-day-after-cyclone-michaung-wrought-havoc-on-metropolis-93196",
    event: { wind: [29.4, 42.3, 42.2, 40.8, 45, 39.9, 40], gust: [56.9, 79.2, 82.8, 77.8, 82.1, 80.6, 73.1], rain: [3.4, 6.5, 11.5, 14.5, 14.4, 12.1, 9.4], visibility: [8820, 3360, 2340, 4200, 1400, 1080, 1880], code: [63, 63, 65, 65, 65, 65, 65] },
    before: { wind: [3.9, 3.6, 8.2, 7.6, 5.6, 5.6, 10.1], gust: [11.9, 7.2, 20.9, 16.9, 18.4, 17.3, 23], rain: [0.1, 2, 0.3, 0.2, 0.1, 0.4, 0.8], visibility: [7020, 24140, 24140, 7680, 4540, 15960, 24140], code: [51, 61, 51, 51, 51, 51, 53] },
    after: { wind: [8.6, 4.8, 7.7, 6.1, 14.1, 14.9, 14.7], gust: [10.8, 7.9, 14.4, 14, 28.1, 31, 31.3], rain: [0, 0, 0, 0, 0, 0, 0.1], visibility: 24140, code: [0, 1, 2, 3, 3, 3, 51] },
  },
  {
    place: "Rotterdam", at: "2022-02-18T16:00Z", modes: ["sea"], what: "Storm Eunice stops work in the port",
    source: "https://www.maersk.com/news/articles/2022/02/23/storms-in-north-europe",
    event: { wind: [39.3, 41.8, 49.6, 48.8, 51.7, 60.1, 57.7], gust: [69.5, 80.3, 91.8, 98.6, 92.2, 121.7, 118.8], rain: [1.6, 1.1, 0.9, 0.2, 0, 0.1, 0.1], visibility: null, code: [61, 55, 53, 51, 1, 51, 51], waves: [1.4, 1.56, 1.7, 1.82, 1.92, 2.04, 2.24], swell: [0.28, 0.26, 0.22, 0.2, 0.16, 0.14, 0.14] },
    before: { wind: [15.3, 19.6, 22.2, 27.5, 24.6, 23, 25.2], gust: [31.3, 34.6, 43.2, 47.9, 51.1, 43.9, 43.9], rain: [0, 0, 0, 0, 0, 0.1, 0.1], visibility: null, code: [3, 3, 3, 3, 3, 51, 51], waves: [0.54, 0.6, 0.66, 0.7, 0.74, 0.78, 0.8], swell: [0.24, 0.26, 0.28, 0.3, 0.32, 0.34, 0.4] },
    after: { wind: [18.4, 14.5, 14.3, 9.5, 3.4, 5.6, 11.1], gust: [37.1, 34.2, 28.8, 26.6, 19.4, 22.3, 29.5], rain: [0.5, 0.8, 0.2, 0, 0, 0, 2.2], snow: [0.21, 0.28, 0, 0, 0, 0, 0.63], visibility: null, code: [73, 73, 51, 3, 2, 3, 73], waves: [0.26, 0.24, 0.2, 0.18, 0.16, 0.14, 0.14], swell: [0.16, 0.16, 0.14, 0.12, 0.12, 0.1, 0.08] },
  },
  {
    place: "Munich", at: "2023-12-02T09:00Z", modes: ["air", "road"], what: "Heavy snow closes the airport and blocks streets",
    source: "https://www.flightradar24.com/blog/aviation-news/airport-news/munich-closure-data-dec-2023/",
    event: { wind: [10.3, 9.8, 10.1, 10, 9.8, 11.8, 13.9], gust: [21.2, 16.2, 15.5, 16.9, 17.6, 18, 20.9], rain: [1.2, 0.8, 1.2, 1.2, 0.8, 0.7, 0.6], snow: [0.84, 0.56, 0.77, 0.84, 0.56, 0.49, 0.42], visibility: [120, 160, 180, 140, 120, 140, 120], code: [73, 71, 73, 73, 71, 71, 71] },
    before: { wind: [2.6, 4, 7.6, 9.4, 14.4, 10.6, 8], gust: [7.2, 10.1, 11.9, 16.2, 22.3, 22.3, 18.4], rain: 0, visibility: 24140, code: [45, 45, 3, 3, 3, 3, 3] },
    after: { wind: [14, 15.4, 16.6, 16.7, 20.8, 18.4, 23.3], gust: [22.7, 25.6, 25.9, 28.4, 32.8, 32.4, 37.1], rain: [0, 0, 0.1, 0, 0, 0, 0], visibility: 24140, code: [0, 2, 80, 3, 1, 0, 1] },
  },
  {
    place: "Delhi", at: "2024-01-14T03:00Z", modes: ["air"], what: "Dense fog, with zero visibility at the airport",
    source: "https://www.dawn.com/news/1806068",
    event: { wind: [4.1, 3.1, 3.3, 5.1, 4.4, 3.9, 4.4], gust: [5, 6.1, 7.9, 10.4, 10.8, 11.2, 11.9], rain: 0, visibility: 24140, code: [0, 3, 3, 3, 3, 3, 3] },
    before: { wind: [7.1, 6.8, 7.4, 7.3, 7.2, 6.4, 6.1], gust: [11.9, 7.9, 8.3, 8.6, 8.6, 9.4, 11.5], rain: 0, visibility: 24140, code: [2, 3, 1, 2, 1, 1, 1] },
    after: { wind: [10.5, 10.2, 8.2, 8.6, 7, 5.7, 1.1], gust: [11.5, 11.9, 11.5, 10.1, 11.2, 7.6, 6.5], rain: 0, visibility: 24140, code: [1, 1, 1, 3, 3, 2, 3] },
  },
  {
    place: "Mundra", at: "2023-06-15T17:00Z", modes: ["sea"], what: "Cyclone Biparjoy closes the port",
    source: "https://www.maersk.com/news/articles/2023/06/13/operational-update-on-cyclone-biparjoy",
    event: { wind: [51.6, 59.5, 61.3, 63.2, 63.3, 55.6, 58.5], gust: [93.6, 91.4, 101.5, 102.6, 105.8, 103, 95.4], rain: [3.1, 2.7, 0.8, 0.9, 1.4, 1.3, 2.6], visibility: [18620, 23200, 24140, 23360, 24140, 4600, 11200], code: [63, 63, 53, 53, 61, 61, 63], waves: [2.12, 2.32, 2.44, 2.54, 2.66, 2.78, 2.88], swell: [0.28, 0.26, 0.26, 0.26, 0.26, 0.3, 0.36] },
    before: { wind: [33.6, 28.7, 28.8, 27.9, 27.7, 25.5, 23.5], gust: [58.3, 58, 49.7, 48.6, 45.7, 44.6, 41], rain: 0, visibility: 24140, code: [0, 0, 0, 0, 0, 1, 1], waves: [0.76, 0.76, 0.74, 0.72, 0.7, 0.78, 0.84], swell: [0.12, 0.12, 0.12, 0.12, 0.12, 0.12, 0.14] },
    after: { wind: [28.7, 27.8, 26.9, 23.9, 22.7, 22.1, 22.1], gust: [49.7, 48.6, 46.4, 43.9, 38.2, 36.4, 36], rain: 0, visibility: 24140, code: [3, 3, 3, 3, 2, 3, 3], waves: [1.24, 1.5, 1.44, 1.4, 1.34, 1.2, 1.04], swell: [0.24, 0.32, 0.28, 0.24, 0.2, 0.22, 0.22] },
  },
  {
    place: "Kolkata", at: "2024-05-26T18:00Z", modes: ["air"], what: "Cyclone Remal closes the airport for 21 hours",
    source: "https://www.business-standard.com/india-news/bengal-braced-for-cyclone-remal-with-amphan-lessons-pm-chairs-meeting-124052600578_1.html",
    event: { wind: [41.2, 32, 34.9, 35.9, 31.8, 33.9, 37.5], gust: [74.2, 64.4, 62.6, 62.6, 63.4, 60.5, 67], rain: [5.4, 2.9, 1.1, 0.4, 0.6, 2.4, 8.1], visibility: [24140, 3540, 22240, 24140, 24140, 2820, 1920], code: [63, 63, 55, 51, 53, 61, 65] },
    before: { wind: [18.8, 15.2, 15.2, 17.6, 18.4, 18.1, 16.1], gust: [33.5, 25.6, 26.3, 30.6, 31.7, 31.7, 31], rain: 0, visibility: 24140, code: 0 },
    after: { wind: [9.2, 8.2, 14.5, 15.2, 11.2, 10, 9], gust: [22.7, 12.6, 24.1, 26.6, 25.9, 19.1, 17.3], rain: 0, visibility: 24140, code: 3 },
  },
  {
    place: "Dover", at: "2023-11-02T08:00Z", modes: ["sea"], what: "Storm Ciarán closes the port",
    source: "https://trans.info/en/storm-cairan-english-channel-369926",
    event: { wind: [60.5, 59.8, 60.8, 58, 59.4, 69.5, 76.3], gust: [110.9, 110.2, 111.6, 105.8, 109.1, 127.4, 140], rain: [1, 1, 0.8, 0.1, 1.5, 1.5, 0.4], visibility: [24000, 4320, 36440, 3920, 5340, 4440, 6580], code: [55, 55, 53, 51, 61, 61, 51], waves: [2.66, 2.84, 2.94, 3.06, 3.16, 3.24, 3.34], swell: [0.76, 0.58, 0.44, 0.32, 0.18, 0.2, 0.22] },
    before: { wind: [28.1, 23.8, 19.1, 23.4, 23.8, 21.6, 17.6], gust: [52.2, 44.6, 36.4, 43.9, 45, 41, 34.2], rain: 0, visibility: [14260, 12260, 12580, 9640, 7380, 7140, 7820], code: [3, 3, 3, 3, 3, 3, 2], waves: [0.94, 0.98, 0.92, 0.88, 0.82, 0.78, 0.76], swell: [0.52, 0.62, 0.64, 0.66, 0.68, 0.62, 0.58] },
    after: { wind: [14.4, 9.4, 14, 17.6, 20.9, 21.2, 20.2], gust: [26.6, 17.6, 26.3, 32.4, 37.8, 38.9, 36.7], rain: [0, 0.7, 0.1, 0, 0, 0, 0], snow: [0, 0.28, 0, 0, 0, 0, 0], visibility: [360, 260, 1220, 1160, 1500, 1260, 1440], code: [45, 73, 51, 3, 3, 3, 3], waves: [0.42, 0.38, 0.38, 0.38, 0.38, 0.38, 0.4], swell: [0.42, 0.38, 0.36, 0.36, 0.34, 0.32, 0.32] },
  },
  {
    place: "Mumbai", at: "2024-07-08T02:00Z", modes: ["road"], what: "Over 300 mm of rain in 6 hours floods the roads",
    source: "https://www.malaymail.com/news/world/2024/07/08/monsoon-rains-inundate-indias-mumbai-bringing-floods-disrupting-transport/143048",
    event: { wind: [14.4, 14.9, 12, 17.2, 13.3, 9.6, 9.3], gust: [25.6, 25.9, 25.2, 28.4, 31, 22, 19.1], rain: [0.5, 0.2, 0.6, 0.2, 0.2, 0.2, 0.4], visibility: [23140, 14460, 19240, 12380, 24140, 21620, 8640], code: [53, 51, 53, 51, 51, 51, 51] },
    before: { wind: [5.2, 7.2, 4.7, 4.1, 4.2, 8.7, 14.1], gust: [13.7, 12.6, 12.2, 8.6, 9.7, 15.5, 29.9], rain: [0.1, 0.7, 0, 0, 0, 2.1, 3.2], visibility: [24140, 24140, 17840, 17220, 3460, 18320, 14680], code: [51, 53, 3, 2, 3, 61, 63] },
    after: { wind: [14.8, 15.8, 15.5, 14.5, 14, 13.7, 16.3], gust: [24.8, 27.7, 26.6, 27.4, 27.7, 27.7, 27], rain: [0.3, 0.2, 0.2, 0.5, 0.7, 0.9, 0.2], visibility: [19860, 23300, 24040, 24140, 20480, 10720, 9560], code: [51, 51, 51, 53, 53, 53, 51] },
  },
];

// A single value stands for 7 equal hours
const hours = (v = 0) => (Array.isArray(v) ? v : Array(7).fill(v));
const answerOf = (d) => ({
  weather: { hourly: { wind_speed_10m: d.wind, wind_gusts_10m: d.gust, precipitation: hours(d.rain), snowfall: hours(d.snow), visibility: hours(d.visibility), weather_code: hours(d.code) } },
  sea: d.waves && { hourly: { wave_height: d.waves, swell_wave_height: d.swell } },
});

// One case for each mode that was held up, in the shape in which the services answer
const casesOf = (which) => EVENTS.flatMap((e) => e.modes.map((mode) => ({ place: e.place, what: e.what, source: e.source, mode, ...answerOf(e[which]) })));

module.exports = { storms: casesOf("event"), ordinaryDays: [...casesOf("before"), ...casesOf("after")] };
