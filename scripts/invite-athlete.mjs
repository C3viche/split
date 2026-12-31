import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const cf = './node_modules/.bin/cf'
const dashboard = 'split-dashboard'
const emailSchema = z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email().refine(email => !email.endsWith('@example.org')))

function runCli(command, args) {
    const operation = command === 'gh' ? 'read the production D1 ID from GitHub' : args.slice(0, 3).join(' ')
    try {
        const output = execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
        return command === 'gh' ? output : JSON.parse(output)
    } catch {
        // CLI errors can echo query parameters. Keep invite addresses out of terminal output.
        throw new Error(`Could not ${operation}. Check CLI authentication and access, or whether the email is already on the roster.`)
    }
}

export function inviteAthlete(input, run = runCli) {
    const email = emailSchema.safeParse(input)
    if (!email.success) throw new Error('Enter one valid invitation email. Demo addresses are reserved.')

    const db = z.uuid().safeParse(run('gh', ['variable', 'get', 'SPLIT_D1_ID', '--env', 'production', '--repo', 'C3viche/split']))
    if (!db.success) throw new Error('GitHub production SPLIT_D1_ID must be a database UUID.')

    // The project config requires an explicit mode. Garmin mode evaluates without release environment variables.
    const cloud = (...args) => run(cf, [...args, '--mode', 'garmin'])
    const deployments = cloud('workers', 'deployments', 'list', '--worker', dashboard, '--per-page', '1')
    const versions = (deployments.deployments ?? deployments)[0]?.versions
    if (versions?.length !== 1 || versions[0].percentage !== 100 || !z.uuid().safeParse(versions[0].version_id).success) {
        throw new Error('Expected one active production dashboard version at 100%.')
    }
    const active = cloud('workers', 'versions', 'get', versions[0].version_id, '--worker', dashboard)
    if (
        !active.bindings?.some(binding => binding.name === 'DB' && binding.type === 'd1' && (binding.id ?? binding.database_id) === db.data)
    ) {
        throw new Error('GitHub production database does not match the deployed dashboard binding.')
    }

    const athlete = randomUUID()
    const batch = [
        { sql: "INSERT INTO users (athlete_id,email,role) VALUES (?,?,'member')", params: [athlete, email.data] },
        {
            sql: "INSERT INTO athlete_settings (athlete_id,visibility,share_routes,share_health_metrics,hide_ends) VALUES (?,'private',0,0,0)",
            params: [athlete],
        },
        {
            sql: 'SELECT role,visibility,share_routes,share_health_metrics FROM users JOIN athlete_settings USING (athlete_id) WHERE athlete_id=?',
            params: [athlete],
        },
    ]
    const result = cloud('d1', 'query', db.data, '--batch', JSON.stringify(batch))
    const profile = result?.[2]?.results?.[0]
    if (
        !Array.isArray(result) ||
        result.length !== batch.length ||
        !result.every(query => query.success === true) ||
        profile?.role !== 'member' ||
        profile.visibility !== 'private' ||
        profile.share_routes !== 0 ||
        profile.share_health_metrics !== 0
    ) {
        throw new Error('Could not verify the new roster entry. Check the production roster before retrying.')
    }
    return athlete
}

if (import.meta.main) {
    try {
        let input
        if (process.stdin.isTTY) {
            const prompt = createInterface({ input: process.stdin, output: process.stderr })
            try {
                input = await prompt.question('Email to add to the production Split roster: ')
            } finally {
                prompt.close()
            }
        } else {
            input = readFileSync(0, 'utf8')
        }
        inviteAthlete(input)
        console.log('Added a private athlete to the production Split roster. They can sign in once Cloudflare Access allows their email.')
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
