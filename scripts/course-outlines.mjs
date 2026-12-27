// Writes src/course/outlines.json from the course files: node scripts/course-outlines.mjs
import { readFileSync, writeFileSync } from 'node:fs'
const kinds = { suburb: 'Towns', city: 'City', coast: 'Coast', mountain: 'Mountains', forest: 'Forest' }
const outlines = ['boston', 'newyork', 'london', 'bigsur', 'jungfrau', 'rennsteig'].map(id => {
    const { name, look, climbM, ele } = JSON.parse(readFileSync(`src/course/files/courses/${id}.json`, 'utf8'))
    const shape = Array.from({ length: 49 }, (_, i) => Math.round(ele[Math.round((i / 48) * (ele.length - 1))]))
    return { id, name, kind: kinds[look], climbM, shape }
})
writeFileSync('src/course/outlines.json', '[\n' + outlines.map(course => JSON.stringify(course)).join(',\n') + '\n]\n')
