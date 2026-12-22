// The live parts help.md may place with `::name{…}` and the values it may name with `{{NAME}}`
// (rendered by src/pages/DocsPage.tsx). Plain data, so tests can check help.md uses only these.
export const HELP_PARTS = ['flow-demo', 'delivery', 'diagram', 'chunk-legend', 'section-modes', 'skill-buttons'] as const;
export type HelpPart = (typeof HELP_PARTS)[number];
export const HELP_VALUE_NAMES = ['CACHE_DATASET_PREFIX', 'ENGINE_SIZES'] as const;
