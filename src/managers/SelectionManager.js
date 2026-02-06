export class SelectionManager {
    constructor() {
        this.selectedBlocks = new Set();
    }

    select(block, addToSelection = false) {
        if (!addToSelection) {
            this.deselectAll();
        }
        this.selectedBlocks.add(block);
        block.classList.add('selected');
    }

    deselect(block) {
        this.selectedBlocks.delete(block);
        block.classList.remove('selected');
    }

    deselectAll() {
        this.selectedBlocks.forEach(b => b.classList.remove('selected'));
        this.selectedBlocks.clear();
    }

    toggle(block) {
        if (this.selectedBlocks.has(block)) {
            this.deselect(block);
        } else {
            this.selectedBlocks.add(block);
            block.classList.add('selected');
        }
    }

    isSelected(block) {
        return this.selectedBlocks.has(block);
    }

    getSelected() {
        return Array.from(this.selectedBlocks);
    }

    selectAll(blocks) {
        blocks.forEach(block => {
            this.selectedBlocks.add(block);
            block.classList.add('selected');
        });
    }

    get size() {
        return this.selectedBlocks.size;
    }
}
