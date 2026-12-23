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

// Workers refuse this before any request leaves. It has broken sign-in and the scheduled import.
const workerRedirect = {
    selector: "Property[key.name='redirect'][value.value='error']",
    message: "Workers reject redirect:'error'. Use redirect:'manual' and treat a non-2xx reply as a failure.",
}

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
        rules: { 'no-restricted-syntax': ['error', workerRedirect] },
    },
    // A later block replaces the rule, so this one repeats the redirect entry.
    {
        files: ['worker/**/*.ts'],
        ignores: ['worker/store.ts', 'worker/fixture.ts', 'worker/**/*.test.ts'],
        rules: { 'no-restricted-syntax': ['error', workerRedirect, ...oneOwner] },
    },
]
