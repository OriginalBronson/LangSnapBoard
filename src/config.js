// Centralized configuration — no more magic numbers scattered across the codebase.

export const BlockType = {
    NUMBER: 'number',
    VARIABLE: 'variable',
    CONCEPT: 'concept',
    OPERATOR: 'operator',
    FRACTION: 'fraction',
    PAREN: 'paren',
};

export const CONFIG = {
    SNAP_DISTANCE: 30,
    SNAP_GAP: 5,

    PASTE_OFFSET_INITIAL: 20,
    PASTE_OFFSET_INCREMENT: 20,

    INITIAL_BLOCK_POSITION: { x: 30, y: 100 },
    BLOCK_CENTER_OFFSET: 25,
    BLOCK_SPACING: 10,

    AUTO_EDIT_DELAY: 50,
    AUTO_EVAL_DELAY: 100,

    TOAST_DURATION: 4000,
    TOAST_FADE_MS: 300,

    GROUP_COLORS: [
        '#9b59b6', // purple
        '#3498db', // blue
        '#e67e22', // orange
        '#1abc9c', // teal
        '#e91e63', // pink
        '#8bc34a', // lime
        '#00bcd4', // cyan
        '#ff5722', // deep orange
    ],

    OPERATOR_SYMBOLS: { '+': '+', '-': '\u2212', '*': '\u00d7', '=': '=' },

    SAVE_DEBOUNCE_MS: 1000,
    STORAGE_KEY: 'langsnap-board-state',
};
