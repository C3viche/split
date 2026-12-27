# Where the files of the race course come from

- **courses/** Seventeen real courses. Routes, water, woods and towns are from [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL), heights from the [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS, which list their own sources. Heights in Tokyo are from the [Geospatial Information Authority of Japan](https://maps.gsi.go.jp/development/ichiran.html), and in Sydney from [Geoscience Australia](https://www.ga.gov.au), because Terrain Tiles counts the buildings there. The page keeps its visible "© OpenStreetMap" link.
- **athletes/** The cyclists and swimmers, made with Meshy like the runners, from pictures chosen by the owner of Split. The bikes are drawn by `bike.ts`.
- **landmarks/** and **runners/** Made with [Meshy](https://www.meshy.ai), the runners from pictures chosen by the owner of Split. `runners/N.jpg` is the paint of `runners/N.glb`. The two are separate files because the security policy lets no picture be read from inside another file.
- **objects.glb** What stands beside every course: trees, houses, towers, boats and whatever a race puts up. Some were made with Meshy, most by a script. Each is one unit tall, and its parts are runs of triangles that the page gives a color.
- **faces.jpg** and **fuel/** Pictures of the same models. The fuel has no brand.

What is not exact:

- Tokyo, Sydney, Berlin, Chicago and Cape Town are pieced together on streets from the organizers' own maps, tracks and closure lists, for 2026 or 2027. The exact start and finish of Chicago and Cape Town are estimated.
- Sydney runs more than twice along Anzac Parade and Moore Park. The passes are drawn beside each other, up to about 270 m from where they are.
- The road goes past the Brandenburg Gate and not through it, because roads are drawn wider than they are.
- Table Mountain is far lower than it is: heights above 120 m are squeezed to a quarter in Cape Town.
- Paris-Roubaix is the 170 km ride for amateurs, from the organizers' track of 2026. Cobbles are not drawn.
- Swims are drawn by hand through chosen points, without currents. Escape from Alcatraz is sold as 1.5 miles; its line here is about 1.9 miles on the map, and the page counts 1.5.
- The two Bosphorus bridges share one model.
- New York is pieced together from streets through chosen points and was not checked against the official map.
- Jungfrau ends at Eigergletscher.
- Hills are drawn taller than they are, each course by its own `tall`. On Big Sur, land above 300 m is flattened.
- Heights on bridges are set by hand, and so are some of the town and city areas. Single trees, houses, boats and crowds are made up. The houses are of the kind a place is known for.

After changing a course run `node scripts/course-outlines.mjs`, which remakes the small lines in the list of courses.
