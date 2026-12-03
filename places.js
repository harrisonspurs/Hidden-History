// backup places for when wikipedia can't be reached
// "wiki" = the wikipedia page title, the story loads from there
const places = [
  { name: "Ordsall Hall",                   wiki: "Ordsall_Hall",                   lat: 53.4693, lng: -2.2776, description: "Historic country house" },
  { name: "Salford Lads' Club",             wiki: "Salford_Lads'_Club",             lat: 53.4769, lng: -2.2744, description: "Recreational club" },
  { name: "Peel Park",                      wiki: "Peel_Park,_Salford",             lat: 53.4875, lng: -2.2706, description: "Urban park" },
  { name: "Working Class Movement Library", wiki: "Working_Class_Movement_Library", lat: 53.4842, lng: -2.2731, description: "Library" },
  { name: "Mamucium Roman fort",            wiki: "Mamucium",                       lat: 53.4760, lng: -2.2500, description: "Former Roman fort" },
  { name: "Peterloo",                       wiki: "Peterloo_Massacre",              lat: 53.4767, lng: -2.2458, description: "1819 massacre" },
  { name: "Guardian telephone exchange",    wiki: "Guardian_telephone_exchange",    lat: 53.4778, lng: -2.2414, description: "Underground telephone exchange" },
  { name: "1996 Manchester bombing",        wiki: "1996_Manchester_bombing",        lat: 53.4836, lng: -2.2433, description: "IRA attack" },
  { name: "St Ann's Church",                wiki: "St_Ann's_Church,_Manchester",    lat: 53.4817, lng: -2.2458, description: "Parish church" },
  { name: "Chetham's Library",              wiki: "Chetham's_Library",              lat: 53.4866, lng: -2.2439, description: "Library" },
  { name: "The Old Wellington Inn",         wiki: "The_Old_Wellington_Inn",         lat: 53.4847, lng: -2.2440, description: "Listed pub" },
  { name: "Alan Turing Memorial",           wiki: "Alan_Turing_Memorial",           lat: 53.4767, lng: -2.2360, description: "Memorial statue" },
  { name: "Elizabeth Gaskell's House",      wiki: "84_Plymouth_Grove",              lat: 53.4636, lng: -2.2211, description: "Historic house" },
  { name: "Victoria Baths",                 wiki: "Victoria_Baths",                 lat: 53.4600, lng: -2.2160, description: "Historical bathing venue" }
];

// backup street art for when the openstreetmap servers are down
// copied from openstreetmap (tourism=artwork, mural or graffiti) on 3 Dec 2026
// © OpenStreetMap contributors, https://www.openstreetmap.org/copyright
const backupArt = [
  { id: "node/1223174136",  name: "Banksy Street Artwork",                 type: "graffiti", artist: "Banksy",        year: "",     lat: 53.48328, lng: -2.23565, about: "" },
  { id: "node/4655437142",  name: "Inhuman barriers",                      type: "mural",    artist: "Never Crew",    year: "2016", lat: 53.48139, lng: -2.23213, about: "Made for Cities of Hope in Manchester, about immigration, in support of the local group Women Asylum Seekers Together." },
  { id: "node/11391418301", name: "PETERLOO",                              type: "mural",    artist: "Axel Void",     year: "",     lat: 53.48147, lng: -2.25332, about: "" },
  { id: "node/11665052701", name: "On The Sixth Day",                      type: "mural",    artist: "Mark Kennedy",  year: "",     lat: 53.48256, lng: -2.23663, about: "" },
  { id: "node/5789492052",  name: "By St Philip's Church, Salford",        type: "mural",    artist: "LS Lowry",      year: "",     lat: 53.48401, lng: -2.26266, about: "" },
  { id: "node/4494380540",  name: "The Tree of Knowledge",                 type: "mural",    artist: "Alan Boyson",   year: "1962", lat: 53.49537, lng: -2.27650, about: "", wiki: "The_Tree_of_Knowledge_(mural)" },
  { id: "node/8918619124",  name: "Portrait of Marcus Rashford",           type: "graffiti", artist: "Akse P19",      year: "",     lat: 53.43408, lng: -2.22999, about: "" },
  { id: "node/13392843704", name: "A Small Vital Flame (Margaret Ashton)", type: "mural",    artist: "Ethn-Lemo",     year: "",     lat: 53.43642, lng: -2.22750, about: "" },
  { id: "node/13392880085", name: "Donate To Your Local Foodbank",         type: "mural",    artist: "Oskarwitha.k",  year: "",     lat: 53.43852, lng: -2.23163, about: "" },
  { id: "node/13955592475", name: "Alan Turing Mural",                     type: "mural",    artist: "",              year: "",     lat: 53.42527, lng: -2.25448, about: "" }
];

// words for each option in the "Anything" dropdown
const themes = {
  anything:    [],
  interesting: ["massacre", "attack", "bombing", "riot", "disaster", "explosion", "battle",
                "siege", "fire", "protest", "strike", "crash", "flood", "exhibition",
                "underground", "secret", "hidden", "demolished", "site of"],
  churches:    ["church", "chapel", "cathedral", "abbey", "priory", "synagogue", "mosque"],
  pubs:        ["pub", "inn", "tavern", "public house", "brewery"],
  memorials:   ["memorial", "statue", "monument", "sculpture", "cenotaph"],
  houses:      ["hall", "house", "manor", "castle", "villa"],
  industry:    ["mill", "warehouse", "canal", "railway", "viaduct", "bridge", "factory", "dock", "docks", "locks"],
  art:         ["mural", "graffiti", "street art", "sculpture", "statue", "artwork", "public art", "installation"]
};
