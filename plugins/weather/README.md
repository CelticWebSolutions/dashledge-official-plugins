# Weather

Current conditions, the next 24 hours and the next 7 days from [Open-Meteo](https://open-meteo.com), for a place each placement chooses. Open-Meteo needs no account or key. This is Dashledge's Weather widget, moved out of the app into a plugin you install when you want it.

## What it shows

- **Now:** the place, an icon and the temperature, the conditions, feels-like, and today's low and high with where it is now. The background is a sky for the current conditions, by day or night, with falling rain or snow, stars, or lightning on top.
- **Next 24 hours:** a temperature curve with icons, labelled hours and the chance of rain as bars.
- **Instruments:** sunset (or sunrise) on an arc, wind on a compass with gusts, humidity, and the UV index.
- **7-day forecast:** each day's icon, chance of rain, and range on a shared scale, with now marked on today.
- **Sizes:** the full Edge shows everything. A wide tile shows the reading beside the curve, with the instruments when there's room. A column shows the reading over the week. A short band shows the reading beside a 12-hour curve. The smallest show just the reading.
- **States:** no location chosen (with **Choose a location**), finding the place, a place Open-Meteo doesn't know (with **Change location**), a first load that failed (with **Try again**), and a forecast that couldn't refresh for 30 minutes ("Updated 40 min ago · Couldn't refresh", with **Try again**). If Dashledge reports the connector stopped, the view says so.

The sky, temperature and condition colours are data colours, so they stay the same in every theme. The sky is always dark, so the text stays light in Dashledge's light theme too. In the dark theme it takes your text colour, and the highlight and buttons take your accent in both. Rain, snow and stars stop moving when the Mac asks for reduced motion.

## Settings (per placement)

- **Location:** a city such as `Chicago`, `Portland, OR` or `Paris, France`, or coordinates such as `41.88, -87.63`. On the Edge it's typed on the touch keyboard. What follows a comma narrows the search: a US state's name or abbreviation, a region or a country.
- **Temperature:** Fahrenheit or Celsius. Wind follows it, in mph or km/h.
- **Show:** **Automatic for the space**, or always the **Next 24 hours**, the **Next 7 days**, or **Just now**. The full Edge shows everything on Automatic. Smaller placements pick what fits, or what you choose here.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://geocoding-api.open-meteo.com` | Finds the place each placement names. |
| Connector host `https://api.open-meteo.com` | Reads the forecast for that place. Open-Meteo needs no account or key. |
| `settings` | Each placement keeps its own location, units and what to show. |
| `ui` | Dashledge's theme and scale for the view. |

It needs no connection. One connector serves every placement: each view asks for its location with the `watch` command while it's on screen. Two placements showing the same place share one forecast. Forecasts refresh every 10 minutes. Places nobody has asked about for 15 minutes are dropped, and at most 32 are kept. The last good forecast for each place is stored, so a restart shows it at once.

## Moving from the bundled widget

Dashledge's built-in Weather widget is retiring in favour of this plugin. When you update Dashledge, your Weather sections say Weather moved, and open its Plugin Directory page. Once you install it, every Weather placement keeps its **Location**, **Temperature** and **Show** settings and its colours. Weather never had a connection or a credential, so there's nothing else to move.

## Credits

Weather data by [Open-Meteo](https://open-meteo.com), under [CC BY 4.0](https://open-meteo.com/en/licence). The icons are drawn for Dashledge.

## Changes

- **1.0.0:** First release as a plugin. It's the bundled Weather widget, with the same look, settings and sizes, now fetching from Open-Meteo through a connector. The sky behind the falling rain, snow and stars is now a still image painted once per change, not CSS gradients. The text stays readable in the light theme, and a forecast that couldn't refresh offers **Try again**.
