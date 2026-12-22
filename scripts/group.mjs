import {readFileSync,writeFileSync} from 'node:fs'
import {z} from 'zod'
const label=z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N} ._-]+$/u)
const {group,name,members}=z.strictObject({
    group:z.string().regex(/^[a-z0-9-]{1,48}$/),name:label,
    members:z.array(z.strictObject({id:z.string().regex(/^[a-z0-9-]{1,64}$/),display:label})).min(1),
}).parse(JSON.parse(readFileSync(0,'utf8')))
const lines=[`INSERT INTO training_groups VALUES('${group}','${name}') ON CONFLICT(id) DO UPDATE SET name=excluded.name;`]
for(const {id,display} of members) {
    lines.push(`UPDATE users SET display_name='${display}' WHERE athlete_id='${id}';`,
        `INSERT INTO members(group_id,owner) VALUES('${group}','${id}') ON CONFLICT DO NOTHING;`)
}
writeFileSync('.private/group.sql',lines.join('\n'),{mode:0o600,flag:'wx'})
