# Detour

Pick how long you've got and the app sends you to a place nearby with a past, or a piece of street art. You don't find out what it is until you get there.

Live site: https://harrisonspurs.github.io/Hidden-History/

## How to run it

There's nothing to install or build. It's plain HTML, CSS and JavaScript.

1. Download or clone this repo.
2. Open the folder in VS Code and run `index.html` with the Live Server extension.
3. Allow location when the browser asks.

Location only works on `localhost` or `https`, so opening the file directly (double-clicking it) won't work. To test the arrival screen without walking, add `?test` to the end of the address.

## How to deploy it

Upload the files to any static web host that uses `https` (for example GitHub Pages or AWS Amplify). `index.html` needs to be at the top level.

## Files

- `index.html` - the screens
- `style.css` - the styling
- `script.js` - finding places, the map, the route, clues and saved finds
- `places.js` - backup places for when there's no connection, and the place types

## Data and libraries

- Places, stories and photos: Wikipedia and Wikidata
- Public art (murals, graffiti, statues): OpenStreetMap through the Overpass API
- "Going somewhere?" search: OpenStreetMap Nominatim
- Map: MapLibre GL JS with OpenFreeMap / OpenStreetMap data
- Walking and bike routes: OSRM route service at routing.openstreetmap.de

Sources for adapted code are referenced in the comments.
