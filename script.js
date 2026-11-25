const speeds = {
  walking: 80,   // metres per minute
  cycling: 250,
  transit: 300
};

const arriveDistance = 50;
const rerouteDistance = 100;
const demoLocation = { lat: 53.4780, lng: -2.2430 };

const mapTilt = 55;              // degrees, like looking down the street
const signalTimeout = 20000;     // no GPS for this long (ms) = "No signal"
const lastClueDistance = 150;    // 2nd clue unlocks this close (metres)

const routeServers = {
  walking: "https://routing.openstreetmap.de/routed-foot/route/v1/driving/",
  cycling: "https://routing.openstreetmap.de/routed-bike/route/v1/driving/"
};

// words that make a wikipedia page sound historic.
// no "theatre", "gallery", "pub" etc on their own cos loads of those are brand new -
// the old ones still get in through "listed", "former" or a year
const historicWords = [
  "listed", "historic", "historical", "heritage", "former", "century",
  "church", "chapel", "cathedral", "abbey", "priory", "manor", "castle",
  "memorial", "monument", "statue", "sculpture", "cenotaph",
  "mill", "warehouse", "canal", "viaduct", "barracks",
  "fort", "ruin", "ruins", "cemetery", "demolished"
];

// stuff that matches above but is boring (or isn't a place)
const boringWords = [
  "tram stop", "under construction", "electoral ward", "retail park",
  "stadium", "radio station", "diocese", "nickname", "cancelled", "proposed",
  "redevelopment", "high-rise", "office building", "nightclub"
];

// a year before 1960 in the description, like "1819 massacre" or "(1930–2017)"
const oldYear = /\b(1[0-8]\d\d|19[0-5]\d)\b/;

const oldPictureWords = [
  "engraving", "painting", "drawing", "sketch", "illustration", "print",
  "postcard", "lithograph", "etching", "watercolour", "photograph", "photographed"
];

let mode = "walking";
let minutes = 30;
let theme = "anything";

let user = null;
let target = null;
let nearbyPlaces = [];
let skipped = [];
let searchFailed = false;
let pickProblem = "";
let tripMetres = 0;
let showingWiki = "";

let map = null;
let mapReady = null;      // promise that finishes when the map's loaded
let userMarker = null;
let beaconMarker = null;
let routeFor = null;
let routeFrom = null;
let routePoints = [];     // the route as [lng, lat] points
let routeProgress = 0;    // how far along routePoints you've got
let following = true;
let watchId = null;

let compassHeading = null;
let lastTurn = 0;
let lastFix = 0;
let signalTimer = null;
let wakeLock = null;
let clues = [];

let findsMap = null;
let findsMarkers = [];

const homeScreen = document.getElementById("home-screen");
const huntScreen = document.getElementById("hunt-screen");
const storyScreen = document.getElementById("story-screen");
const findsScreen = document.getElementById("finds-screen");

const goButton = document.getElementById("go-button");
const statusBox = document.getElementById("status");
const statusText = document.getElementById("status-text");
const demoButton = document.getElementById("demo-button");


// haversine formula - distance between 2 points in metres
// (earth's round so you can't just do a straight line)
function getDistance(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function niceDistance(metres) {
  if (metres < 1000) {
    return Math.round(metres / 10) * 10 + " m";
  }
  return (metres / 1000).toFixed(1) + " km";
}

function dayString(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return date.getFullYear() + "-" + month + "-" + day;
}

function niceDate(dayText) {
  const date = new Date(dayText + "T12:00");
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

// \b = whole words only, so "inn" doesn't match "dinner"
function hasAnyWord(text, words) {
  text = text.toLowerCase();
  return words.some(word => new RegExp("\\b" + word + "\\b").test(text));
}

function showScreen(screen) {
  homeScreen.hidden = true;
  huntScreen.hidden = true;
  storyScreen.hidden = true;
  findsScreen.hidden = true;
  screen.hidden = false;
  window.scrollTo(0, 0);
}

function setStatus(message, offerDemo = false) {
  statusText.textContent = message;
  statusBox.hidden = message === "";
  demoButton.hidden = !offerDemo;
}


// finds get saved in localStorage so they stay on the phone
function getFinds() {
  return JSON.parse(localStorage.getItem("finds")) || [];
}

function saveFind(place, metres) {
  const finds = getFinds();
  if (finds.some(find => find.wiki === place.wiki)) return;

  finds.push({
    name: place.name,
    wiki: place.wiki,
    lat: place.lat,
    lng: place.lng,
    heritage: place.heritage || "",
    date: dayString(new Date()),
    metres: Math.round(metres)
  });
  localStorage.setItem("finds", JSON.stringify(finds));
}

// counts back day by day. if nothing found today yet, start from yesterday
// so the streak doesn't reset in the morning
function getStreak(finds) {
  const days = finds.map(find => find.date);
  const day = new Date();

  if (!days.includes(dayString(day))) {
    day.setDate(day.getDate() - 1);
  }

  let streak = 0;
  while (days.includes(dayString(day))) {
    streak++;
    day.setDate(day.getDate() - 1);
  }
  return streak;
}

function showHomeSummary() {
  document.getElementById("finds-button").textContent = getFinds().length + " found";
}


// wikidata search (SPARQL) - gets listed buildings + monuments near you
// P625 = coordinates, P1435 = heritage status
// returns null if it fails so we know the difference between "nothing found" and "broken"
async function getHeritagePlaces(centre, radiusMetres) {
  const query = `
    SELECT ?itemLabel ?itemDescription ?coord ?heritageLabel ?article WHERE {
      SERVICE wikibase:around {
        ?item wdt:P625 ?coord .
        bd:serviceParam wikibase:center "Point(${centre.lng} ${centre.lat})"^^geo:wktLiteral .
        bd:serviceParam wikibase:radius "${radiusMetres / 1000}" .
      }
      ?item wdt:P1435 ?heritage .
      ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> .
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en" . }
    }
    LIMIT 300`;

  const url = "https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(query);

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const data = await response.json();

    return data.results.bindings.map(row => {
      // coords come back as text like "Point(-2.27 53.46)" so pull the numbers out
      const numbers = row.coord.value.replace("Point(", "").replace(")", "").split(" ");
      const title = decodeURIComponent(row.article.value.split("/wiki/")[1]);

      return {
        name: row.itemLabel.value,
        wiki: title,
        lat: Number(numbers[1]),
        lng: Number(numbers[0]),
        description: row.itemDescription ? row.itemDescription.value : "",
        heritage: row.heritageLabel.value
      };
    });
  } catch (error) {
    return null;
  }
}

// wikipedia only gives back the 50 closest pages, so in the city a long trip
// still finds stuff on your doorstep. fix = also search 4 spots around you
function getSearchPoints(centre, maxDistance) {
  const points = [centre];

  if (maxDistance > 1000) {
    const step = maxDistance * 0.6;
    const latStep = step / 111320; // metres in 1 degree of latitude
    const lngStep = step / (111320 * Math.cos(centre.lat * Math.PI / 180));

    points.push({ lat: centre.lat + latStep, lng: centre.lng });
    points.push({ lat: centre.lat - latStep, lng: centre.lng });
    points.push({ lat: centre.lat, lng: centre.lng + lngStep });
    points.push({ lat: centre.lat, lng: centre.lng - lngStep });
  }

  return points;
}

async function getWikipediaPlaces(point, radiusMetres) {
  const radius = Math.min(Math.round(radiusMetres), 10000); // wikipedia max is 10km

  const url = "https://en.wikipedia.org/w/api.php" +
    "?action=query&format=json&origin=*" +
    "&generator=geosearch&ggslimit=50" +
    "&ggscoord=" + point.lat + "|" + point.lng +
    "&ggsradius=" + radius +
    "&prop=coordinates|description&colimit=50";

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const data = await response.json();
    if (!data.query) return [];

    return Object.values(data.query.pages)
      .filter(page => page.coordinates && soundsHistoric(page.description))
      .map(page => {
        return {
          name: page.title,
          wiki: page.title.replaceAll(" ", "_"),
          lat: page.coordinates[0].lat,
          lng: page.coordinates[0].lon,
          description: page.description,
          heritage: ""
        };
      });
  } catch (error) {
    return null;
  }
}

function soundsHistoric(description) {
  if (!description) return false;
  const historic = hasAnyWord(description, historicWords) ||
    hasAnyWord(description, themes.interesting) ||
    oldYear.test(description);
  return historic && !hasAnyWord(description, boringWords);
}

// fires all the searches at once (Promise.all) so it's quicker, then merges them
async function findPlaces(centre, maxDistance) {
  const points = getSearchPoints(centre, maxDistance);

  const searches = [getHeritagePlaces(centre, maxDistance)];
  for (const point of points) {
    const radius = points.length === 1 ? maxDistance : maxDistance * 0.5;
    searches.push(getWikipediaPlaces(point, radius));
  }
  const results = await Promise.all(searches);

  const found = [];
  for (const list of results) {
    if (list === null) continue;
    for (const place of list) {
      if (!found.some(p => p.wiki === place.wiki)) {
        found.push(place);
      }
    }
  }

  return {
    places: found,
    failed: results.every(list => list === null)
  };
}


// halved cos you've got to get back as well
function getMaxDistance() {
  return speeds[mode] * minutes / 2;
}

function matchesTheme(place) {
  if (theme === "anything") return true;
  return hasAnyWord(place.name + " " + place.description, themes[theme]);
}

function pickPlace() {
  const maxDistance = getMaxDistance();
  const finds = getFinds();

  const options = nearbyPlaces.map(place => {
    return { ...place, distance: getDistance(user.lat, user.lng, place.lat, place.lng) };
  });

  const inRange = options.filter(place => place.distance <= maxDistance && place.distance > arriveDistance);
  const rightKind = inRange.filter(matchesTheme);
  const fresh = rightKind.filter(place => {
    return !finds.some(find => find.wiki === place.wiki) && !skipped.includes(place.wiki);
  });

  if (inRange.length === 0 && searchFailed) {
    pickProblem = "No connection, and nothing saved is close enough.";
    return null;
  }
  if (inRange.length === 0) {
    pickProblem = "Nothing in range. Try a longer time.";
    return null;
  }
  if (rightKind.length === 0) {
    pickProblem = "Nothing like that in range. Try a longer time or Anything.";
    return null;
  }
  if (fresh.length === 0) {
    pickProblem = "You've seen everything in range. Try a longer time.";
    return null;
  }

  // go for places at least 40% of the way out, so longer trips actually go further
  const further = fresh.filter(place => place.distance >= maxDistance * 0.4);
  const pool = further.length > 0 ? further : fresh;

  return pool[Math.floor(Math.random() * pool.length)];
}


function findSomewhere() {
  if (!navigator.geolocation) {
    setStatus("This browser can't share location.", true);
    return;
  }

  goButton.disabled = true;
  setStatus("Finding you...");

  navigator.geolocation.getCurrentPosition(
    position => {
      user = { lat: position.coords.latitude, lng: position.coords.longitude };
      startTrip();
    },
    error => {
      goButton.disabled = false;
      if (error.code === error.PERMISSION_DENIED) {
        setStatus("Location is off. Turn it on in your browser settings.", true);
      } else {
        setStatus("Couldn't find you. Try again outside.", true);
      }
    },
    { enableHighAccuracy: true, timeout: 15000 }
  );
}

async function startTrip() {
  goButton.disabled = true;
  setStatus("Searching...");

  const result = await findPlaces(user, getMaxDistance());
  searchFailed = result.failed;

  // my own places + whatever got found live
  nearbyPlaces = [...places];
  for (const place of result.places) {
    if (!nearbyPlaces.some(p => p.wiki === place.wiki)) {
      nearbyPlaces.push(place);
    }
  }

  skipped = [];
  goButton.disabled = false;
  chooseTarget();
}

function chooseTarget() {
  target = pickPlace();

  if (target === null) {
    showHomeSummary();
    showScreen(homeScreen);
    setStatus(pickProblem);
    return;
  }

  setStatus("");
  tripMetres = target.distance;
  showHunt();
}

function skipPlace() {
  stopTracking();
  skipped.push(target.wiki);
  chooseTarget();
}


// ---------- the map ----------

// map data is openstreetmap as vector tiles from openfreemap (free, no key).
// vector = raw shapes, so i can colour them myself and leave out every
// shop/pub/building name, so the map can't give the place away.
// street names stay so you can still find your way
const mapColours = {
  land: "#f4f2ee",
  green: "#e6e7df",
  water: "#d5dce1",
  road: "#ffffff",
  roadEdge: "#dcd7cf",
  path: "#cdc7bd",
  rail: "#cbc5bb",
  building: "#efebe4",
  label: "#857f75"
};

const majorRoads = ["motorway", "trunk", "primary", "secondary", "tertiary"];
const minorRoads = ["minor", "service", "track"];

// roads get wider as you zoom in. pairs = [zoom, width]
function roadWidth(pairs) {
  return ["interpolate", ["exponential", 1.4], ["zoom"], ...pairs.flat()];
}

function roadClass(classes) {
  return ["all",
    ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false],
    ["match", ["get", "class"], classes, true, false]
  ];
}

// tilted = the on-the-way map with 3d buildings. the finds map is flat
function makeMapStyle(tilted) {
  const layers = [
    { id: "land", type: "background", paint: { "background-color": mapColours.land } },
    { id: "green", type: "fill", source: "osm", "source-layer": "park", paint: { "fill-color": mapColours.green } },
    { id: "grass", type: "fill", source: "osm", "source-layer": "landcover",
      filter: ["match", ["get", "class"], ["grass", "wood"], true, false],
      paint: { "fill-color": mapColours.green } },
    { id: "water", type: "fill", source: "osm", "source-layer": "water", paint: { "fill-color": mapColours.water } },
    { id: "rivers", type: "line", source: "osm", "source-layer": "waterway",
      paint: { "line-color": mapColours.water, "line-width": roadWidth([[13, 1], [18, 6]]) } },
    { id: "rail", type: "line", source: "osm", "source-layer": "transportation", filter: roadClass(["rail", "transit"]),
      paint: { "line-color": mapColours.rail, "line-width": roadWidth([[13, 0.6], [18, 2]]) } },
    { id: "paths", type: "line", source: "osm", "source-layer": "transportation", minzoom: 14,
      filter: roadClass(["path", "pedestrian"]),
      paint: { "line-color": mapColours.path, "line-dasharray": [2, 1.5], "line-width": roadWidth([[14, 0.8], [18, 2]]) } },

    // each road drawn twice - a grey edge then white on top
    { id: "minor-edge", type: "line", source: "osm", "source-layer": "transportation", filter: roadClass(minorRoads),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": mapColours.roadEdge, "line-width": roadWidth([[13, 1], [18, 14]]) } },
    { id: "major-edge", type: "line", source: "osm", "source-layer": "transportation", filter: roadClass(majorRoads),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": mapColours.roadEdge, "line-width": roadWidth([[11, 1.5], [18, 24]]) } },
    { id: "minor", type: "line", source: "osm", "source-layer": "transportation", filter: roadClass(minorRoads),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": mapColours.road, "line-width": roadWidth([[13, 0.5], [18, 11]]) } },
    { id: "major", type: "line", source: "osm", "source-layer": "transportation", filter: roadClass(majorRoads),
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": mapColours.road, "line-width": roadWidth([[11, 1], [18, 20]]) } }
  ];

  if (tilted) {
    layers.push({
      id: "buildings", type: "fill-extrusion", source: "osm", "source-layer": "building", minzoom: 14,
      filter: ["!", ["has", "hide_3d"]],
      paint: {
        "fill-extrusion-color": mapColours.building,
        "fill-extrusion-height": ["get", "render_height"],
        "fill-extrusion-base": ["get", "render_min_height"],
        // a bit see-through up close so a tall building can't hide the route or you
        "fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0.9, 17.5, 0.7]
      }
    });
  } else {
    layers.push({ id: "buildings", type: "fill", source: "osm", "source-layer": "building", minzoom: 14,
      paint: { "fill-color": mapColours.building } });
  }

  // street names only
  layers.push({
    id: "street-names", type: "symbol", source: "osm", "source-layer": "transportation_name", minzoom: 15,
    filter: ["match", ["get", "class"], [...majorRoads, ...minorRoads], true, false],
    layout: {
      "symbol-placement": "line",
      "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]],
      "text-font": ["Noto Sans Regular"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 15, 11, 18, 14],
      "text-rotation-alignment": "map",
      "text-pitch-alignment": "viewport"
    },
    paint: { "text-color": mapColours.label, "text-halo-color": mapColours.land, "text-halo-width": 1.5 }
  });

  return {
    version: 8,
    // soft even light so the 3d buildings stay pale instead of going mid-grey
    light: { anchor: "viewport", color: "#ffffff", intensity: 0.15, position: [1.15, 210, 30] },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      osm: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
        attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }
    },
    layers: layers
  };
}

// maplibre's credits start opened up, this folds them into the little (i) button
function foldCredits(someMap) {
  const credits = someMap.getContainer().querySelector(".maplibregl-ctrl-attrib");
  if (credits) credits.classList.remove("maplibregl-compact-show");
}

function lineBetween(points) {
  return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: points } };
}


// ---------- on the way ----------

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// compass direction from one point to another (0 = north)
function bearingTo(from, to) {
  const lat1 = from.lat * Math.PI / 180;
  const lat2 = to.lat * Math.PI / 180;
  const dLng = (to.lng - from.lng) * Math.PI / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// face the way the phone points if it has a compass, otherwise face the place
function getFacing() {
  return compassHeading !== null ? compassHeading : bearingTo(user, target);
}

// further away = zoomed out more
function getZoom() {
  const metres = getDistance(user.lat, user.lng, target.lat, target.lng);
  const zoom = 17.6 - Math.log2(Math.max(metres, 120) / 120) * 0.95;
  return Math.min(17.6, Math.max(14.4, zoom));
}

function createHuntMap() {
  map = new maplibregl.Map({
    container: "map",
    style: makeMapStyle(true),
    center: [user.lng, user.lat],
    zoom: 16.5,
    pitch: mapTilt,
    bearing: bearingTo(user, target),
    maxPitch: 70,
    attributionControl: false
  });
  map.addControl(new maplibregl.AttributionControl({ compact: true }), "top-right");

  mapReady = new Promise(resolve => {
    map.on("load", () => {
      foldCredits(map);

      // route = white edge with a black line on top.
      // route-guess = dashed straight line for when there's no proper route
      map.addSource("route", { type: "geojson", data: lineBetween([]) });
      map.addSource("route-guess", { type: "geojson", data: lineBetween([]) });
      map.addLayer({ id: "route-edge", type: "line", source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 12 } });
      map.addLayer({ id: "route", type: "line", source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#111111", "line-width": 6 } });
      map.addLayer({ id: "route-guess", type: "line", source: "route-guess",
        layout: { "line-cap": "round" },
        paint: { "line-color": "#111111", "line-width": 5, "line-dasharray": [0.2, 2] } });
      resolve();
    });
  });

  // if you move the map yourself, stop following until you tap re-centre.
  // only events with an originalEvent came from an actual finger/mouse
  const stopFollowing = event => {
    if (!event.originalEvent) return;
    following = false;
    document.getElementById("recentre-button").hidden = false;
  };
  map.on("dragstart", stopFollowing);
  map.on("rotatestart", stopFollowing);
  map.on("pitchstart", stopFollowing);

  const youDot = document.createElement("div");
  youDot.className = "you-dot";
  userMarker = new maplibregl.Marker({ element: youDot }).setLngLat([user.lng, user.lat]).addTo(map);

  // the mystery place - an orange ? on a tall pole so you can see it over the rooftops
  const beacon = document.createElement("div");
  beacon.className = "beacon";
  beacon.setAttribute("role", "img");
  beacon.setAttribute("aria-label", "The mystery place");
  beacon.innerHTML = '<span class="beacon-head" aria-hidden="true">?</span><span class="beacon-pole"></span><span class="beacon-base"></span>';
  beaconMarker = new maplibregl.Marker({ element: beacon, anchor: "bottom" })
    .setLngLat([target.lng, target.lat]).addTo(map);
}

function showHunt() {
  showScreen(huntScreen);

  if (map === null) {
    createHuntMap();
  }

  // the map was hidden so it needs to re-measure
  map.resize();
  fitMapPadding();

  userMarker.setLngLat([user.lng, user.lat]);
  beaconMarker.setLngLat([target.lng, target.lat]);
  recentre(false);
  drawRoute();

  // no free bus/train planner exists so this just opens google maps
  const transitLink = document.getElementById("transit-link");
  transitLink.hidden = mode !== "transit";
  transitLink.href = "https://www.google.com/maps/dir/?api=1&travelmode=transit" +
    "&destination=" + target.lat + "," + target.lng;

  const note = document.getElementById("hunt-note");
  note.hidden = !searchFailed;
  note.textContent = "No connection. This is a saved place.";

  setLive("waiting");
  startClues(target);
  updateDistance();
  startTracking();
  keepScreenOn();
}

// leaves room for the boxes at the top and bottom, so you sit low on
// the screen with the street stretching out ahead of you
function fitMapPadding() {
  const height = huntScreen.clientHeight;
  const bottom = document.getElementById("hunt-bottom").offsetHeight;
  map.setPadding({ top: Math.round(height * 0.42), bottom: bottom, left: 0, right: 0 });
}

// where the camera should go. zooms out a bit at a time until the whole
// beacon (about 160px tall) fits under the boxes at the top
function getCamera() {
  const camera = { center: [user.lng, user.lat], zoom: getZoom(), bearing: getFacing(), pitch: mapTilt };

  const topBoxes = document.querySelector(".hunt-top").getBoundingClientRect().bottom;
  const lowestFoot = topBoxes - huntScreen.getBoundingClientRect().top + 165;

  // jumping there and back doesn't show, the map only draws on the next frame
  const before = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  for (let tries = 0; tries < 8; tries++) {
    map.jumpTo(camera);
    if (map.project([target.lng, target.lat]).y >= lowestFoot) break;
    camera.zoom -= 0.35;
  }
  map.jumpTo(before);

  return camera;
}

function recentre(animate = true) {
  following = true;
  document.getElementById("recentre-button").hidden = true;

  const camera = getCamera();
  if (animate && !reduceMotion.matches) {
    map.easeTo({ ...camera, duration: 900 });
  } else {
    map.jumpTo(camera);
  }
}

// draws a dashed straight line first, then swaps it for the real route when it comes back.
// if the route api is down the dashed line just stays
async function drawRoute() {
  // note where you are now, the map might still be loading
  const placeAtStart = target;
  routeFrom = { lat: user.lat, lng: user.lng };

  await mapReady;
  if (target !== placeAtStart) return;

  const routeTime = document.getElementById("route-time");

  if (routeFor !== target || mode === "transit") {
    routePoints = [];
    map.getSource("route").setData(lineBetween([]));
    map.getSource("route-guess").setData(lineBetween([[user.lng, user.lat], [target.lng, target.lat]]));
    routeTime.textContent = mode === "transit" ? "As the crow flies" : "Finding a route...";
  }
  routeFor = target;

  if (mode === "transit") return;

  try {
    // route api wants lng,lat (backwards to everything else)
    const url = routeServers[mode] +
      user.lng + "," + user.lat + ";" + target.lng + "," + target.lat +
      "?overview=full&geometries=geojson";

    const response = await fetch(url);
    const data = await response.json();

    // you skipped while this was loading, so ignore it
    if (target !== placeAtStart) return;

    const route = data.routes[0];
    routePoints = route.geometry.coordinates;
    routeProgress = 0;
    trimRoute();
    map.getSource("route-guess").setData(lineBetween([]));

    const routeMinutes = Math.max(1, Math.round(route.duration / 60));
    routeTime.textContent = routeMinutes + " min " + (mode === "cycling" ? "by bike" : "walk");
  } catch (error) {
    if (target === placeAtStart) routeTime.textContent = "No route. Head for the ?";
  }
}

// makes the route start at you - drops the bit you've walked and joins your dot
// to the nearest point on the rest. only looks forward (and not too far) so a
// route that loops back near itself can't jump ahead
function trimRoute() {
  if (routePoints.length === 0 || !map.getSource("route")) return;

  let nearest = routeProgress;
  let nearestMetres = Infinity;
  const lookAhead = Math.min(routePoints.length, routeProgress + 40);
  for (let i = routeProgress; i < lookAhead; i++) {
    const metres = getDistance(user.lat, user.lng, routePoints[i][1], routePoints[i][0]);
    if (metres < nearestMetres) {
      nearest = i;
      nearestMetres = metres;
    }
  }
  routeProgress = nearest;

  map.getSource("route").setData(lineBetween([[user.lng, user.lat], ...routePoints.slice(nearest)]));
}

function updateDistance() {
  const metres = getDistance(user.lat, user.lng, target.lat, target.lng);
  document.getElementById("distance").textContent = niceDistance(metres);

  checkClues(metres);

  if (metres <= arriveDistance) {
    arrive();
  }
}

// watchPosition keeps firing every time the phone's GPS moves
function startTracking() {
  if (!navigator.geolocation) return;

  lastFix = 0;
  clearInterval(signalTimer);
  signalTimer = setInterval(checkSignal, 4000);

  watchId = navigator.geolocation.watchPosition(
    position => {
      user.lat = position.coords.latitude;
      user.lng = position.coords.longitude;
      lastFix = Date.now();
      setLive("live");

      userMarker.setLngLat([user.lng, user.lat]);
      updateDistance();
      trimRoute();

      if (watchId === null) return; // already arrived

      if (following) {
        recentre();
      }

      // only get a new route every 100m so we're not spamming the api
      const moved = getDistance(user.lat, user.lng, routeFrom.lat, routeFrom.lng);
      if (mode === "transit" || moved >= rerouteDistance) {
        drawRoute();
      }
    },
    () => {}, // checkSignal notices if it keeps failing
    { enableHighAccuracy: true }
  );
}

function stopTracking() {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  clearInterval(signalTimer);
  letScreenSleep();
}


// ---------- is the GPS working? ----------

// waiting = before the first location, live = coming in, lost = stopped
function setLive(state) {
  const live = document.getElementById("live");
  if (live.dataset.state === state) return;

  live.dataset.state = state;
  const words = { waiting: "Finding you", live: "Live", lost: "No signal" };
  document.getElementById("live-text").textContent = words[state];
}

function checkSignal() {
  if (lastFix > 0 && Date.now() - lastFix > signalTimeout) {
    setLive("lost");
  }
}


// ---------- keeping the screen on ----------

// phones stop sharing location when the screen locks, so keep it on while you're going
async function keepScreenOn() {
  if (!("wakeLock" in navigator) || wakeLock !== null) return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch (error) {} // not allowed, e.g. low battery. still works without it
}

function letScreenSleep() {
  if (wakeLock !== null) {
    wakeLock.release();
    wakeLock = null;
  }
}

// switching apps lets go of the screen, so ask again when you come back
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && watchId !== null) {
    keepScreenOn();
  }
});


// ---------- compass ----------

// iphones need permission, and it has to be asked straight after a tap (so Go calls this)
function askForCompass() {
  if (typeof DeviceOrientationEvent !== "undefined" &&
      typeof DeviceOrientationEvent.requestPermission === "function") {
    DeviceOrientationEvent.requestPermission().catch(() => {});
  }
}

function onCompass(event) {
  let heading = null;
  if (typeof event.webkitCompassHeading === "number") {
    heading = event.webkitCompassHeading; // iphone
  } else if (event.absolute && event.alpha !== null) {
    heading = (360 - event.alpha) % 360; // android
  }
  if (heading === null) return;

  compassHeading = heading;

  // only turn the map a few times a second, and only if it's really changed
  const now = Date.now();
  if (!following || map === null || huntScreen.hidden || now - lastTurn < 400) return;
  const change = Math.abs(((map.getBearing() - heading + 540) % 360) - 180);
  if (change < 8) return;

  lastTurn = now;
  map.rotateTo(heading, { duration: reduceMotion.matches ? 0 : 400 });
}

window.addEventListener("deviceorientationabsolute", onCompass);
window.addEventListener("deviceorientation", onCompass);


// ---------- clues ----------

const kindWords = [
  "cathedral", "church", "chapel", "abbey", "priory", "synagogue", "mosque", "temple",
  "public house", "pub", "inn", "tavern", "brewery",
  "cenotaph", "memorial", "statue", "monument", "sculpture",
  "castle", "manor", "hall", "house", "villa", "terrace",
  "mill", "warehouse", "canal", "railway station", "viaduct", "bridge", "factory", "dock",
  "library", "theatre", "cinema", "museum", "baths", "park", "fort", "cemetery",
  "school", "hotel", "bank", "market", "prison", "tower"
];

// wikidata types too vague to be a good clue
const vagueKinds = ["building", "structure", "organization", "organisation", "wikimedia", "settlement", "geographic"];

// whichever kind word comes first, so "a pub opposite the church" = pub not church
function firstKindWord(text) {
  let best = null;
  let bestAt = Infinity;
  for (const word of kindWords) {
    const at = text.toLowerCase().search(new RegExp("\\b" + word + "\\b"));
    if (at !== -1 && at < bestAt) {
      best = word;
      bestAt = at;
    }
  }
  // some read better another way - "It's a pub", "It's a bathhouse"
  const betterWords = { "public house": "pub", "baths": "bathhouse" };
  return betterWords[best] || best;
}

function withArticle(word) {
  return (/^[aeiou]/i.test(word) ? "an " : "a ") + word;
}

// 1712 -> "1700s", 1906 -> "1900s". decades from 1800, centuries before that
function roughDate(year) {
  if (year < 1800) return Math.floor(year / 100) * 100 + "s";
  return Math.floor(year / 10) * 10 + "s";
}

// asks wikidata what kind of thing it is and when it was built/happened
// P31 = instance of, P571 = built, P1619 = opened, P585 = when it happened
async function getPlaceFacts(place) {
  const title = place.wiki.replaceAll("_", " ").replaceAll('"', '\\"');
  const query = `
    SELECT ?typeLabel ?built ?opened ?happened WHERE {
      ?article schema:about ?item ;
               schema:isPartOf <https://en.wikipedia.org/> ;
               schema:name "${title}"@en .
      OPTIONAL { ?item wdt:P31 ?type . }
      OPTIONAL { ?item wdt:P571 ?built . }
      OPTIONAL { ?item wdt:P1619 ?opened . }
      OPTIONAL { ?item wdt:P585 ?happened . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en" . }
    }
    LIMIT 20`;

  try {
    const url = "https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(query);
    const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const rows = (await response.json()).results.bindings;

    const facts = { kind: null, year: null, isEvent: false };
    for (const row of rows) {
      const kind = row.typeLabel ? row.typeLabel.value : "";
      if (!facts.kind && kind && !/^Q\d+$/.test(kind) && !hasAnyWord(kind, vagueKinds)) {
        facts.kind = kind;
      }

      // dates come back like "1906-01-01T00:00:00Z", keep the earliest year
      for (const date of [row.built, row.opened, row.happened]) {
        if (!date) continue;
        const year = parseInt(date.value, 10);
        if (year > 0 && (facts.year === null || year < facts.year)) facts.year = year;
      }
      if (row.happened) facts.isEvent = true;
    }
    return facts;
  } catch (error) {
    return { kind: null, year: null, isEvent: false };
  }
}

// works out the clues. anything we don't know gets left out, never guessed
async function startClues(place) {
  clues = [];
  showClues();

  const happened = hasAnyWord(place.description + " " + place.name, themes.interesting);
  const facts = await getPlaceFacts(place);

  // you've moved on to another place since, ignore it
  if (place !== target) return;

  // clue 1 - what kind of place. the name usually says it best ("St Ann's Church")
  let kindClue = null;
  const word = firstKindWord(place.name) || firstKindWord(place.description || "");
  if (happened || facts.isEvent) {
    kindClue = "Something happened here";
  } else if (word) {
    kindClue = "It's " + withArticle(word);
  } else if (facts.kind) {
    kindClue = "It's " + withArticle(facts.kind.toLowerCase());
  }

  // clue 2 - how old it is
  let ageClue = null;
  if (facts.year !== null) {
    ageClue = (happened || facts.isEvent ? "It happened in the " : "It dates from the ") + roughDate(facts.year);
  }

  // first one about halfway (or straight away on a short trip), second one near the end
  const halfway = Math.max(tripMetres * 0.5, 250);
  if (kindClue) clues.push({ text: kindClue, unlockAt: halfway, shown: false });
  if (ageClue) clues.push({ text: ageClue, unlockAt: lastClueDistance, shown: false });

  checkClues(getDistance(user.lat, user.lng, target.lat, target.lng));
}

function checkClues(metres) {
  let unlocked = false;
  for (const clue of clues) {
    if (!clue.shown && metres <= clue.unlockAt) {
      clue.shown = true;
      unlocked = true;
    }
  }
  if (unlocked) {
    showClues();
    if (navigator.vibrate) navigator.vibrate(60);
  }

  const next = clues.find(clue => !clue.shown);
  document.getElementById("next-clue").textContent = next
    ? "Next clue in " + niceDistance(metres - next.unlockAt)
    : "The story unlocks within " + arriveDistance + " m";
}

// newest clue on top
function showClues() {
  const shown = clues.filter(clue => clue.shown).reverse();
  document.getElementById("clues").replaceChildren(...shown.map(clue => {
    const item = document.createElement("li");
    item.className = "clue";
    item.textContent = clue.text;
    return item;
  }));

  // the bottom boxes changed size so make room on the map
  if (map !== null) fitMapPadding();
}


// ---------- you found it ----------

function arrive() {
  stopTracking();
  saveFind(target, tripMetres);

  // the story starts loading now, hidden under the orange cover
  showStory(getFinds().find(f => f.wiki === target.wiki));
  showFound();
}

const found = document.getElementById("found");
const appBox = document.querySelector(".app");
const themeColour = document.querySelector('meta[name="theme-color"]');

function showFound() {
  found.classList.remove("opening");
  found.hidden = false;
  appBox.inert = true; // can't tap anything behind it

  themeColour.content = "#ff4d2e"; // phone's top bar goes orange too

  // buzz in case the phone's in your pocket
  if (navigator.vibrate) navigator.vibrate([90, 70, 180]);

  document.getElementById("found-title").focus();
}

// opens a hole in the cover from the ? that grows to show the story underneath
function revealStory() {
  if (found.hidden || found.classList.contains("opening")) return;

  if (reduceMotion.matches) {
    hideFound();
    return;
  }

  const seal = document.getElementById("found-seal").getBoundingClientRect();
  found.style.setProperty("--cx", (seal.left + seal.width / 2) + "px");
  found.style.setProperty("--cy", (seal.top + seal.height / 2) + "px");

  found.classList.add("opening");
  found.addEventListener("transitionend", hideFound, { once: true });
  setTimeout(hideFound, 900); // backup in case transitionend never fires
}

function hideFound() {
  if (found.hidden) return;

  found.hidden = true;
  found.classList.remove("opening");
  appBox.inert = false;
  themeColour.content = "#ffffff";
  document.getElementById("place-name").focus();
}

document.getElementById("reveal-button").addEventListener("click", revealStory);
found.addEventListener("keydown", event => {
  if (event.key === "Escape") revealStory();
});


// ---------- the story ----------

// 1 -> "1st", 2 -> "2nd", 11 -> "11th", 23 -> "23rd"
function ordinal(number) {
  const endings = ["th", "st", "nd", "rd"];
  const lastTwo = number % 100;
  return number + (endings[(lastTwo - 20) % 10] || endings[lastTwo] || endings[0]);
}

function showStory(place) {
  showingWiki = place.wiki;

  document.getElementById("place-name").textContent = place.name;

  const number = getFinds().findIndex(f => f.wiki === place.wiki) + 1;
  document.getElementById("place-date").textContent =
    (number > 0 ? "Your " + ordinal(number) + " find · " : "Found ") + niceDate(place.date);

  const tag = document.getElementById("place-tag");
  tag.hidden = !place.heritage;
  tag.textContent = place.heritage;

  setStoryMessage("Loading...");
  document.getElementById("place-image").hidden = true;
  document.getElementById("old-view").hidden = true;
  document.getElementById("place-source").href = "https://en.wikipedia.org/wiki/" + encodeURIComponent(place.wiki);

  showScreen(storyScreen);
  loadStory(place.wiki);
  loadPhotos(place.wiki);
}

function setStoryMessage(message) {
  const line = document.createElement("p");
  line.className = "quiet";
  line.textContent = message;
  document.getElementById("place-story").replaceChildren(line);
}

function getParagraphs(text) {
  return text.split("\n").map(line => line.trim()).filter(line => line !== "");
}

// the article text marks headings like "== History ==", so find that section
function getHistorySection(text) {
  const heading = text.match(/\n== *(History|Background|Origins?)[^=\n]*==\n/i);
  if (!heading) return "";

  const rest = text.slice(heading.index + heading[0].length);
  const next = rest.search(/\n== [^=]/); // stop at the next main heading
  const section = next === -1 ? rest : rest.slice(0, next);

  return section.replace(/^=+.*=+$/gm, ""); // take out smaller headings
}

// the start of the article + the start of its history section if it has one
async function loadStory(wikiTitle) {
  const storyBox = document.getElementById("place-story");
  const image = document.getElementById("place-image");

  try {
    const url = "https://en.wikipedia.org/w/api.php" +
      "?action=query&format=json&origin=*&redirects=1" +
      "&prop=extracts|pageimages&explaintext=1&exsectionformat=wiki" +
      "&piprop=thumbnail&pithumbsize=1000" +
      "&titles=" + encodeURIComponent(wikiTitle.replaceAll("_", " "));

    const response = await fetch(url);
    if (!response.ok) throw new Error();
    const data = await response.json();

    // you've opened a different story since, so ignore this one
    if (wikiTitle !== showingWiki) return;

    const page = Object.values(data.query.pages)[0];
    if (!page.extract) throw new Error();

    const firstHeading = page.extract.search(/\n== /);
    const opening = firstHeading === -1 ? page.extract : page.extract.slice(0, firstHeading);
    const openingParagraphs = getParagraphs(opening).slice(0, 3);
    const historyParagraphs = getParagraphs(getHistorySection(page.extract)).slice(0, 2);

    const parts = openingParagraphs.map((text, i) => {
      const p = document.createElement("p");
      p.textContent = text;
      if (i === 0) p.className = "story-lede"; // first one's bigger
      return p;
    });

    if (historyParagraphs.length > 0) {
      const heading = document.createElement("h3");
      heading.textContent = "Its past";
      parts.push(heading);
      for (const text of historyParagraphs) {
        const p = document.createElement("p");
        p.textContent = text;
        parts.push(p);
      }
    }

    storyBox.replaceChildren(...parts);

    if (page.thumbnail && image.hidden) {
      image.src = page.thumbnail.source;
      image.hidden = false;
    }
  } catch (error) {
    if (wikiTitle !== showingWiki) return;
    setStoryMessage("Couldn't load the story. Check your connection.");
  }
}

// gets a bigger photo, plus an old picture if a caption has an old year in it
async function loadPhotos(wikiTitle) {
  try {
    const url = "https://en.wikipedia.org/api/rest_v1/page/media-list/" + encodeURIComponent(wikiTitle);
    const response = await fetch(url);
    if (!response.ok) return;
    const data = await response.json();

    if (wikiTitle !== showingWiki) return;

    const pictures = data.items.filter(item => item.type === "image" && item.srcset);

    const main = pictures.find(item => item.leadImage);
    if (main) {
      const image = document.getElementById("place-image");
      image.src = "https:" + main.srcset[0].src;
      image.hidden = false;
    }

    // regex = any year from 1500 to 1959
    const old = pictures.find(item => {
      if (item.leadImage || !item.caption) return false;
      const caption = item.caption.text;
      return /\b(1[5-8]\d\d|19[0-5]\d)\b/.test(caption) && hasAnyWord(caption, oldPictureWords);
    });

    if (old) {
      document.getElementById("old-view-image").src = "https:" + old.srcset[0].src;
      // strips footnote bits like [14] out of the caption
      document.getElementById("old-view-caption").textContent = old.caption.text.replace(/\[\d+\]/g, "");
      document.getElementById("old-view").hidden = false;
    }
  } catch (error) {}
}


function showFinds() {
  const finds = getFinds();
  showScreen(findsScreen);
  showStats(finds);
  showFindsMap(finds);
  showFindsList(finds);
}

function showStats(finds) {
  document.getElementById("finds-empty").hidden = finds.length > 0;
  document.getElementById("stats").hidden = finds.length === 0;

  let total = 0;
  for (const find of finds) {
    total += find.metres;
  }

  document.getElementById("stat-places").textContent = finds.length;
  document.getElementById("stat-places-label").textContent = finds.length === 1 ? "place" : "places";
  document.getElementById("stat-distance").textContent = niceDistance(total);
  document.getElementById("stat-streak").textContent = getStreak(finds);
}

function showFindsMap(finds) {
  const mapBox = document.getElementById("finds-map");
  mapBox.hidden = finds.length === 0;
  if (finds.length === 0) return;

  // flat with north at the top. cooperativeGestures = one finger scrolls the
  // page, two fingers move the map
  if (findsMap === null) {
    findsMap = new maplibregl.Map({
      container: "finds-map",
      style: makeMapStyle(false),
      center: [finds[0].lng, finds[0].lat],
      zoom: 14,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      cooperativeGestures: true
    });
    findsMap.touchZoomRotate.disableRotation();
    findsMap.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    findsMap.on("load", () => foldCredits(findsMap));
  }

  findsMap.resize();

  findsMarkers.forEach(marker => marker.remove());
  findsMarkers = finds.map(find => {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "pin-found";
    dot.setAttribute("aria-label", find.name);

    const popup = new maplibregl.Popup({ offset: 14, closeButton: false }).setText(find.name);
    return new maplibregl.Marker({ element: dot }).setLngLat([find.lng, find.lat]).setPopup(popup).addTo(findsMap);
  });

  const bounds = new maplibregl.LngLatBounds();
  finds.forEach(find => bounds.extend([find.lng, find.lat]));
  findsMap.fitBounds(bounds, { padding: 36, maxZoom: 16, duration: 0 });
}

function showFindsList(finds) {
  const list = document.getElementById("finds-list");
  list.innerHTML = "";

  for (const find of [...finds].reverse()) {
    const name = document.createElement("span");
    name.textContent = find.name;

    const date = document.createElement("span");
    date.className = "quiet";
    date.textContent = niceDate(find.date);

    const button = document.createElement("button");
    button.type = "button";
    button.append(name, date);
    button.addEventListener("click", () => showStory(find));

    const row = document.createElement("li");
    row.appendChild(button);
    list.appendChild(row);
  }
}


document.getElementById("mode-select").addEventListener("change", event => {
  mode = event.target.value;
});

document.getElementById("theme-select").addEventListener("change", event => {
  theme = event.target.value;
});

const timeButtons = document.querySelectorAll("#time-choices button");
timeButtons.forEach(button => {
  button.addEventListener("click", () => {
    timeButtons.forEach(b => b.setAttribute("aria-pressed", "false"));
    button.setAttribute("aria-pressed", "true");
    minutes = Number(button.dataset.value);
  });
});

goButton.addEventListener("click", () => {
  askForCompass();
  findSomewhere();
});

demoButton.addEventListener("click", () => {
  user = { ...demoLocation };
  startTrip();
});

document.getElementById("skip-button").addEventListener("click", skipPlace);
document.getElementById("recentre-button").addEventListener("click", recentre);
document.getElementById("test-arrive").addEventListener("click", arrive);

// test button only shows with ?test on the end of the address
document.getElementById("test-arrive").hidden = !new URLSearchParams(location.search).has("test");

// make room on the map again if the screen changes size (e.g. turning the phone)
window.addEventListener("resize", () => {
  if (map !== null && !huntScreen.hidden) fitMapPadding();
});

function goHome() {
  stopTracking();
  setStatus("");
  showHomeSummary();
  showScreen(homeScreen);
}

document.getElementById("back-button").addEventListener("click", goHome);
document.getElementById("story-home-button").addEventListener("click", goHome);
document.getElementById("finds-back-button").addEventListener("click", goHome);

document.getElementById("again-button").addEventListener("click", () => {
  goHome();
  findSomewhere();
});

document.getElementById("finds-button").addEventListener("click", showFinds);
document.getElementById("story-finds-button").addEventListener("click", showFinds);

showHomeSummary();
