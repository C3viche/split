// Writes src/course/outlines.json from the course files: node scripts/course-outlines.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { courses } from '../src/data.ts'
const kinds = { suburb: 'Towns', city: 'City', coast: 'Coast', mountain: 'Mountains', forest: 'Forest' }
const outlines = courses.map(id => {
    const { name, sport, look, lengthM, climbM, ele, obstacles } = JSON.parse(readFileSync(`src/course/files/courses/${id}.json`, 'utf8'))
    const shape = Array.from({ length: 49 }, (_, i) => Math.round(ele[Math.round((i / 48) * (ele.length - 1))]))
    return { id, name, sport, kind: obstacles ? 'Obstacle race' : kinds[look], lengthM, climbM, shape, ...(obstacles ? { obstacles: true } : {}) }
})
writeFileSync('src/course/outlines.json', '[\n' + outlines.map(course => JSON.stringify(course)).join(',\n') + '\n]\n')
