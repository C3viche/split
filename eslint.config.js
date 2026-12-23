import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import hooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

// SQL that changes a stored workout. Only store.ts keeps its recording object, analysis and owner version in step.
const storedWrite = '/(UPDATE|INTO|DELETE FROM) +(activities|analysis)\\b/i'
const oneOwner = [`Literal[value=${storedWrite}]`, `TemplateElement[value.raw=${storedWrite}]`].map(selector => ({
    selector,
    message: 'Change stored workouts only in worker/store.ts: use save(), or replaceRecording() for a corrected recording.',
}))

export default [
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['src/**/*.{ts,tsx}'],
        languageOptions: { globals: globals.browser },
        plugins: { 'react-hooks': hooks },
        rules: {
            'react-hooks/rules-of-hooks': 'error',
            'react-hooks/exhaustive-deps': 'error',
        },
    },
    {
        files: ['worker/**/*.ts'],
        ignores: ['worker/store.ts', 'worker/fixture.ts', 'worker/**/*.test.ts'],
        rules: { 'no-restricted-syntax': ['error', ...oneOwner] },
    },
]
