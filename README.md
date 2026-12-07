# Detour

Pick how long you've got and the app sends you to a place nearby with a past, or a piece of street art. You don't find out what it is until you get there.

Live site (AWS Amplify): https://detour.amplify.app

Also on GitHub Pages: https://harrisonspurs.github.io/Hidden-History/

## Testing it without walking

Use this link: https://detour.amplify.app/?test

Adding `?test` to the end of the address shows a "Test: arrive now" button on the map screen. Press Go, then press that button to skip straight to "You found it" and the story, without walking there. If your location is turned off, press "Use Manchester instead" to try it from Manchester city centre.

## How to run it

There's nothing to install or build. It's plain HTML, CSS and JavaScript.

1. Download or clone this repo.
2. Open the folder in VS Code and run `index.html` with the Live Server extension.
3. Allow location when the browser asks.

Location only works on `localhost` or `https`, so opening the file directly (double-clicking it) won't work. Add `?test` to the end of the local address too to get the test button.

## How to deploy it

It needs `https`, because phones only share your location with secure sites. Both live versions update by themselves when `main` changes on GitHub.

**AWS Amplify (how the main live site is set up)**

1. In the AWS console open Amplify and choose Create app, then GitHub.
2. Let Amplify see this repo and pick the `main` branch.
3. Build settings: no install command, build command `echo "no build step"`, output directory `.` (there's nothing to build).
4. Create and deploy. Amplify gives you an `https` link and redeploys on every push.

**GitHub Pages**

Repo Settings, Pages, deploy from the `main` branch, root folder.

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
