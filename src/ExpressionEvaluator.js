import { BlockType } from './config.js';

export class ExpressionEvaluator {
    parseAndEvaluate(blocks) {
        // Step 1: Identify fraction bars and their associated numerator/denominator
        const fractionBars = blocks.filter(b => b.dataset.type === BlockType.FRACTION);
        const fractionGroups = [];
        const usedBlocks = new Set();

        for (const bar of fractionBars) {
            const barLeft = parseFloat(bar.style.left);
            const barWidth = bar.offsetWidth || 50;
            const barCenterX = barLeft + barWidth / 2;
            const barTop = parseFloat(bar.style.top);

            const alignedBlocks = blocks.filter(b => {
                if (b === bar || b.dataset.type === BlockType.FRACTION) return false;
                if (b.dataset.type === BlockType.OPERATOR && b.dataset.value === '=') return false;

                const bLeft = parseFloat(b.style.left);
                const bWidth = b.offsetWidth || 50;
                const bCenterX = bLeft + bWidth / 2;

                return Math.abs(bCenterX - barCenterX) < Math.max(barWidth, 60);
            });

            const numerator = alignedBlocks.filter(b => parseFloat(b.style.top) < barTop);
            const denominator = alignedBlocks.filter(b => parseFloat(b.style.top) > barTop);

            if (numerator.length > 0 && denominator.length > 0) {
                fractionGroups.push({ bar, centerX: barCenterX, numerator, denominator });
                usedBlocks.add(bar);
                numerator.forEach(b => usedBlocks.add(b));
                denominator.forEach(b => usedBlocks.add(b));
            }
        }

        // Step 2: Remaining blocks not part of any fraction
        const linearBlocks = blocks.filter(b => !usedBlocks.has(b));

        // Step 3: Combined element list sorted by x position
        const elements = [];

        linearBlocks.forEach(b => {
            elements.push({ type: 'block', block: b, x: parseFloat(b.style.left) });
        });

        fractionGroups.forEach(fg => {
            elements.push({ type: 'fraction-group', group: fg, x: fg.centerX });
        });

        elements.sort((a, b) => a.x - b.x);

        // Step 4: Build expression string
        let expression = '';

        for (const elem of elements) {
            if (elem.type === 'block') {
                expression += this.blockToExpressionToken(elem.block);
            } else if (elem.type === 'fraction-group') {
                const numBlocks = [...elem.group.numerator].sort(
                    (a, b) => parseFloat(a.style.left) - parseFloat(b.style.left)
                );
                const denomBlocks = [...elem.group.denominator].sort(
                    (a, b) => parseFloat(a.style.left) - parseFloat(b.style.left)
                );

                const numExpr = numBlocks.map(b => this.blockToExpressionToken(b)).join('');
                const denomExpr = denomBlocks.map(b => this.blockToExpressionToken(b)).join('');

                expression += `(${numExpr})/(${denomExpr})`;
            }
        }

        return this.safeEvaluate(expression);
    }

    blockToExpressionToken(block) {
        const type = block.dataset.type;
        const value = block.dataset.value;

        if (type === BlockType.NUMBER) {
            if (!value || value === '') throw new Error('Empty number block');
            return value;
        } else if (type === BlockType.VARIABLE) {
            if (value && value !== '_' && !isNaN(value)) return value;
            if (value && value !== '_') throw new Error(`Variable "${value}" has no numeric value`);
            throw new Error('Empty variable block');
        } else if (type === BlockType.OPERATOR) {
            if (['+', '-', '*', '/'].includes(value)) return value;
        } else if (type === BlockType.FRACTION) {
            return '/';
        } else if (type === BlockType.PAREN) {
            return value;
        }
        return '';
    }

    safeEvaluate(expression) {
        const sanitized = expression.replace(/[^0-9+\-*/().]/g, '');

        if (sanitized !== expression) throw new Error('Invalid characters in expression');
        if (sanitized === '') return null;

        try {
            const result = new Function(`return (${sanitized})`)();
            return result;
        } catch (e) {
            throw new Error('Invalid expression syntax');
        }
    }

    formatResult(value) {
        if (Number.isInteger(value)) return String(value);
        const rounded = Math.round(value * 1000000) / 1000000;
        return String(rounded);
    }
}
