import { readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'

const ids = ['mia','eli','zoe','dev']
const emails = readFileSync(0,'utf8').trim().toLowerCase().split(/\s+/)
if(emails.length !== ids.length || new Set(emails).size !== ids.length ||
    emails.some(email=>!z.email().safeParse(email).success || email.endsWith('@example.org'))) {
    throw Error('Supply four distinct invitation emails, one per line.')
}
// Only the first seed can claim a mapping. Conflicts abort instead of reassigning a user.
const rows = ids.map((id,i)=>"('"+id+"','"+emails[i].replaceAll("'","''")+"','"+(i===0?'admin':'member')+"')")
const sql = 'INSERT INTO users(athlete_id,email,role) VALUES '+rows.join(',')+';\n'+
    "INSERT INTO athlete_settings(athlete_id) SELECT athlete_id FROM users WHERE true ON CONFLICT DO NOTHING;\n"
writeFileSync('.private/seed.sql',sql,{flag:'wx',mode:0o600})
