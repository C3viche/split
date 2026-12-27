# Where the files of the track come from

- **scenery.glb** Oak, birch and pine, each once to be seen from close by and once from far away. Made with [Meshy](https://www.meshy.ai) and made smaller by a script. Each is one unit tall, and its parts, trunk and crown, are runs of triangles that the page gives a color.
- **coach.glb** and **coach.jpg** The coach with the stopwatch, made with Meshy. The picture is the paint of the model. The two are separate files because the security policy lets no picture be read from inside another file.
- **gaits.json** The jog and the walk with the hands on the head, for the bones of the first runner. The jog is a movement from Meshy with the arms bent by a script, the walk is made by a script. `rest` is how the bones of that runner lie, so that the other seven can move the same way. Bones that no runner moves by themselves, such as the front of the face, are left out: they lie differently in each model.
- **people.bin** The three bodies of the crowd, made by a script.

The runners are those of the race course, in `src/course/files/runners`. The stands, the pavilion, the fence, the goals and everything else that is built are drawn by `buildings.ts`.
