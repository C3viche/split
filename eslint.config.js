import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import hooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

// SQL that changes a stored workout. Only store.ts keeps its recording object, analysis, line and owner version in step.
const storedWrite = '/(UPDATE|INTO|DELETE FROM) +(activities|analysis|route_lines)\\b/i'
const oneOwner = [`Literal[value=${storedWrite}]`, `TemplateElement[value.raw=${storedWrite}]`].map(selector => ({
    selector,
    message: 'Change stored workouts only in worker/store.ts: use save(), or replaceRecording() for a corrected recording.',
}))

// A stored route may begin at someone's home. Only the files that save it and the one that cuts it for a viewer may open it.
const openRoute = {
    selector: "MemberExpression[property.name='forServer']",
    message: 'A stored route is opened only in worker/store.ts and worker/privacy.ts. Answers get routes from shareRoute().',
}

// Workers refuse this before any request leaves. It has broken sign-in and the scheduled import.
const workerRedirect = {
    selector: "Property[key.name='redirect'][value.value='error']",
    message: "Workers reject redirect:'error'. Use redirect:'manual' and treat a non-2xx reply as a failure.",
}

// Only Chrome gives a card its content's height this way. In Safari and Firefox every card collapsed onto the next.
const cardHeight = {
    selector: ':matches(Literal[value=/min-height: *min-content/], TemplateElement[value.raw=/min-height: *min-content/])',
    message: 'Safari and Firefox ignore min-height:min-content. Use height:min-content.',
}

const tests = ['**/*.test.{ts,tsx}']

export default [
    // The athlete's motion is kept as it came, so that a newer one can be put in with a small difference. Its types are in athlete.d.ts.
    { ignores: ['src/course/spartan/athlete.js'] },
    js.configs.recommended,
    // Type-aware rules read each file's own tsconfig. Worker .tsx tests are not part of one, so they get the default project.
    ...tseslint.configs.recommendedTypeChecked,
    {
        languageOptions: {
            parserOptions: {
                projectService: { allowDefaultProject: ['worker/*.test.tsx'] },
                tsconfigRootDir: import.meta.dirname,
            },
        },
        // No inline exceptions. A rule that does not fit is changed here, once, where it can be reviewed,
        // and a directive that tries to switch one off is reported rather than obeyed.
        linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
        rules: {
            '@typescript-eslint/ban-ts-comment': [
                'error',
                {
                    'ts-ignore': true,
                    'ts-nocheck': true,
                    'ts-check': false,
                    'ts-expect-error': true,
                },
            ],
            '@typescript-eslint/no-explicit-any': 'error',
            // Chosen from strictTypeChecked: each catches a real mistake and is cheap to satisfy.
            '@typescript-eslint/no-deprecated': 'error',
            '@typescript-eslint/no-unnecessary-condition': 'error',
            '@typescript-eslint/no-unnecessary-type-arguments': 'error',
            '@typescript-eslint/no-dynamic-delete': 'error',
            '@typescript-eslint/no-meaningless-void-operator': 'error',
            '@typescript-eslint/use-unknown-in-catch-callback-variable': 'error',
            '@typescript-eslint/return-await': ['error', 'in-try-catch'],
            // Left out of strictTypeChecked, and why:
            // - no-non-null-assertion: about 90 remain outside tests, each on a value just checked, found, or built in the
            //   same function (a Map entry after has(), a row after a length test). Where data could really be missing the
            //   code was rewritten under noUncheckedIndexedAccess, and tests use must(), which fails with a message.
            // - no-confusing-void-expression: `() => setState(x)` is how every handler here is written.
            // - restrict-plus-operands, restrict-template-expressions: numbers in text are how labels are built here.
            // - require-await: async stand-ins must return a promise to match the interface they replace.
            '@typescript-eslint/require-await': 'off',
            '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
        },
    },
    {
        files: ['src/**/*.{ts,tsx}'],
        languageOptions: { globals: globals.browser },
        plugins: { 'react-hooks': hooks },
        rules: {
            'react-hooks/rules-of-hooks': 'error',
            'react-hooks/exhaustive-deps': 'error',
            'no-restricted-syntax': ['error', cardHeight],
        },
    },
    // Tests read JSON from answers typed `any` by the platform, and stub modules. They still may not write `any`.
    {
        files: tests,
        rules: {
            '@typescript-eslint/no-unsafe-assignment': 'off',
            '@typescript-eslint/no-unsafe-member-access': 'off',
            '@typescript-eslint/no-unsafe-argument': 'off',
            '@typescript-eslint/no-unsafe-return': 'off',
            '@typescript-eslint/no-unsafe-call': 'off',
            '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
            '@typescript-eslint/unbound-method': 'off',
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
    {
        files: ['worker/**/*.ts'],
        ignores: ['worker/store.ts', 'worker/privacy.ts', 'worker/fixture.ts', 'worker/**/*.test.ts'],
        rules: { 'no-restricted-syntax': ['error', workerRedirect, ...oneOwner, openRoute] },
    },
]
