import { BlockType } from './config.js';

// Unified block editor — replaces 3 near-identical edit functions.

const EDITOR_CONFIG = {
    [BlockType.NUMBER]: {
        placeholder: '0',
        inputMode: 'decimal',
        inputWidth: null,
        emptyValue: '',
        emptyDisplay: '?',
        validate(input) {
            let value = input.value.replace(/[^0-9.\-]/g, '');
            const parts = value.split('.');
            if (parts.length > 2) value = parts[0] + '.' + parts.slice(1).join('');
            if (value.indexOf('-') > 0) {
                value = value.replace(/-/g, '');
                if (input.value.startsWith('-')) value = '-' + value;
            }
            const minusCount = (value.match(/-/g) || []).length;
            if (minusCount > 1) value = '-' + value.replace(/-/g, '');
            input.value = value;
        },
    },
    [BlockType.VARIABLE]: {
        placeholder: 'x',
        inputMode: null,
        inputWidth: null,
        emptyValue: '_',
        emptyDisplay: '',
        validate: null,
    },
    [BlockType.CONCEPT]: {
        placeholder: 'concept',
        inputMode: null,
        inputWidth: '100px',
        emptyValue: '_',
        emptyDisplay: '',
        validate: null,
    },
};

/**
 * Start inline editing for a number, variable, or concept block.
 * @param {HTMLElement} block - The DOM block element.
 * @param {Function} addConnectionPoints - Callback to re-add connection points.
 */
export function editBlock(block, addConnectionPoints) {
    const type = block.dataset.type;
    const cfg = EDITOR_CONFIG[type];
    if (!cfg) return;
    if (block.classList.contains('editing')) return;

    block.classList.add('editing');

    const currentValue = block.dataset.value || '';
    const displayValue = currentValue === '_' ? '' : currentValue;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'block-input';
    input.value = type === BlockType.NUMBER ? currentValue : displayValue;
    input.placeholder = cfg.placeholder;
    if (cfg.inputMode) input.inputMode = cfg.inputMode;
    if (cfg.inputWidth) input.style.width = cfg.inputWidth;

    if (cfg.validate) {
        input.addEventListener('input', () => cfg.validate(input));
    }

    block.textContent = '';
    block.appendChild(input);
    addConnectionPoints(block, type);

    input.focus();
    input.select();

    const finishEdit = () => {
        const newValue = input.value.trim();
        block.classList.remove('editing');
        block.innerHTML = '';

        if (type === BlockType.NUMBER) {
            if (newValue) {
                block.dataset.value = newValue;
                block.textContent = newValue;
            } else {
                block.dataset.value = cfg.emptyValue;
                block.textContent = cfg.emptyDisplay;
            }
        } else {
            if (newValue) {
                block.dataset.value = newValue;
                block.textContent = newValue;
            } else {
                block.dataset.value = cfg.emptyValue;
                block.textContent = cfg.emptyDisplay;
            }
        }

        addConnectionPoints(block, type);
    };

    input.addEventListener('blur', finishEdit);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            input.blur();
        } else if (e.key === 'Escape') {
            input.value = type === BlockType.NUMBER ? currentValue : displayValue;
            input.blur();
        }
    });

    // Prevent drag while editing
    input.addEventListener('mousedown', (e) => e.stopPropagation());
}
