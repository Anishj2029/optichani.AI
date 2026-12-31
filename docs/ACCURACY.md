# How accurate is OptiChain?

This page measures one thing: how often the root cause engine is right about why a leg is late. All figures come from one
command, and GitHub checks on every pull request that they are still true:

```bash
cd backend
npm run accuracy             # measures and prints. Takes about 15 seconds, needs no database and no internet
npm run accuracy -- write    # also updates this page
```

## In short

- **When OptiChain names a cause, it is usually right, and more often than the carrier.** When the carrier gives a wrong
  cause, OptiChain seldom repeats it.
- **It stays silent on most delays.** It then shows the likeliest cause with its percentage, but does not call it the cause.
- **Positions matter most.** Without them it can hardly name anything.
- **It is weakest on the carrier's own mistakes**, such as late loading. They leave few traces, and the carrier seldom
  admits them.

## How far to trust this

The delays are simulated. Nobody has a list of real delays with their proven causes, so this shows that the engine works
as intended, and not how it would do for a real company. In particular:

- **The same author wrote the engine and the test.** The delays in `accuracy/scenarios.js` use none of the engine's
  numbers. They consist of moving goods, km/h and the carrier's words, and the engine has to work out the rest. But both
  come from the same idea of how transport works.
- **How honest carriers are is a guess.** The gap between OptiChain and the carrier depends on it, so there is a table
  for that below.
- **Each cause is equally common in the test.** In real life they are not.
- **The real storms are real, but there are only 12.** Their weather was read from Open-Meteo on 31 December 2026.

The best next step is to compare the answers with real delays from a carrier.

## What the test changed

The first measurement used another set of 1260 delays. The engine was right in 86% of the causes that it named, and named
one in 27%. Its likeliest cause was right in 57% of all delays, no better than believing the carrier (59%). It showed two
mistakes:

1. **Everyday words were not understood.** "Heavy rain", "Tyre burst" and "waiting for a berth" counted as unknown reasons.
2. **Normal weather was trusted too much.** The tables said that a storm shows in the weather data 90% of the time. For the
   real storms it was 8 of 12. A gust limit for ships, from the Met Office's definition of a gale, makes it 9 of 12, and the
   table now says 75%.

The second one has a price. "The carrier blames a storm, but the skies were clear" used to be enough to name a breakdown.
Now it is not, unless something else points to it as well.

The words were found with the test's own wording, so a carrier with other habits will still use some that are not
understood. Nothing else was changed to fit the simulated delays, although the last tables show what could be: answers from 60% up are
right more often than they say. The engine could name more causes, but only real delays can show whether that is safe.

## Figures

<!-- figures: npm run accuracy -- write -->

### The main result

1800 simulated delays, the same number for each cause and transport mode.

|  | OptiChain | Believing the carrier |
| --- | --- | --- |
| Names a cause in | 32% | 85% |
| **When it names one, it is right in** | **86% (83% to 89%)** | **71% (69% to 74%)** |
| On the delays where OptiChain names one, right in | 86% | 81% |
| Wrong causes named | 79 | 435 |

In brackets: the range in which the true value lies with 95% certainty.

- The likeliest cause on the screen, also when it is not sure enough to name, is right in 64%. Believing the carrier is right in 60% of all delays.
- In 435 of the delays the carrier gave a wrong cause. OptiChain repeated 49 of those (11%).

### By cause

| Real cause | OptiChain names it | names another | names none | The carrier names it |
| --- | --- | --- | --- | --- |
| Bad weather | 55% | 3% | 42% | 91% |
| Breakdown | 21% | 3% | 76% | 50% |
| Customs | 50% | 1% | 49% | 86% |
| Congestion | 24% | 0% | 76% | 89% |
| Carrier's own operations | 12% | 10% | 78% | 46% |
| Something else | 0% | 10% | 90% | – |

"Something else" is never named, so for that row the best answer is none.

### By transport mode

|  | Names a cause in | Right when it does |
| --- | --- | --- |
| Road | 40% | 80% (74% to 85%) |
| Sea | 38% | 91% (87% to 94%) |
| Air | 17% | 89% (81% to 94%) |

### With one part switched off

| Switched off | Names a cause in | Right when it does | Right causes named |
| --- | --- | --- | --- |
| Nothing | 32% | 86% | 488 |
| Weather service | 24% | 87% | 368 |
| Sea service | 33% | 85% | 508 |
| Positions | 9% | 95% | 152 |
| Holiday lists | 30% | 86% | 470 |
| Route service | 34% | 78% | 482 |
| The carrier's reason | 7% | 87% | 110 |
| Fault and traffic messages | 30% | 85% | 467 |

### If carriers are more or less honest

How often a carrier admits its own fault is not known, so the test tries it all.

| Admits its own fault in | OptiChain right when it names a cause | Carrier right |
| --- | --- | --- |
| 0% | 81% | 54% |
| 25% | 84% | 62% |
| 50% | 86% | 71% |
| 75% | 90% | 81% |
| 100% | 93% | 90% |

### Do the percentages mean what they say?

| OptiChain says | Delays | Really right |
| --- | --- | --- |
| 0% to 40% | 269 | 37% (31% to 43%) |
| 40% to 50% | 329 | 45% (39% to 50%) |
| 50% to 60% | 421 | 51% (47% to 56%) |
| 60% to 70% | 201 | 72% (66% to 78%) |
| 70% to 80% | 244 | 93% (89% to 95%) |
| 80% to 90% | 250 | 92% (88% to 95%) |
| 90% to 100% | 86 | 99% (94% to 100%) |

### Real storms

The weather services showed 9 of 12 real cases in which weather held up transport, and gave 1 false alarm on 24 ordinary days.

| What happened | Traffic | Bad weather? | Measured |
| --- | --- | --- | --- |
| [Dubai: record rain floods the airport and its access roads](https://www.khaleejtimes.com/business/aviation/dubai-dxb-temporarily-suspends-operations-flights-may-be-affected-tomorrow) | air | yes | a thunderstorm |
| [Dubai: record rain floods the airport and its access roads](https://www.khaleejtimes.com/business/aviation/dubai-dxb-temporarily-suspends-operations-flights-may-be-affected-tomorrow) | road | yes | rain of 55.7 mm (limit 30) |
| [Chennai: cyclone Michaung closes the airport and floods the roads](https://www.downtoearth.org.in/natural-disasters/chennai-airport-opens-for-traffic-day-after-cyclone-michaung-wrought-havoc-on-metropolis-93196) | air | yes | gusts of 82.8 km/h (limit 75) |
| [Chennai: cyclone Michaung closes the airport and floods the roads](https://www.downtoearth.org.in/natural-disasters/chennai-airport-opens-for-traffic-day-after-cyclone-michaung-wrought-havoc-on-metropolis-93196) | road | yes | gusts of 82.8 km/h (limit 75) and rain of 71.8 mm (limit 30) |
| [Rotterdam: storm Eunice stops work in the port](https://www.maersk.com/news/articles/2022/02/23/storms-in-north-europe) | sea | yes | gusts of 121.7 km/h (limit 80) |
| [Munich: heavy snow closes the airport and blocks streets](https://www.flightradar24.com/blog/aviation-news/airport-news/munich-closure-data-dec-2023/) | air | yes | visibility of 120 m (limit 550) |
| [Munich: heavy snow closes the airport and blocks streets](https://www.flightradar24.com/blog/aviation-news/airport-news/munich-closure-data-dec-2023/) | road | yes | visibility of 120 m (limit 200) |
| [Delhi: dense fog, with zero visibility at the airport](https://www.dawn.com/news/1806068) | air | no | Everything was within the limits |
| [Mundra: cyclone Biparjoy closes the port](https://www.maersk.com/news/articles/2023/06/13/operational-update-on-cyclone-biparjoy) | sea | yes | wind of 63.3 km/h (limit 62) and gusts of 105.8 km/h (limit 80) |
| [Kolkata: cyclone Remal closes the airport for 21 hours](https://www.business-standard.com/india-news/bengal-braced-for-cyclone-remal-with-amphan-lessons-pm-chairs-meeting-124052600578_1.html) | air | no | Everything was within the limits |
| [Dover: storm Ciarán closes the port](https://trans.info/en/storm-cairan-english-channel-369926) | sea | yes | wind of 76.3 km/h (limit 62) and gusts of 140 km/h (limit 80) |
| [Mumbai: over 300 mm of rain in 6 hours floods the roads](https://www.malaymail.com/news/world/2024/07/08/monsoon-rains-inundate-indias-mumbai-bringing-floods-disrupting-transport/143048) | road | no | Everything was within the limits |

<!-- end of figures -->

## How it is measured

1. `scenarios.js` makes a journey with a known cause: a route of the sample shipments, a speed, what went wrong, when the
   carrier reports it and what it says, how often it sends positions, and the weather.
2. `explainOffline` in `pipeline/index.js` turns the messages into evidence, signals and an answer, with the code of the
   running app. A test sends the same delays through the app as well, and compares the answers.
3. `measure.js` compares each answer with the known cause.

"Believing the carrier" means taking its stated reason as the cause. That is generous: any wording counts as understood.
