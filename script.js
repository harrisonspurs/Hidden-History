// ---------- settings ----------

// metres per minute
const speeds = {
  walking: 80,
  cycling: 250,
  transit: 300
};

// how long it takes to get there for each time button, in minutes (min, max)
const timeBands = {
  15: [5, 17],
  30: [18, 35],
  60: [36, 65]
};

// real routes are roughly 1.3x longer than a straight line
const detour = 1.3;

const arriveDistance = 50;
const rerouteDistance = 100;
const demoLocation = { lat: 53.4780, lng: -2.2430 };

const mapTilt = 55;            // how tilted the map is, in degrees
const signalTimeout = 20000;   // show "No signal" after this long with no GPS
const lastClueDistance = 150;  // the 2nd clue shows when you're this close

const routeServers = {
  walking: "https://routing.openstreetmap.de/routed-foot/route/v1/driving/",
  cycling: "https://routing.openstreetmap.de/routed-bike/route/v1/driving/"
};

// words that make a page sound historic
const historicWords = [
  "listed", "historic", "historical", "heritage", "former", "century",
  "church", "chapel", "cathedral", "abbey", "priory", "manor", "castle",
  "memorial", "monument", "statue", "sculpture", "cenotaph",
  "mill", "warehouse", "canal", "viaduct", "barracks",
  "fort", "ruin", "ruins", "cemetery", "demolished"
];

// words that rule a page out
const boringWords = [
  "tram stop", "under construction", "electoral ward", "retail park",
  "stadium", "radio station", "diocese", "nickname", "cancelled", "proposed",
  "redevelopment", "high-rise", "office building", "nightclub"
];

// any year before 1960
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
let destination = null;

let map = null;
let spinning = false;
let mapReady = null;
let userMarker = null;
let beaconMarker = null;
let destMarker = null;
let routeFor = null;
let routeFrom = null;
let routePoints = [];
let routeProgress = 0;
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


// ---------- helpers ----------

// distance between two points in metres (haversine formula)
// based on: https://www.movable-type.co.uk/scripts/latlong.html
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

// checks for whole words only, so "inn" doesn't match "dinner"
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
  stopListening();

  // keep the map showing behind the home screen
  const onHome = screen === homeScreen;
  huntScreen.classList.toggle("preview", onHome);
  if (onHome) huntScreen.hidden = false;

  window.scrollTo(0, 0);
}

// changes the go button text while it's searching
function setLoading(message) {
  goButton.disabled = message !== "";
  goButton.classList.toggle("loading", message !== "");
  homeScreen.classList.toggle("searching", message !== "");
  goButton.textContent = message || "Go";
}

function setStatus(message, offerDemo = false) {
  statusText.textContent = message;
  statusBox.hidden = message === "";
  demoButton.hidden = !offerDemo;
}


// ---------- saved finds ----------

// finds are saved on the phone with localStorage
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
    art: place.art || null,
    date: dayString(new Date()),
    metres: Math.round(metres)
  });
  localStorage.setItem("finds", JSON.stringify(finds));
}

// counts how many days in a row you found something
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


// ---------- finding places ----------

// asks openstreetmap for public art near you (murals, graffiti, statues, sculptures)
// returns null if it fails
// based on: https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL
// and the artwork tags: https://wiki.openstreetmap.org/wiki/Tag:tourism%3Dartwork
const artNames = {
  mural: "Mural", graffiti: "Street art", statue: "Statue", sculpture: "Sculpture",
  fountain: "Fountain", installation: "Installation", bust: "Statue"
};

// the main overpass server, then a second one if that's down
const artServers = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];

async function getArtPlaces(centre, radiusMetres) {
  const query = "[out:json][timeout:20];" +
    'nwr["tourism"="artwork"](around:' + Math.round(Math.min(radiusMetres, 10000)) + "," + centre.lat + "," + centre.lng + ");" +
    "out center tags;";

  for (const server of artServers) {
    try {
      const response = await fetch(server, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(query),
        // these servers are sometimes really slow, so give up after 6 seconds
        // https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static
        signal: AbortSignal.timeout(6000)
      });
      if (!response.ok) continue;
      const data = await response.json();

      const art = [];
      for (const item of data.elements) {
        const tags = item.tags;
        const lat = item.lat || item.center?.lat;
        if (!tags.name || !lat) continue;

        art.push(makeArtPlace({
          id: item.type + "/" + item.id,
          name: tags.name,
          lat: lat,
          lng: item.lon || item.center.lon,
          type: tags.artwork_type,
          artist: tags.artist_name || "",
          year: tags.start_date || "",
          about: tags.description || "",
          wiki: tags.wikipedia?.startsWith("en:") ? tags.wikipedia.slice(3).replaceAll(" ", "_") : "",
          image: getArtImage(tags)
        }));
      }
      return art;
    } catch (error) {
      // try the next server
    }
  }

  // both servers down, so use the saved street art
  return backupArt.map(makeArtPlace);
}

// turns art from openstreetmap (or the backup list) into a place the app can use
function makeArtPlace(item) {
  const type = artNames[item.type] || "Public art";
  return {
    name: item.name,
    // if it has a wikipedia page use that for the story, if not show a short card
    wiki: item.wiki || "osm/" + item.id,
    lat: item.lat,
    lng: item.lng,
    description: type,
    heritage: type,
    art: {
      type: type,
      artist: item.artist,
      year: parseInt(item.year, 10) || null,
      about: item.about,
      image: item.image || "",
      hasWiki: Boolean(item.wiki)
    }
  };
}

// turns an osm image tag into a link you can show
function getArtImage(tags) {
  if (tags.wikimedia_commons?.startsWith("File:")) {
    return "https://commons.wikimedia.org/wiki/Special:FilePath/" + encodeURIComponent(tags.wikimedia_commons.slice(5)) + "?width=1000";
  }
  if (tags.image?.startsWith("https://")) return tags.image;
  return "";
}

// asks wikidata for listed buildings and monuments near you
// (P625 = location, P1435 = heritage status). returns null if it fails
// query adapted from the "search around point" example:
// https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual#Search_around_point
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
      // location comes back as text like "Point(-2.27 53.46)"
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

// wikipedia only returns the 50 closest pages, so longer trips
// also search 4 points around you to reach further
function getSearchPoints(centre, maxDistance) {
  const points = [centre];

  if (maxDistance > 1000) {
    const step = maxDistance * 0.6;
    const latStep = step / 111320; // metres to degrees
    const lngStep = step / (111320 * Math.cos(centre.lat * Math.PI / 180));

    points.push({ lat: centre.lat + latStep, lng: centre.lng });
    points.push({ lat: centre.lat - latStep, lng: centre.lng });
    points.push({ lat: centre.lat, lng: centre.lng + lngStep });
    points.push({ lat: centre.lat, lng: centre.lng - lngStep });
  }

  return points;
}

// wikipedia pages near a point, with their coordinates and short description
// based on: https://www.mediawiki.org/wiki/API:Geosearch
// and https://www.mediawiki.org/wiki/API:Nearby_places_viewer
async function getWikipediaPlaces(point, radiusMetres) {
  const radius = Math.min(Math.round(radiusMetres), 10000); // 10km is the max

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

// runs all the searches at the same time, then joins the results
async function findPlaces(centre, maxDistance) {
  const points = getSearchPoints(centre, maxDistance);

  const searches = [getHeritagePlaces(centre, maxDistance)];
  if (theme === "art") searches.push(getArtPlaces(centre, maxDistance));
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


// ---------- picking a place ----------

// turns the time band into a straight line distance in metres
function getDistanceBand() {
  const [low, high] = timeBands[minutes];
  return [low * speeds[mode] / detour, high * speeds[mode] / detour];
}

function getMaxDistance() {
  return getDistanceBand()[1];
}

function matchesTheme(place) {
  if (theme === "anything") return true;
  if (theme === "art" && place.art) return true;
  return hasAnyWord(place.name + " " + place.description, themes[theme]);
}

// ---------- on the way somewhere ----------

function halfway(a, b) {
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

function directMetres() {
  return getDistance(user.lat, user.lng, destination.lat, destination.lng);
}

// how much further you walk if you go via the place instead of straight there
function extraMetres(place) {
  return place.distance + getDistance(place.lat, place.lng, destination.lat, destination.lng) - directMetres();
}

// picks one of the places that adds the least extra walking
function pickOnTheWay(options, finds) {
  const onTheWay = options.filter(place => {
    const toDestination = getDistance(place.lat, place.lng, destination.lat, destination.lng);
    return place.distance > arriveDistance && toDestination > arriveDistance &&
      extraMetres(place) <= Math.max(1000, directMetres() * 0.5);
  });
  const fresh = onTheWay.filter(matchesTheme).filter(place => {
    return !finds.some(find => find.wiki === place.wiki) && !skipped.includes(place.wiki);
  });

  if (fresh.length === 0) {
    pickProblem = searchFailed ? "No connection, and nothing saved is on the way." : "Nothing on the way. Try Anything.";
    return null;
  }

  const best = fresh.sort((a, b) => extraMetres(a) - extraMetres(b)).slice(0, 5);
  return best[Math.floor(Math.random() * best.length)];
}

function pickPlace() {
  const maxDistance = getMaxDistance();
  const finds = getFinds();

  const options = nearbyPlaces.map(place => {
    return { ...place, distance: getDistance(user.lat, user.lng, place.lat, place.lng) };
  });

  if (destination !== null) return pickOnTheWay(options, finds);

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

  // only pick places in the time band. if there aren't any, use the furthest few instead
  const minDistance = getDistanceBand()[0];
  const inBand = fresh.filter(place => place.distance >= minDistance);
  const pool = inBand.length > 0 ? inBand : fresh.sort((a, b) => b.distance - a.distance).slice(0, 3);

  return pool[Math.floor(Math.random() * pool.length)];
}


// ---------- starting a trip ----------

function findSomewhere() {
  if (!navigator.geolocation) {
    setStatus("This browser can't share location.", true);
    return;
  }

  setStatus("");
  setLoading("Finding you");

  navigator.geolocation.getCurrentPosition(
    position => {
      user = { lat: position.coords.latitude, lng: position.coords.longitude };
      localStorage.setItem("lastStart", JSON.stringify(user));
      startTrip();
    },
    error => {
      setLoading("");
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
  setStatus("");
  setLoading("Looking for places with a past");

  // heading somewhere: search the area between you and there
  const result = destination === null
    ? await findPlaces(user, getMaxDistance())
    : await findPlaces(halfway(user, destination), Math.min(directMetres() / 2 + 500, 10000));
  searchFailed = result.failed;

  // backup places plus the ones found online
  nearbyPlaces = [...places];
  for (const place of result.places) {
    if (!nearbyPlaces.some(p => p.wiki === place.wiki)) {
      nearbyPlaces.push(place);
    }
  }

  skipped = [];
  setLoading("");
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

// map style. only street names are shown so the map doesn't give the place away
// map data: OpenFreeMap (https://openfreemap.org), layer names from https://openmaptiles.org/schema/
// written using the MapLibre style spec: https://maplibre.org/maplibre-style-spec/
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

// roads get wider as you zoom in
function roadWidth(pairs) {
  return ["interpolate", ["exponential", 1.4], ["zoom"], ...pairs.flat()];
}

function roadClass(classes) {
  return ["all",
    ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false],
    ["match", ["get", "class"], classes, true, false]
  ];
}

// tilted = 3d buildings for the trip map, flat for the finds map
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

    // roads are drawn twice, a grey edge then white on top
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

  // 3d buildings adapted from https://maplibre.org/maplibre-gl-js/docs/examples/display-buildings-in-3d/
  if (tilted) {
    layers.push({
      id: "buildings", type: "fill-extrusion", source: "osm", "source-layer": "building", minzoom: 14,
      filter: ["!", ["has", "hide_3d"]],
      paint: {
        "fill-extrusion-color": mapColours.building,
        "fill-extrusion-height": ["get", "render_height"],
        "fill-extrusion-base": ["get", "render_min_height"],
        // see-through up close so buildings don't hide the route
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

// shrinks the map credits into the (i) button
function foldCredits(someMap) {
  const credits = someMap.getContainer().querySelector(".maplibregl-ctrl-attrib");
  if (credits) credits.classList.remove("maplibregl-compact-show");
}

function lineBetween(points) {
  return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: points } };
}


// ---------- on the way ----------

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// direction from one point to another (0 = north)
// based on the bearing formula at https://www.movable-type.co.uk/scripts/latlong.html
function bearingTo(from, to) {
  const lat1 = from.lat * Math.PI / 180;
  const lat2 = to.lat * Math.PI / 180;
  const dLng = (to.lng - from.lng) * Math.PI / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// face where the phone points, or towards the place if there's no compass
function getFacing() {
  return compassHeading !== null ? compassHeading : bearingTo(user, target);
}

// zooms out more when you're further away
function getZoom() {
  const metres = getDistance(user.lat, user.lng, target.lat, target.lng);
  const zoom = 17.6 - Math.log2(Math.max(metres, 120) / 120) * 0.95;
  return Math.min(17.6, Math.max(14.4, zoom));
}

// same map for home and the trip so it can fly between them
function createMap() {
  const start = getHomeSpot();
  map = new maplibregl.Map({
    container: "map",
    style: makeMapStyle(true),
    center: [start.lng, start.lat],
    zoom: 15.6,
    pitch: mapTilt,
    bearing: 0,
    maxPitch: 70,
    attributionControl: false
  });
  map.addControl(new maplibregl.AttributionControl({ compact: true }), "top-right");

  mapReady = new Promise(resolve => {
    map.on("load", () => {
      foldCredits(map);

      // the route line, plus a dashed straight line for when there's no route
      map.addSource("route", { type: "geojson", data: lineBetween([]) });
      map.addSource("route-guess", { type: "geojson", data: lineBetween([]) });
      // grey line for the rest of the way to where you're heading
      map.addSource("onward", { type: "geojson", data: lineBetween([]) });
      map.addLayer({ id: "onward", type: "line", source: "onward",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#9a9a9a", "line-width": 5 } });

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

  // stop following you if you move the map yourself
  const stopFollowing = event => {
    if (!event.originalEvent) return;
    following = false;
    document.getElementById("recentre-button").hidden = false;
  };
  map.on("dragstart", stopFollowing);
  map.on("rotatestart", stopFollowing);
  map.on("pitchstart", stopFollowing);

  // your dot + a cone for which way you're facing
  // rotationAlignment from https://maplibre.org/maplibre-gl-js/docs/API/type-aliases/MarkerOptions/
  const you = document.createElement("div");
  you.className = "you";
  you.innerHTML = '<div class="you-cone"></div><div class="you-dot"></div>';
  userMarker = new maplibregl.Marker({ element: you, rotationAlignment: "map", pitchAlignment: "viewport" })
    .setLngLat([start.lng, start.lat]);

  // the ? pin. on a pole so buildings don't hide it
  const beacon = document.createElement("div");
  beacon.className = "beacon";
  beacon.setAttribute("role", "img");
  beacon.setAttribute("aria-label", "The mystery place");
  beacon.innerHTML = '<span class="beacon-head" aria-hidden="true">?</span><span class="beacon-pole"></span><span class="beacon-base"></span>';
  beaconMarker = new maplibregl.Marker({ element: beacon, anchor: "bottom" })
    .setLngLat([start.lng, start.lat]);

  // where you're heading, if you said
  const destDot = document.createElement("div");
  destDot.className = "dest-dot";
  destMarker = new maplibregl.Marker({ element: destDot }).setLngLat([start.lng, start.lat]);

  map.on("moveend", spinHomeMap);
  startSpin();
}

// where the home map starts: last trip, or manchester if there isn't one
function getHomeSpot() {
  return JSON.parse(localStorage.getItem("lastStart")) || demoLocation;
}

// slowly spins the home map
function startSpin() {
  spinning = true;
  spinHomeMap();
}

function spinHomeMap() {
  if (!spinning || reduceMotion.matches) return;
  map.easeTo({ bearing: map.getBearing() + 45, duration: 15000, easing: t => t });
}

function stopSpin() {
  spinning = false;
  map.stop();
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function showHunt() {
  if (map === null) createMap();
  const fromHome = !homeScreen.hidden;

  // fill in the boxes first so the map knows how big they are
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

  stopSpin();
  map.resize();
  userMarker.setLngLat([user.lng, user.lat]).addTo(map);
  beaconMarker.setLngLat([target.lng, target.lat]).addTo(map);

  // last bit of the walk: black pin, no skipping
  const lastBit = Boolean(target.isDestination);
  beaconMarker.getElement().classList.toggle("beacon-end", lastBit);
  beaconMarker.getElement().querySelector(".beacon-head").textContent = lastBit ? "✓" : "?";
  document.getElementById("skip-button").hidden = lastBit;

  if (destination !== null) {
    destMarker.setLngLat([destination.lng, destination.lat]).addTo(map);
  } else {
    destMarker.remove();
  }
  fitMapPadding();
  drawRoute();

  if (fromHome && !reduceMotion.matches) {
    // fade out home and fly down into the trip
    // based on: https://maplibre.org/maplibre-gl-js/docs/examples/fly-to-a-location/
    huntScreen.classList.add("arriving");
    homeScreen.classList.add("leaving");
    following = true;
    document.getElementById("recentre-button").hidden = true;
    map.flyTo({ ...getCamera(), duration: 2200 });
    await wait(400);
    homeScreen.classList.remove("leaving");
    showScreen(huntScreen);
    map.once("moveend", () => huntScreen.classList.remove("arriving"));
  } else {
    showScreen(huntScreen);
    recentre(false);
  }

  startTracking();
  keepScreenOn();
}

// leaves space for the boxes at the top and bottom of the map
function fitMapPadding() {
  const height = huntScreen.clientHeight;
  const bottom = document.getElementById("hunt-bottom").offsetHeight;
  map.setPadding({ top: Math.round(height * 0.42), bottom: bottom, left: 0, right: 0 });
}

// zooms out a bit if the ? is stuck behind the top boxes
function getCamera() {
  const camera = { center: [user.lng, user.lat], zoom: getZoom(), bearing: getFacing(), pitch: mapTilt };

  const topBoxes = document.querySelector(".hunt-top").getBoundingClientRect().bottom;
  const lowestFoot = topBoxes - huntScreen.getBoundingClientRect().top + 165;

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

// shows a dashed line first, then the real route once it loads
// route service docs: https://project-osrm.org/docs/v5.24.0/api/#route-service
async function drawRoute() {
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

  drawOnward(placeAtStart);
  if (mode === "transit") return;

  try {
    // this api wants longitude first
    const url = routeServers[mode] +
      user.lng + "," + user.lat + ";" + target.lng + "," + target.lat +
      "?overview=full&geometries=geojson";

    const response = await fetch(url);
    const data = await response.json();

    // ignore it if you skipped while it was loading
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

// grey route from the place on to where you're heading
async function drawOnward(place) {
  map.getSource("onward").setData(lineBetween([]));
  if (destination === null || place.isDestination || mode === "transit") return;

  try {
    const url = routeServers[mode] +
      place.lng + "," + place.lat + ";" + destination.lng + "," + destination.lat +
      "?overview=full&geometries=geojson";
    const data = await (await fetch(url)).json();
    if (target === place) map.getSource("onward").setData(lineBetween(data.routes[0].geometry.coordinates));
  } catch (error) {
    // no grey line then, not a big deal
  }
}

// removes the part of the route you've already walked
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

// keeps updating your position as you move
// https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/watchPosition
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

      if (watchId === null) return; // you've arrived

      if (following) {
        recentre();
      }

      // only get a new route every 100m
      const moved = getDistance(user.lat, user.lng, routeFrom.lat, routeFrom.lng);
      if (mode === "transit" || moved >= rerouteDistance) {
        drawRoute();
      }
    },
    () => {},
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


// ---------- gps status ----------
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


// ---------- keep the screen on ----------

// location stops when the screen locks, so keep it on during a trip
// based on: https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API
async function keepScreenOn() {
  if (!("wakeLock" in navigator) || wakeLock !== null) return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch (error) {}
}

function letScreenSleep() {
  if (wakeLock !== null) {
    wakeLock.release();
    wakeLock = null;
  }
}

// ask again when you come back to the app
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && watchId !== null) {
    keepScreenOn();
  }
});


// ---------- compass ----------

// iphones need permission for the compass
// based on: https://developer.mozilla.org/en-US/docs/Web/API/DeviceOrientationEvent/requestPermission_static
function askForCompass() {
  if (typeof DeviceOrientationEvent !== "undefined" &&
      typeof DeviceOrientationEvent.requestPermission === "function") {
    DeviceOrientationEvent.requestPermission().catch(() => {});
  }
}

// iphones give webkitCompassHeading, android gives alpha
// https://developer.mozilla.org/en-US/docs/Web/API/DeviceOrientationEvent
function onCompass(event) {
  let heading = null;
  if (typeof event.webkitCompassHeading === "number") {
    heading = event.webkitCompassHeading; // iphone
  } else if (event.absolute && event.alpha !== null) {
    heading = (360 - event.alpha) % 360; // android
  }
  if (heading === null) return;

  compassHeading = heading;

  // turn the cone
  if (userMarker !== null) {
    userMarker.getElement().classList.add("has-heading");
    userMarker.setRotation(heading);
  }

  // don't turn the map too often
  const now = Date.now();
  if (!following || map === null || huntScreen.hidden || huntScreen.classList.contains("preview") || now - lastTurn < 400) return;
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
  "opera house", "town hall", "playhouse", // before "hall" and "house" so these win
  "castle", "manor", "hall", "house", "villa", "terrace",
  "mill", "warehouse", "canal", "railway station", "viaduct", "bridge", "factory", "dock",
  "library", "theatre", "cinema", "museum", "baths", "park", "fort", "cemetery",
  "school", "hotel", "bank", "market", "prison", "tower"
];

// types that are too vague to use as a clue
const vagueKinds = ["building", "structure", "organization", "organisation", "wikimedia", "settlement", "geographic"];

// finds the first type of place word in the text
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
  const betterWords = { "public house": "pub", "baths": "bathhouse" };
  return betterWords[best] || best;
}

function withArticle(word) {
  return (/^[aeiou]/i.test(word) ? "an " : "a ") + word;
}

// 1712 -> "1700s", 1906 -> "1900s"
function roughDate(year) {
  if (year < 1800) return Math.floor(year / 100) * 100 + "s";
  return Math.floor(year / 10) * 10 + "s";
}

// asks wikidata what type of place it is and how old it is
// written using https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual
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

      // keep the earliest year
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

// works out the clues for a place
async function startClues(place) {
  clues = [];
  showClues();
  if (place.isDestination) return;

  const happened = !place.art && hasAnyWord(place.description + " " + place.name, themes.interesting);

  // art from openstreetmap: the clues come from its own tags
  const facts = place.art && !place.art.hasWiki
    ? { kind: null, year: place.art.year, isEvent: false }
    : await getPlaceFacts(place);

  // ignore it if you've moved on to another place
  if (place !== target) return;

  // clue 1: what type of place it is
  let kindClue = null;
  const word = firstKindWord(place.name) || firstKindWord(place.description || "");
  if (place.art) {
    kindClue = place.art.type === "Street art" ? "It's street art" : "It's " + withArticle(place.art.type.toLowerCase());
  } else if (happened || facts.isEvent) {
    kindClue = "Something happened here";
  } else if (word) {
    kindClue = "It's " + withArticle(word);
  } else if (facts.kind) {
    kindClue = "It's " + withArticle(facts.kind.toLowerCase());
  }

  // clue 2: how old it is
  let ageClue = null;
  if (facts.year !== null) {
    ageClue = (happened || facts.isEvent ? "It happened in the " : "It dates from the ") + roughDate(facts.year);
  }

  // first clue halfway there, second near the end
  // (on short trips the 2nd clue comes later so they don't both show at the start)
  const halfway = tripMetres * 0.5;
  const nearlyThere = Math.min(lastClueDistance, halfway * 0.5);
  if (kindClue) clues.push({ text: kindClue, unlockAt: halfway, shown: false });
  if (ageClue) clues.push({ text: ageClue, unlockAt: nearlyThere, shown: false });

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

// shows the clues, newest first
function showClues() {
  const shown = clues.filter(clue => clue.shown).reverse();
  document.getElementById("clues").replaceChildren(...shown.map(clue => {
    const item = document.createElement("li");
    item.className = "clue";
    item.textContent = clue.text;
    return item;
  }));


  if (map !== null) fitMapPadding();
}


// ---------- you found it ----------

function arrive() {
  stopTracking();

  // made it to where you were heading
  if (target.isDestination) {
    const name = destination.name;
    clearDestination();
    goHome();
    setStatus("You made it to " + name + ".");
    return;
  }

  saveFind(target, tripMetres);

  // load the story behind the "you found it" screen
  showStory(getFinds().find(f => f.wiki === target.wiki));
  showFound();

  // offer to carry on to where you're heading
  const carryOn = document.getElementById("carry-on-button");
  carryOn.hidden = destination === null;
  if (destination !== null) carryOn.textContent = "Carry on to " + destination.name;
}

const found = document.getElementById("found");
const appBox = document.querySelector(".app");
const themeColour = document.querySelector('meta[name="theme-color"]');

function showFound() {
  found.classList.remove("opening");
  found.hidden = false;
  appBox.inert = true;
  themeColour.content = "#ff4d2e";

  // no happy buzz at places where people died
  const sad = hasAnyWord(target.name + " " + (target.description || ""), sadWords);
  if (navigator.vibrate && !sad) navigator.vibrate([90, 70, 180]);

  document.getElementById("found-title").focus();
}

// fades the orange screen out to show the story
function revealStory() {
  if (found.hidden || found.classList.contains("opening")) return;

  found.classList.add("opening");
  setTimeout(hideFound, reduceMotion.matches ? 0 : 400);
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

// 1 -> "1st", 2 -> "2nd", 23 -> "23rd"
// adapted from jlbruno's ordinal function, explained at
// https://leancrew.com/all-this/2020/06/ordinal-numerals-and-javascript/
function ordinal(number) {
  const endings = ["th", "st", "nd", "rd"];
  const lastTwo = number % 100;
  return number + (endings[(lastTwo - 20) % 10] || endings[lastTwo] || endings[0]);
}

// words that mean a story is about people dying or getting hurt
// ("died" isn't in here because loads of normal stories say "the owner died in 1850")
const sadWords = ["massacre", "bombing", "attack", "killed", "murder", "disaster",
                  "explosion", "riot", "shooting", "execution", "deaths"];

function showStory(place) {
  showingWiki = place.wiki;
  document.getElementById("place-note").hidden = true;
  document.getElementById("carry-on-button").hidden = true;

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
  const source = document.getElementById("place-source");

  showScreen(storyScreen);

  // art with no wikipedia page gets a short card instead
  if (place.art && !place.art.hasWiki) {
    source.href = "https://www.openstreetmap.org/" + place.wiki.slice(4);
    source.textContent = "From OpenStreetMap. See it on the map";
    showArtCard(place);
    return;
  }

  source.href = "https://en.wikipedia.org/wiki/" + encodeURIComponent(place.wiki);
  source.textContent = "From Wikipedia. Read more";
  loadStory(place.wiki);
  loadOldPicture(place.wiki);
}

// reads the story out loud using the phone's built in voice
// based on: https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis
const listenButton = document.getElementById("listen-button");
listenButton.hidden = !("speechSynthesis" in window);

function listen() {
  if (speechSynthesis.speaking) {
    stopListening();
    return;
  }

  const name = document.getElementById("place-name").textContent;
  const story = document.getElementById("place-story").innerText;

  // one sentence at a time, because chrome stops long ones half way
  // (also splits at new lines so headings get a pause)
  const sentences = (name + "\n" + story).match(/[^.!?\n]+[.!?]*/g) || [];
  const voice = speechSynthesis.getVoices().find(v => v.lang === "en-GB");

  sentences.forEach((sentence, i) => {
    const line = new SpeechSynthesisUtterance(sentence.trim());
    line.lang = "en-GB";
    if (voice) line.voice = voice;
    if (i === sentences.length - 1) line.onend = () => { listenButton.textContent = "Listen"; };
    speechSynthesis.speak(line);
  });

  listenButton.textContent = "Stop";
}

function stopListening() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  listenButton.textContent = "Listen";
}

// short card for art: who made it, when, and the description if there is one
function showArtCard(place) {
  const art = place.art;
  const lines = [];

  let made = art.type;
  if (art.artist) made += " by " + art.artist;
  if (art.year) made += ", " + art.year;
  lines.push(made + ".");
  lines.push(art.about || "There's no write-up for this one yet, so have a proper look while you're here.");

  const parts = lines.map((text, i) => {
    const p = document.createElement("p");
    p.textContent = text;
    if (i === 0) p.className = "story-lede";
    return p;
  });
  document.getElementById("place-story").replaceChildren(...parts);

  const image = document.getElementById("place-image");
  if (art.image) {
    image.src = art.image;
    image.hidden = false;
  }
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

// finds the "== History ==" part of the article
function getHistorySection(text) {
  const heading = text.match(/\n== *(History|Background|Origins?)[^=\n]*==\n/i);
  if (!heading) return "";

  const rest = text.slice(heading.index + heading[0].length);
  const next = rest.search(/\n== [^=]/);
  const section = next === -1 ? rest : rest.slice(0, next);

  return section.replace(/^=+.*=+$/gm, "");
}

// loads the start of the article and its history section
// uses https://www.mediawiki.org/wiki/Extension:TextExtracts
// and https://www.mediawiki.org/wiki/Extension:PageImages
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

    // ignore it if a different story is open now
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
      if (i === 0) p.className = "story-lede";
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

    // give a heads up before a sad story, instead of it being a surprise
    document.getElementById("place-note").hidden = !hasAnyWord(openingParagraphs.join(" "), sadWords);

    if (page.thumbnail && image.hidden) {
      image.src = page.thumbnail.source;
      image.hidden = false;
    }
  } catch (error) {
    if (wikiTitle !== showingWiki) return;
    setStoryMessage("Couldn't load the story. Check your connection.");
  }
}

// looks for an old picture of the place (a caption with an old year in it)
// wikipedia media list: https://en.wikipedia.org/api/rest_v1/
async function loadOldPicture(wikiTitle) {
  try {
    const url = "https://en.wikipedia.org/api/rest_v1/page/media-list/" + encodeURIComponent(wikiTitle);
    const response = await fetch(url);
    if (!response.ok) return;
    const data = await response.json();

    if (wikiTitle !== showingWiki) return;

    const old = data.items.find(item => {
      if (item.type !== "image" || !item.srcset || item.leadImage || !item.caption) return false;
      const caption = item.caption.text;
      return /\b(1[5-8]\d\d|19[0-5]\d)\b/.test(caption) && hasAnyWord(caption, oldPictureWords);
    });

    if (old) {
      document.getElementById("old-view-image").src = "https:" + old.srcset[0].src;
      document.getElementById("old-view-caption").textContent = old.caption.text.replace(/\[\d+\]/g, "");
      document.getElementById("old-view").hidden = false;
    }
  } catch (error) {}
}


// ---------- finds screen ----------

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

  // flat map. two fingers to move it so one finger still scrolls the page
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

    // fade the map in once it's loaded instead of showing an empty box
    mapBox.classList.add("loading");
    findsMap.once("idle", () => mapBox.classList.remove("loading"));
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


// ---------- buttons ----------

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

// test button only shows if the address ends in ?test
document.getElementById("test-arrive").hidden = !new URLSearchParams(location.search).has("test");

// resize the map if the phone is turned
window.addEventListener("resize", () => {
  if (map !== null && !huntScreen.hidden && !huntScreen.classList.contains("preview")) fitMapPadding();
});

function goHome() {
  stopTracking();
  setStatus("");
  showHomeSummary();
  showScreen(homeScreen);

  // clear the trip off the map and zoom back out
  if (map === null) return;
  userMarker.remove();
  beaconMarker.remove();
  map.getSource("route")?.setData(lineBetween([]));
  map.getSource("route-guess")?.setData(lineBetween([]));
  map.getSource("onward")?.setData(lineBetween([]));
  destMarker.remove();
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  const spot = user || getHomeSpot();
  map.easeTo({ center: [spot.lng, spot.lat], zoom: 15.6, pitch: mapTilt, duration: 1000 });
  spinning = true; // spins again once it's zoomed out
}

document.getElementById("back-button").addEventListener("click", goHome);

// carry on from the place to where you're heading
document.getElementById("carry-on-button").addEventListener("click", () => {
  target = {
    name: destination.name,
    wiki: "destination",
    lat: destination.lat,
    lng: destination.lng,
    isDestination: true,
    distance: getDistance(user.lat, user.lng, destination.lat, destination.lng)
  };
  tripMetres = target.distance;
  showHunt();
});

// ---------- going somewhere ----------
// searches openstreetmap for where you typed (only when you press search, not on every key,
// because the free server asks for that)
// based on: https://nominatim.org/release-docs/latest/api/Search/
// usage rules: https://operations.osmfoundation.org/policies/nominatim/
const whereInput = document.getElementById("where-input");
const whereResults = document.getElementById("where-results");
const whereClear = document.getElementById("where-clear");

document.getElementById("where-form").addEventListener("submit", async event => {
  event.preventDefault();
  const text = whereInput.value.trim();
  if (text === "") return;
  whereInput.blur();

  // look near you first
  const near = user || getHomeSpot();
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=4" +
    "&viewbox=" + (near.lng - 0.3) + "," + (near.lat + 0.2) + "," + (near.lng + 0.3) + "," + (near.lat - 0.2) +
    "&q=" + encodeURIComponent(text);

  whereResults.hidden = false;
  whereResults.replaceChildren(resultLine("Searching..."));

  try {
    const results = await (await fetch(url)).json();
    if (results.length === 0) {
      whereResults.replaceChildren(resultLine("Couldn't find that. Try a street or a station."));
      return;
    }
    whereResults.replaceChildren(...results.map(result => {
      const button = document.createElement("button");
      button.type = "button";
      // first bit of the address is enough, the full thing is really long
      button.textContent = result.display_name.split(", ").slice(0, 3).join(", ");
      button.addEventListener("click", () => {
        setDestination({ name: result.name || button.textContent.split(",")[0], lat: Number(result.lat), lng: Number(result.lon) });
      });
      return button;
    }));
  } catch (error) {
    whereResults.replaceChildren(resultLine("Couldn't search. Check your connection."));
  }
});

function resultLine(text) {
  const line = document.createElement("p");
  line.className = "quiet";
  line.textContent = text;
  return line;
}

// with a destination the time buttons aren't needed
function setDestination(place) {
  destination = place;
  whereInput.value = place.name;
  whereResults.hidden = true;
  whereClear.hidden = false;
  document.getElementById("time-choices").hidden = true;
}

function clearDestination() {
  destination = null;
  whereInput.value = "";
  whereResults.hidden = true;
  whereClear.hidden = true;
  document.getElementById("time-choices").hidden = false;
}

whereClear.addEventListener("click", clearDestination);
document.getElementById("story-home-button").addEventListener("click", goHome);
listenButton.addEventListener("click", listen);
document.getElementById("finds-back-button").addEventListener("click", goHome);

document.getElementById("again-button").addEventListener("click", () => {
  goHome();
  findSomewhere();
});

document.getElementById("finds-button").addEventListener("click", showFinds);
document.getElementById("story-finds-button").addEventListener("click", showFinds);

showHomeSummary();

// show home first so the map gets the right size
showScreen(homeScreen);
if (typeof maplibregl !== "undefined") createMap();
