# Profiles, groups and settings

The owner approved the feature design. This records how it is built.

## Goal

Members edit their own profile, the admin manages groups from the app, and one Settings screen holds everything a member can change.

## Approaches considered

**Photo storage.** D1 blobs would be transactional but grow the database. A public bucket or signed URLs would let a link outlive the entitlement. Chosen: private R2 behind `GET /api/photos/:key`, which checks entitlement on every request.

**Photo cleanup.** Cleanup in application code misses account deletion by an older Worker. Chosen: D1 triggers that queue the old object in the existing `cleanup` table on replace, remove and account deletion.

**Sharing when membership changes.** Keeping visibility purely account-wide would mean that adding someone who already shares with "My groups" exposes them to new people without any action of theirs. Chosen: each membership has a `shared` switch. Existing memberships are migrated to on, new ones start off. The account privacy level still decides what is shared.

**Goals.** `members.goal` is per group, cannot exist without a group, and would have to be copied on every new membership. Chosen: one goal per member in `users.goal`, backfilled from `members.goal`. The old column stays for the currently deployed code. The weekly distance no longer requires a race.

**Settings layout.** More modals would keep the controls scattered. Chosen: a Settings view with tabs, addressed by the URL hash so reload and Back work. It reuses the existing connected-accounts dialog.

## Decisions

- Display name is required (1 to 40 characters). Full name is optional (80). Athlete IDs are never shown as names.
- Full name and photo are visible to yourself and to anyone who is in a group with you, whatever your training privacy level. Training data keeps following the privacy level and the per-group switch.
- The browser crops to a 256px square JPEG, which drops EXIF and location. The server accepts JPEG only, at most 512px and 200 KiB, and strips every metadata segment again.
- The admin creates, renames and deletes groups and adds or removes members. The admin sees display names and invitation emails of everyone invited, but full names and photos only of people in a shared group. There is no admin access to anyone's training data.
- Members already sharing with a group are visible to people the admin adds to it later. That is what "share with this group" means, and the admin screen says so.
- The admin can invite by email. This creates the same private rows as `scripts/invite-athlete.mjs`. Cloudflare Access still has to allow the address, by hand. An invitation can be cancelled only while the person has never signed in and has no data.
- Distance unit and theme (system, light, dark) are stored per member.

## Non-goals

Notifications, social features, new external services, editing Cloudflare Access from the app, deleting other members' accounts, changing emails or roles, renaming athlete IDs.

## Rollout

`migrations/0005_profiles.sql` only adds columns and triggers, so the deployed Worker keeps working after it runs. Apply the migration first, then merge. Merging deploys the Worker and runs no migrations.
