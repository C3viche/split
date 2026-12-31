# Where the files of the race course come from

- **courses/** Twenty real courses. Routes, water, woods and towns are from [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL), heights from the [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS, which list their own sources. Heights in Tokyo are from the [Geospatial Information Authority of Japan](https://maps.gsi.go.jp/development/ichiran.html), and in Sydney from [Geoscience Australia](https://www.ga.gov.au), because Terrain Tiles counts the buildings there. The page keeps its visible "© OpenStreetMap" link.
- **athletes/** The cyclists and swimmers, made with Meshy like the runners, from pictures chosen by the owner of Split. The bikes are drawn by `bike.ts`.
- **landmarks/** and **runners/** Made with [Meshy](https://www.meshy.ai) or, for some landmarks, by a script, the runners from pictures chosen by the owner of Split. `runners/N.jpg` is the paint of `runners/N.glb`. The two are separate files because the security policy lets no picture be read from inside another file.
- **objects.glb** What stands beside every course: trees, houses, towers, boats and whatever a race puts up. Some were made with Meshy, most by a script. Each is one unit tall, and its parts are runs of triangles that the page gives a color.
- **faces.jpg** and **fuel/** Pictures of the same models. The fuel has no brand.

What is not exact:

- Tokyo, Sydney, Berlin, Chicago and Cape Town are pieced together on streets from the organizers' own maps, tracks and closure lists, for 2026 or 2027. The exact start and finish of Chicago and Cape Town are estimated.
- Pittsburgh and Jersey City follow the lines on the organizers' own maps, checked street by street against the official map of 2026 for Pittsburgh and the official list of turns of 2026 for Jersey City. The maps for 2027 were not out yet. Pittsburgh's line is from the map of 2025, which has the same streets.
- Jersey City's line runs down the middle of the streets and is 42.9 km long. The shortest way along them, which is how a course is measured, is 42.2 km. Both courses count as 42.195 km.
- Pittsburgh climbs about 246 m here and Jersey City about 74 m. Published figures disagree, from 95 to 450 m and from 43 to 116 m, because each smooths the heights in its own way.
- Where these two use the same or neighboring streets more than once, the passes are drawn beside each other: up to about 150 m from where they are along the Strip in Pittsburgh, and up to about 220 m in Jersey City.
- The landmarks of Pittsburgh and Jersey City are made by a script from plans in OpenStreetMap and published heights, and their details are by eye. They are drawn larger than they are. West End Bridge and Birmingham Bridge share one model, and so do the Three Sisters. The Duquesne Incline is fitted to the stretched hill.
- The landmarks of New York, Berlin and Boston that came later are drawn by a script like those of Pittsburgh, not made with Meshy: the Verrazzano-Narrows Bridge, the Queensboro Bridge, the Guggenheim Museum, the Victory Column and Old South Church. Places, directions and plans are from OpenStreetMap, heights and spans from Wikipedia. Truss, tower, dome and spire details are by eye, from photographs. So are the heights of the Queensboro Bridge.
- Sydney runs more than twice along Anzac Parade and Moore Park. The passes are drawn beside each other, up to about 270 m from where they are.
- The road goes past the Brandenburg Gate and not through it, because roads are drawn wider than they are.
- Table Mountain is far lower than it is: heights above 120 m are squeezed to a quarter in Cape Town.
- Paris-Roubaix is the 170 km ride for amateurs, from the organizers' track of 2026. Cobbles are not drawn.
- Swims are drawn by hand through chosen points, without currents. Escape from Alcatraz is sold as 1.5 miles; its line here is about 1.9 miles on the map, and the page counts 1.5.
- The two Bosphorus bridges share one model.
- New York is pieced together from streets through chosen points and was not checked against the official map.
- Jungfrau ends at Eigergletscher.
- The SoCal Spartan Super at Lake Perris follows the blue line of the organizer's map of January 2026, fitted to the roads of OpenStreetMap to about 5 to 15 m. The course of January 2027 may differ. Its 28 obstacles are the dots of that map; where they stand along the line is good to tens of metres. Heights come from Terrain Tiles and climb about 210 ft along this line, where the organizer's map says 477 ft (`climbM`, which is the organizer's), because its profile is jagged and ours is smooth. The line is 3 % shorter than the race, as a drawn line is (`lineLengthM`).
- Hills are drawn taller than they are, each course by its own `tall`. On Big Sur, land above 300 m is flattened.
- Heights on bridges are set by hand, and so are some of the town and city areas. Single trees, houses, boats and crowds are made up. The houses are of the kind a place is known for.

After changing a course run `node scripts/course-outlines.mjs`, which remakes the small lines in the list of courses.

## athlete/clips.glb
Thirteen motion clips (rotations only, 30 fps, one Mixamo skeleton, so they play on every runner) made with Meshy's animation library and text-to-motion, and baked together. The clips and what each is used for are listed in the athlete's notes in the sketch folder, `athlete/NOTES.md`.
