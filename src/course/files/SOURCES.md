# Where the files of the race course come from

- **courses/** Six real courses. Routes, water, woods and towns are from [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL), heights from the [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS, which list their own sources. The page keeps its visible "© OpenStreetMap" link.
- **landmarks/** and **runners/** Made with [Meshy](https://www.meshy.ai), the runners from pictures chosen by the owner of Split. `runners/N.jpg` is the paint of `runners/N.glb`. The two are separate files because the security policy lets no picture be read from inside another file.
- **faces.jpg** and **fuel/** Pictures of the same models. The fuel has no brand.

What is not exact:

- New York is pieced together from streets through chosen points and was not checked against the official map.
- Jungfrau ends at Eigergletscher.
- Hills are drawn taller than they are, each course by its own `tall`. On Big Sur, land above 300 m is flattened.
- Heights on bridges are set by hand, and so are some of the town and city areas. Single trees and houses are made up.

After changing a course run `node scripts/course-outlines.mjs`, which remakes the small lines in the list of courses.
