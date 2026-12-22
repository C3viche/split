import { readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'

const profiles = ['mia','eli','zoe','dev']
const emails = readFileSync(0,'utf8').trim().toLowerCase().split(/\r?\n/).map(line=>line.trim())
const requested = process.argv.slice(2)
const ids = requested.length ? requested : profiles.slice(0,emails.length)
if(ids.some(id=>!profiles.includes(id) && !z.uuid().safeParse(id).success) || new Set(ids).size !== ids.length ||
    emails.length !== ids.length || new Set(emails).size !== ids.length ||
    emails.some(email=>!z.email().safeParse(email).success || email.endsWith('@example.org'))) {
    throw Error('Supply one distinct invitation email per profile, one per line.')
}
// Only the first seed can claim a mapping. Conflicts abort instead of reassigning a user.
const rows = ids.map((id,i)=>"('"+id+"','"+emails[i].replaceAll("'","''")+"','"+(id==='mia'?'admin':'member')+"')")
const sql = 'INSERT INTO users(athlete_id,email,role) VALUES '+rows.join(',')+';\n'+
    "INSERT INTO athlete_settings(athlete_id) SELECT athlete_id FROM users WHERE athlete_id IN ("+
    ids.map(id=>"'"+id+"'").join(',')+") ON CONFLICT DO NOTHING;\n"
writeFileSync('.private/seed.sql',sql,{flag:'wx',mode:0o600})
