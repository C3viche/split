import { drizzle } from 'drizzle-orm/d1'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const users = sqliteTable('users',{
    athleteId:text('athlete_id').primaryKey(),
    email:text().notNull().unique(),
    role:text({enum:['admin','member']}).notNull().default('member'),
    joined:integer({mode:'boolean'}).notNull().default(false),
})
const owner = () => text('athlete_id').notNull().references(()=>users.athleteId,{onDelete:'cascade'})
export const settings = sqliteTable('athlete_settings',{
    athleteId:owner().primaryKey(),
    revision:text().notNull().default('initial'),
    visibility:text({enum:['private','summary_only','group']}).notNull().default('private'),
    shareRoutes:integer('share_routes',{mode:'boolean'}).notNull().default(false),
    shareHealthMetrics:integer('share_health_metrics',{mode:'boolean'}).notNull().default(false),
    privacyZoneRadiusM:integer('privacy_zone_radius_m').notNull().default(300),
    /** JSON list, or null until the member chooses. */
    categories:text(),
})
export const tokens = sqliteTable('ingest_tokens',{
    id:text().primaryKey(),
    athleteId:owner(),
    hash:text().notNull().unique(),
    label:text().notNull(),
    createdAt:integer('created_at').notNull(),
    lastUsedAt:integer('last_used_at'),
    revokedAt:integer('revoked_at'),
})
export const audit = sqliteTable('audit_log',{
    actor:text().notNull(),
    action:text({enum:['settings','create','revoke','disconnect','delete']}).notNull(),
    timestamp:integer().notNull(),
})
export const connect = (db:D1Database) => drizzle(db)

export const connections=sqliteTable('connections',{id:text().primaryKey(),owner:text().notNull()})
export const pendingAuth=sqliteTable('pending_auth',{state:text().primaryKey(),owner:text().notNull()})
