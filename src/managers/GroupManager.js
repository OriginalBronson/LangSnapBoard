import { CONFIG } from '../config.js';

export class GroupManager {
    constructor() {
        this.groups = [];
        this.groupIdCounter = 0;
        this.colorIndex = 0;
    }

    /** Create a group from DOM block elements. Returns metadata for undo/toast. */
    createGroup(blocks) {
        const groupId = this.groupIdCounter++;
        const color = CONFIG.GROUP_COLORS[this.colorIndex % CONFIG.GROUP_COLORS.length];
        this.colorIndex++;

        const group = {
            id: groupId,
            blockIds: blocks.map(b => b.dataset.id),
            blocks: blocks,
            color: color
        };

        blocks.forEach(block => {
            block.dataset.groupId = groupId;
            block.classList.add('grouped');
            block.style.setProperty('--group-color', color);
        });

        this.groups.push(group);

        const hasEquals = blocks.some(
            b => b.dataset.type === 'operator' && b.dataset.value === '='
        );

        return { groupId, color, blockIds: [...group.blockIds], hasEquals };
    }

    regroupBlocks(groupId, blockIds, color, allBlocks) {
        const blocks = blockIds
            .map(id => allBlocks.find(b => b.dataset.id === id))
            .filter(Boolean);
        if (blocks.length < 2) return;

        const group = {
            id: groupId,
            blockIds: blockIds,
            blocks: blocks,
            color: color
        };

        blocks.forEach(block => {
            block.dataset.groupId = groupId;
            block.classList.add('grouped');
            block.style.setProperty('--group-color', color);
        });

        this.groups.push(group);
    }

    ungroupByGroupId(groupId) {
        const groupIndex = this.groups.findIndex(g => g.id === groupId);
        if (groupIndex === -1) return;

        const group = this.groups[groupIndex];

        group.blocks.forEach(block => {
            delete block.dataset.groupId;
            block.classList.remove('grouped');
            block.style.removeProperty('--group-color');
        });

        this.groups.splice(groupIndex, 1);
    }

    getBlockGroup(block) {
        const groupId = block.dataset.groupId;
        if (groupId === undefined) return null;
        return this.groups.find(g => g.id === parseInt(groupId));
    }

    getGroupBoundingBox(group) {
        let minX = Infinity, minY = Infinity;
        let maxX = -Infinity, maxY = -Infinity;

        group.blocks.forEach(block => {
            const left = parseFloat(block.style.left);
            const top = parseFloat(block.style.top);
            const right = left + block.offsetWidth;
            const bottom = top + block.offsetHeight;

            minX = Math.min(minX, left);
            minY = Math.min(minY, top);
            maxX = Math.max(maxX, right);
            maxY = Math.max(maxY, bottom);
        });

        return {
            left: minX,
            top: minY,
            right: maxX,
            bottom: maxY,
            width: maxX - minX,
            height: maxY - minY,
            centerX: (minX + maxX) / 2,
            centerY: (minY + maxY) / 2
        };
    }

    /** Remove a block from its group; dissolve the group if only 1 block remains. */
    removeBlockFromGroup(block) {
        const group = this.getBlockGroup(block);
        if (!group) return;

        const idx = group.blocks.indexOf(block);
        if (idx > -1) {
            group.blocks.splice(idx, 1);
            group.blockIds = group.blockIds.filter(id => id !== block.dataset.id);
        }

        if (group.blocks.length <= 1) {
            if (group.blocks.length === 1) {
                delete group.blocks[0].dataset.groupId;
                group.blocks[0].classList.remove('grouped');
                group.blocks[0].style.removeProperty('--group-color');
            }
            this.groups = this.groups.filter(g => g.id !== group.id);
        }
    }
}
