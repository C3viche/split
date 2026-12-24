import type { SubmitEvent } from 'react'
import type { Account } from './account'
import type { Block } from './analysis/progress'
import { deviceZone, shift, todayIn } from './metrics'
import { mainRace } from './races'
import type { Run } from './Settings'
import { formatDay } from './ui'
import { formText } from './formText'

/** The most the server keeps for one athlete. */
const limit = 50
const offerWeeks = 16

/** The build-up to the main race, offered until race day passes, unless a block already covers some of it. */
export function offeredBlock(goal: Account['goal'], blocks: Block[], today: string): Omit<Block, 'id'> | undefined {
    const race = mainRace(goal.races, today),
        end = race?.date
    if (!end || end < today) return undefined
    const start = shift(end, 1 - offerWeeks * 7)
    if (blocks.some(block => block.start <= end && block.end >= start)) return undefined
    return { name: race.event.slice(0, 40).trim(), start, end }
}

const date = (day: string) => formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' })

function BlockForm({
    block,
    action,
    primary,
    save,
}: {
    block?: Omit<Block, 'id'>
    action: string
    primary?: boolean
    save: (body: Omit<Block, 'id'>, form: HTMLFormElement) => void
}) {
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const field = (name: string) => formText(data.get(name)).trim()
        save({ name: field('name'), start: field('start'), end: field('end') }, event.currentTarget)
    }
    return (
        <form className="inline" onSubmit={submit}>
            <label>
                Block name
                <input name="name" required maxLength={40} defaultValue={block?.name} />
            </label>
            <label>
                First day
                <input name="start" type="date" required defaultValue={block?.start} />
            </label>
            <label>
                Last day
                <input name="end" type="date" required defaultValue={block?.end} />
            </label>
            <button className={primary ? 'primary' : undefined}>{action}</button>
        </form>
    )
}

export function Blocks({ account, run, today = todayIn(deviceZone()) }: { account: Account; run: Run; today?: string }) {
    const { blocks, goal } = account
    const full = blocks.length >= limit
    const offer = full ? undefined : offeredBlock(goal, blocks, today)
    const failed = 'Could not save the block. The last day cannot be before the first, and a block can last up to two years.'
    return (
        <section aria-label="Training blocks">
            <h3>Training blocks</h3>
            <small>
                Blocks mark stretches of training on your mileage history. They cannot overlap. People who see your workouts can see them.
            </small>
            {offer && (
                <div className="block-offer">
                    <p>
                        <b>{offerWeeks} weeks to race day.</b> Change the dates if you like. Nothing is saved until you add it.
                    </p>
                    <BlockForm
                        key={JSON.stringify(offer)}
                        block={offer}
                        action="Add this block"
                        primary
                        save={body => void run('blocks', body, 'Block added.', failed)}
                    />
                </div>
            )}
            {blocks.length === 0 ? (
                <p>No blocks yet.</p>
            ) : (
                <ul className="people block-list">
                    {blocks.map(block => (
                        <li key={block.id}>
                            <div>
                                <b>{block.name}</b>
                                <small>
                                    {date(block.start)} to {date(block.end)}
                                </small>
                            </div>
                            <details key={JSON.stringify(block)}>
                                <summary aria-label={'Edit ' + block.name}>Edit</summary>
                                <BlockForm
                                    block={block}
                                    action="Save block"
                                    save={body => void run('blocks/' + encodeURIComponent(block.id), body, 'Block saved.', failed)}
                                />
                            </details>
                            <button
                                type="button"
                                aria-label={'Delete ' + block.name}
                                onClick={() => {
                                    if (confirm('Delete the block ' + block.name + '? Your workouts stay.'))
                                        void run('blocks/' + encodeURIComponent(block.id) + '/delete', {}, 'Block deleted.')
                                }}
                            >
                                Delete
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {full ? (
                <p>You have {limit} blocks, the most Split keeps. Delete one to add another.</p>
            ) : (
                <details className="block-add">
                    <summary>Add a block</summary>
                    <BlockForm
                        action="Add block"
                        save={(body, form) =>
                            void run('blocks', body, 'Block added.', failed).then(ok => {
                                if (ok) form.reset()
                            })
                        }
                    />
                </details>
            )}
        </section>
    )
}
