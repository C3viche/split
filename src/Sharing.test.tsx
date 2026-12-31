import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OwnGroup } from './account'
import { SharingAsk, unchosen } from './Sharing'

const group = (id: string, chosen: boolean) => ({ id, name: id === 'club' ? 'Training club' : 'Trail friends', chosen }) as OwnGroup

describe('the question about a group', () => {
    it('asks only about the groups with no choice yet', () => {
        expect(unchosen([group('club', true), group('trail', false)]).map(({ id }) => id)).toEqual(['trail'])
        expect(unchosen([group('club', true)])).toEqual([])
    })
    it('says nothing is seen yet and leads to the choices of that group', () => {
        const html = renderToStaticMarkup(<SharingAsk groups={[group('trail', false)]} choose={() => {}} later={() => {}} />)
        expect(html).toContain('Trail friends can see nothing of your training until you choose')
        expect(html).toContain('Choose what to share')
        expect(html).toContain('Not now')
    })
    it('names the group on each button when there are several', () => {
        const html = renderToStaticMarkup(
            <SharingAsk groups={[group('club', false), group('trail', false)]} choose={() => {}} later={() => {}} />,
        )
        expect(html).toContain('Choose for Training club')
        expect(html).toContain('Choose for Trail friends')
    })
})
