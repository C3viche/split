# Where the files of the globe come from

Each picture covers the whole earth, with the date line at its left and right edge and the poles at the top and bottom. They hold numbers and not colors: `paint.ts` has the colors.

- **land.webp** What is land and what is water. Land and larger lakes in 1:50m are from [Natural Earth](https://www.naturalearthdata.com), which is in the public domain.
- **heights.webp** The height of the land, as the square root of its share of 6,500 m. From the [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS, which list [their own sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
- **ocean.webp** The waves of the sea. A picture of a model made with [Meshy](https://www.meshy.ai) by the owner of Split. The model itself is not here.

The streets are not here either. They come from the same map as the one under a workout's route, and the page keeps its visible "© OpenStreetMap" link.

What is not exact:

- Mountains are drawn far taller than they are, and the height lines on them stand 900 m apart.
- The waves are made up. They say nothing about the depth of the sea.
