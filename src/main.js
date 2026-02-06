import './styles.css';
import { CONFIG, BlockType } from './config.js';
import { Toast } from './Toast.js';
import { CommandManager } from './managers/CommandManager.js';
import { SelectionManager } from './managers/SelectionManager.js';
import { GroupManager } from './managers/GroupManager.js';
import { DragManager } from './managers/DragManager.js';
import { ExpressionEvaluator } from './ExpressionEvaluator.js';
import { editBlock } from './BlockEditor.js';
import { Persistence } from './Persistence.js';

// Math Block Canvas Application

class MathBlockCanvas {
    constructor() {
        this.canvas = document.getElementById('canvas');
        this.blocks = [];
        this.blockIdCounter = 0;

        // Clipboard
        this.clipboard = null;
        this.pasteOffset = CONFIG.PASTE_OFFSET_INITIAL;

        // Managers
        this.commands = new CommandManager();
        this.selection = new SelectionManager();
        this.groupManager = new GroupManager();
        this.toast = new Toast();
        this.evaluator = new ExpressionEvaluator();

        this.drag = new DragManager({
            canvas: this.canvas,
            groupManager: this.groupManager,
            handlers: {
                getBlocks: () => this.blocks,
                createBlock: (type, value) => this.createBlock(type, value),
                deleteBlock: (block) => this.deleteBlock(block),
                trackBlockCreation: (block) => this.trackBlockCreation(block),
                autoEditNewBlock: (block, type) => this.autoEditNewBlock(block, type),
                pushMoveCommand: (block, group) => this.pushMoveCommand(block, group),
                deselectAll: () => this.selection.deselectAll(),
                addToSelection: (blocks) => {
                    blocks.forEach(b => {
                        this.selection.selectedBlocks.add(b);
                        b.classList.add('selected');
                    });
                },
                onMarqueeGroup: (blocks) => this.handleMarqueeGroup(blocks),
                scheduleSave: () => this.scheduleSave(),
                showDeleteToast: () => this.toast.show('Block deleted', () => {
                    if (this.commands.undo()) this.toast.show('Undo');
                }),
            },
        });

        // Debounced save
        this._saveTimer = null;

        this.init();
    }

    init() {
        this.drag.setupPaletteListeners();
        this.setupKeyboardListeners();
        this.loadSavedState();
    }

    // --- Persistence ---------------------------------------------------------

    scheduleSave() {
        clearTimeout(this._saveTimer);
        this._saveTimer = setTimeout(() => {
            Persistence.save(this.getSerializableState());
        }, CONFIG.SAVE_DEBOUNCE_MS);
    }

    getSerializableState() {
        return {
            blocks: this.blocks.map(b => ({
                id: b.dataset.id,
                type: b.dataset.type,
                value: b.dataset.value,
                left: b.style.left,
                top: b.style.top,
                groupId: b.dataset.groupId,
            })),
            groups: this.groupManager.groups.map(g => ({
                id: g.id,
                blockIds: g.blockIds,
                color: g.color,
            })),
            blockIdCounter: this.blockIdCounter,
            groupIdCounter: this.groupManager.groupIdCounter,
            colorIndex: this.groupManager.colorIndex,
        };
    }

    loadSavedState() {
        const state = Persistence.load();
        if (!state || !state.blocks || state.blocks.length === 0) return;

        this.blockIdCounter = state.blockIdCounter || 0;
        this.groupManager.groupIdCounter = state.groupIdCounter || 0;
        this.groupManager.colorIndex = state.colorIndex || 0;

        state.blocks.forEach(data => {
            const block = this.createBlock(data.type, data.value, data.id);
            block.style.left = data.left;
            block.style.top = data.top;
            this.restoreBlockDisplay(block, data.type, data.value);
        });

        if (state.groups) {
            state.groups.forEach(groupData => {
                this.groupManager.regroupBlocks(
                    groupData.id,
                    groupData.blockIds,
                    groupData.color,
                    this.blocks
                );
            });
        }

        if (this.blocks.length > 0) {
            const hint = this.canvas.querySelector('.canvas-hint');
            if (hint) hint.style.display = 'none';
        }

        // Don't push any undo commands for loaded state
        this.commands.undoStack = [];
        this.commands.redoStack = [];
    }

    // --- Keyboard Events -----------------------------------------------------

    setupKeyboardListeners() {
        document.addEventListener('keydown', (e) => {
            const isEditing = document.activeElement?.classList.contains('block-input');
            if (isEditing && !e.metaKey && !e.ctrlKey) return;

            const mod = e.metaKey || e.ctrlKey;

            if (mod && e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
                e.preventDefault();
                if (this.commands.redo()) this.toast.show('Redo');
                return;
            }
            if (mod && e.key === 'z') {
                e.preventDefault();
                if (this.commands.undo()) this.toast.show('Undo');
                return;
            }
            if (mod && e.key === 'c') {
                if (this.selection.size > 0) { e.preventDefault(); this.copySelectedBlocks(); }
                return;
            }
            if (mod && e.key === 'x') {
                if (this.selection.size > 0) { e.preventDefault(); this.cutSelectedBlocks(); }
                return;
            }
            if (mod && e.key === 'v') {
                if (this.clipboard) { e.preventDefault(); this.pasteFromClipboard(); }
                return;
            }
            if (mod && e.key === 'd') {
                if (this.selection.size > 0) { e.preventDefault(); this.duplicateSelectedBlocks(); }
                return;
            }
            if (mod && e.key === 'a') {
                e.preventDefault();
                this.selection.selectAll(this.blocks);
                return;
            }
            if (e.key === 'Delete' || e.key === 'Backspace') {
                if (this.selection.size > 0 && !isEditing) {
                    e.preventDefault();
                    this.deleteSelectedBlocks();
                }
            }
            if (e.key === 'Enter') {
                if (!isEditing && this.selection.size > 0) {
                    e.preventDefault();
                    this.evaluateSelectedExpression();
                }
            }
        });
    }

    // --- Marquee → Group handling --------------------------------------------

    handleMarqueeGroup(marqueeBlocks) {
        const result = this.groupManager.createGroup(marqueeBlocks);

        this.commands.push({
            type: 'group',
            undo: () => this.groupManager.ungroupByGroupId(result.groupId),
            redo: () => this.groupManager.regroupBlocks(
                result.groupId, [...result.blockIds], result.color, this.blocks
            )
        });

        this.toast.show(`Grouped ${marqueeBlocks.length} blocks`, () => {
            if (this.commands.undo()) this.toast.show('Undo');
        });

        if (result.hasEquals) {
            setTimeout(() => this.evaluateSelectedExpression(), CONFIG.AUTO_EVAL_DELAY);
        }

        this.scheduleSave();
    }

    // --- Block Creation & Editing --------------------------------------------

    createBlock(type, value, id = null) {
        const block = document.createElement('div');
        block.className = 'block';
        if (id !== null) {
            block.dataset.id = id;
            this.blockIdCounter = Math.max(this.blockIdCounter, parseInt(id) + 1);
        } else {
            block.dataset.id = this.blockIdCounter++;
        }
        block.dataset.type = type;
        block.dataset.value = value;

        if (type === BlockType.FRACTION) {
            block.classList.add('fraction');
            block.textContent = '';
        } else if (type === BlockType.VARIABLE) {
            block.classList.add('variable');
            block.textContent = value === '_' ? '' : value;
        } else if (type === BlockType.CONCEPT) {
            block.classList.add('concept');
            block.textContent = value === '_' ? '' : value;
        } else if (type === BlockType.OPERATOR) {
            block.textContent = CONFIG.OPERATOR_SYMBOLS[value] || value;
        } else if (type === BlockType.NUMBER) {
            block.classList.add('number');
            block.textContent = '?';
            block.dataset.value = '';
        } else {
            block.textContent = value;
        }

        this.addConnectionPoints(block, type);

        // Drag listener via DragManager
        this.drag.registerBlock(block);

        block.addEventListener('click', (e) => {
            if (!block.classList.contains('dragging')) {
                const addToSelection = e.shiftKey || e.metaKey || e.ctrlKey;
                if (addToSelection) {
                    this.selection.toggle(block);
                } else {
                    this.selection.select(block);
                }
                if (!addToSelection && this.isEditableType(type)) {
                    editBlock(block, (b, t) => this.addConnectionPoints(b, t));
                }
            }
        });

        block.addEventListener('dblclick', () => {
            if (!block.classList.contains('editing')) {
                this.deleteBlock(block);
                this.toast.show('Block deleted', () => {
                    if (this.commands.undo()) this.toast.show('Undo');
                });
            }
        });

        this.canvas.appendChild(block);
        this.blocks.push(block);

        return block;
    }

    isEditableType(type) {
        return type === BlockType.NUMBER || type === BlockType.VARIABLE || type === BlockType.CONCEPT;
    }

    autoEditNewBlock(block, type) {
        if (this.isEditableType(type)) {
            setTimeout(
                () => editBlock(block, (b, t) => this.addConnectionPoints(b, t)),
                CONFIG.AUTO_EDIT_DELAY
            );
        }
    }

    restoreBlockDisplay(block, type, value) {
        if (type === BlockType.NUMBER && value && value !== '') {
            block.querySelectorAll('.connection-point').forEach(cp => cp.remove());
            block.textContent = value;
            block.dataset.value = value;
            this.addConnectionPoints(block, BlockType.NUMBER);
        }
        if (type === BlockType.VARIABLE) {
            block.querySelectorAll('.connection-point').forEach(cp => cp.remove());
            block.textContent = value === '_' ? '' : value;
            this.addConnectionPoints(block, BlockType.VARIABLE);
        }
        if (type === BlockType.CONCEPT) {
            block.querySelectorAll('.connection-point').forEach(cp => cp.remove());
            block.textContent = value === '_' ? '' : value;
            this.addConnectionPoints(block, BlockType.CONCEPT);
        }
    }

    addConnectionPoints(block, type) {
        const positions = ['left', 'right', 'top', 'bottom'];
        positions.forEach(pos => {
            const point = document.createElement('div');
            point.className = `connection-point ${pos}`;
            point.dataset.position = pos;
            block.appendChild(point);
        });
    }

    // --- Move Undo -----------------------------------------------------------

    pushMoveCommand(block, group) {
        if (group) {
            const positions = group.blocks.map(b => ({
                blockId: b.dataset.id,
                fromX: b.dataset.originalX,
                fromY: b.dataset.originalY,
                toX: b.style.left,
                toY: b.style.top
            }));

            this.commands.push({
                type: 'move',
                undo: () => {
                    positions.forEach(p => {
                        const b = this.blocks.find(x => x.dataset.id === p.blockId);
                        if (b) { b.style.left = p.fromX; b.style.top = p.fromY; }
                    });
                },
                redo: () => {
                    positions.forEach(p => {
                        const b = this.blocks.find(x => x.dataset.id === p.blockId);
                        if (b) { b.style.left = p.toX; b.style.top = p.toY; }
                    });
                }
            });
        } else {
            const fromX = block.dataset.originalX;
            const fromY = block.dataset.originalY;
            const toX = block.style.left;
            const toY = block.style.top;
            const blockId = block.dataset.id;

            this.commands.push({
                type: 'move',
                undo: () => {
                    const b = this.blocks.find(x => x.dataset.id === blockId);
                    if (b) { b.style.left = fromX; b.style.top = fromY; }
                },
                redo: () => {
                    const b = this.blocks.find(x => x.dataset.id === blockId);
                    if (b) { b.style.left = toX; b.style.top = toY; }
                }
            });
        }
    }

    // --- Delete & Restore ----------------------------------------------------

    deleteBlock(block, addToUndoStack = true) {
        const blockState = {
            type: block.dataset.type,
            value: block.dataset.value,
            left: block.style.left,
            top: block.style.top,
            id: block.dataset.id
        };

        const group = this.groupManager.getBlockGroup(block);
        let groupState = null;
        if (group) {
            groupState = {
                id: group.id,
                color: group.color,
                wasLastMember: group.blocks.length <= 2,
                remainingBlockId: group.blocks.length === 2
                    ? group.blocks.find(b => b !== block)?.dataset.id
                    : null
            };
        }

        const connectionStates = this.drag.connections
            .filter(conn => conn.block1 === block || conn.block2 === block)
            .map(conn => ({
                otherBlockId: conn.block1 === block ? conn.block2.dataset.id : conn.block1.dataset.id,
                pos1: conn.block1 === block ? conn.pos1 : conn.pos2,
                pos2: conn.block1 === block ? conn.pos2 : conn.pos1,
                wasBlock1: conn.block1 === block
            }));

        if (addToUndoStack) {
            this.commands.push({
                type: 'delete',
                undo: () => this.restoreBlock(blockState, groupState, connectionStates),
                redo: () => {
                    const blockToDelete = this.blocks.find(b =>
                        b.style.left === blockState.left &&
                        b.style.top === blockState.top &&
                        b.dataset.type === blockState.type
                    );
                    if (blockToDelete) this.deleteBlock(blockToDelete, false);
                }
            });
        }

        this.groupManager.removeBlockFromGroup(block);
        this.drag.breakConnections(block);

        const index = this.blocks.indexOf(block);
        if (index > -1) this.blocks.splice(index, 1);
        block.remove();

        if (this.blocks.length === 0) {
            const hint = this.canvas.querySelector('.canvas-hint');
            if (hint) hint.style.display = 'block';
        }

        this.scheduleSave();
    }

    restoreBlock(blockState, groupState, connectionStates) {
        const block = this.createBlock(blockState.type, blockState.value);
        block.style.left = blockState.left;
        block.style.top = blockState.top;

        this.restoreBlockDisplay(block, blockState.type, blockState.value);

        if (groupState) {
            let group = this.groupManager.groups.find(g => g.id === groupState.id);

            if (!group) {
                group = {
                    id: groupState.id,
                    blockIds: [],
                    blocks: [],
                    color: groupState.color
                };
                this.groupManager.groups.push(group);

                if (groupState.remainingBlockId) {
                    const remainingBlock = this.blocks.find(b => b.dataset.id === groupState.remainingBlockId);
                    if (remainingBlock) {
                        remainingBlock.dataset.groupId = groupState.id;
                        remainingBlock.classList.add('grouped');
                        remainingBlock.style.setProperty('--group-color', groupState.color);
                        group.blocks.push(remainingBlock);
                        group.blockIds.push(remainingBlock.dataset.id);
                    }
                }
            }

            block.dataset.groupId = groupState.id;
            block.classList.add('grouped');
            block.style.setProperty('--group-color', groupState.color);
            group.blocks.push(block);
            group.blockIds.push(block.dataset.id);
        }

        connectionStates.forEach(connState => {
            const otherBlock = this.blocks.find(b => b.dataset.id === connState.otherBlockId);
            if (otherBlock) {
                if (connState.wasBlock1) {
                    this.drag.createConnection(block, otherBlock, connState.pos1, connState.pos2);
                } else {
                    this.drag.createConnection(otherBlock, block, connState.pos2, connState.pos1);
                }
            }
        });

        const hint = this.canvas.querySelector('.canvas-hint');
        if (hint) hint.style.display = 'none';

        this.scheduleSave();
        return block;
    }

    trackBlockCreation(block) {
        const blockState = {
            type: block.dataset.type,
            value: block.dataset.value,
            left: block.style.left,
            top: block.style.top
        };

        this.commands.push({
            type: 'create',
            undo: () => {
                const blockToRemove = this.blocks.find(b =>
                    b.style.left === blockState.left &&
                    b.style.top === blockState.top &&
                    b.dataset.type === blockState.type
                );
                if (blockToRemove) this.deleteBlock(blockToRemove, false);
            },
            redo: () => {
                const newBlock = this.createBlock(blockState.type, blockState.value);
                newBlock.style.left = blockState.left;
                newBlock.style.top = blockState.top;
                this.restoreBlockDisplay(newBlock, blockState.type, blockState.value);

                const hint = this.canvas.querySelector('.canvas-hint');
                if (hint) hint.style.display = 'none';
            }
        });
    }

    createDeleteCommand(block) {
        const blockState = {
            type: block.dataset.type,
            value: block.dataset.value,
            left: block.style.left,
            top: block.style.top,
            id: block.dataset.id
        };

        const group = this.groupManager.getBlockGroup(block);
        let groupState = null;
        if (group) {
            groupState = {
                id: group.id,
                color: group.color,
                wasLastMember: group.blocks.length <= 2,
                remainingBlockId: group.blocks.length === 2
                    ? group.blocks.find(b => b !== block)?.dataset.id
                    : null
            };
        }

        const connectionStates = this.drag.connections
            .filter(conn => conn.block1 === block || conn.block2 === block)
            .map(conn => ({
                otherBlockId: conn.block1 === block ? conn.block2.dataset.id : conn.block1.dataset.id,
                pos1: conn.block1 === block ? conn.pos1 : conn.pos2,
                pos2: conn.block1 === block ? conn.pos2 : conn.pos1,
                wasBlock1: conn.block1 === block
            }));

        return {
            type: 'delete',
            undo: () => this.restoreBlock(blockState, groupState, connectionStates),
            redo: () => {
                const b = this.blocks.find(x =>
                    x.style.left === blockState.left &&
                    x.style.top === blockState.top &&
                    x.dataset.type === blockState.type
                );
                if (b) this.deleteBlock(b, false);
            }
        };
    }

    deleteSelectedBlocks() {
        const blocks = this.selection.getSelected();
        if (blocks.length === 0) return;

        if (blocks.length === 1) {
            this.deleteBlock(blocks[0]);
            this.toast.show('Block deleted', () => {
                if (this.commands.undo()) this.toast.show('Undo');
            });
        } else {
            const cmds = blocks.map(block => this.createDeleteCommand(block));
            for (let i = blocks.length - 1; i >= 0; i--) {
                this.deleteBlock(blocks[i], false);
            }
            this.commands.push(this.commands.createComposite(cmds, 'delete-multiple'));
            this.toast.show(`Deleted ${blocks.length} blocks`, () => {
                if (this.commands.undo()) this.toast.show('Undo');
            });
        }

        this.selection.deselectAll();
    }

    // --- Clipboard -----------------------------------------------------------

    copySelectedBlocks() {
        const blocks = this.selection.getSelected();
        if (blocks.length === 0) return;

        let minX = Infinity, minY = Infinity;
        blocks.forEach(b => {
            minX = Math.min(minX, parseFloat(b.style.left));
            minY = Math.min(minY, parseFloat(b.style.top));
        });

        const groupMap = new Map();
        const blockData = blocks.map((block, index) => {
            const groupId = block.dataset.groupId;
            let groupIndex = null;

            if (groupId !== undefined) {
                if (!groupMap.has(groupId)) {
                    const group = this.groupManager.getBlockGroup(block);
                    groupMap.set(groupId, {
                        blockIndices: [],
                        color: group.color
                    });
                }
                groupMap.get(groupId).blockIndices.push(index);
                groupIndex = Array.from(groupMap.keys()).indexOf(groupId);
            }

            return {
                type: block.dataset.type,
                value: block.dataset.value,
                relativeX: parseFloat(block.style.left) - minX,
                relativeY: parseFloat(block.style.top) - minY,
                groupIndex
            };
        });

        this.clipboard = {
            blocks: blockData,
            groups: Array.from(groupMap.values())
        };

        this.pasteOffset = CONFIG.PASTE_OFFSET_INITIAL;

        this.toast.show(`Copied ${blocks.length} block${blocks.length > 1 ? 's' : ''}`);
    }

    pasteFromClipboard() {
        if (!this.clipboard || this.clipboard.blocks.length === 0) return;

        const baseX = this.pasteOffset;
        const baseY = this.pasteOffset;
        this.pasteOffset += CONFIG.PASTE_OFFSET_INCREMENT;

        const createdBlocks = [];
        const cmds = [];

        this.clipboard.blocks.forEach(data => {
            const block = this.createBlock(data.type, data.value);
            block.style.left = (data.relativeX + baseX) + 'px';
            block.style.top = (data.relativeY + baseY) + 'px';

            this.restoreBlockDisplay(block, data.type, data.value);
            createdBlocks.push(block);

            const blockState = {
                type: data.type,
                value: data.value,
                left: block.style.left,
                top: block.style.top
            };
            cmds.push({
                type: 'create',
                undo: () => {
                    const b = this.blocks.find(x =>
                        x.style.left === blockState.left &&
                        x.style.top === blockState.top &&
                        x.dataset.type === blockState.type
                    );
                    if (b) this.deleteBlock(b, false);
                },
                redo: () => {
                    const b = this.createBlock(blockState.type, blockState.value);
                    b.style.left = blockState.left;
                    b.style.top = blockState.top;
                    this.restoreBlockDisplay(b, blockState.type, blockState.value);
                }
            });
        });

        this.clipboard.groups.forEach(groupData => {
            const groupBlocks = groupData.blockIndices.map(i => createdBlocks[i]);
            if (groupBlocks.length >= 2) {
                const groupId = this.groupManager.groupIdCounter++;
                const group = {
                    id: groupId,
                    blockIds: groupBlocks.map(b => b.dataset.id),
                    blocks: groupBlocks,
                    color: groupData.color
                };
                groupBlocks.forEach(b => {
                    b.dataset.groupId = groupId;
                    b.classList.add('grouped');
                    b.style.setProperty('--group-color', groupData.color);
                });
                this.groupManager.groups.push(group);
            }
        });

        this.commands.push(this.commands.createComposite(cmds, 'paste'));

        this.selection.deselectAll();
        createdBlocks.forEach(b => {
            this.selection.selectedBlocks.add(b);
            b.classList.add('selected');
        });

        const hint = this.canvas.querySelector('.canvas-hint');
        if (hint) hint.style.display = 'none';

        this.toast.show(`Pasted ${createdBlocks.length} block${createdBlocks.length > 1 ? 's' : ''}`);
        this.scheduleSave();
    }

    cutSelectedBlocks() {
        this.copySelectedBlocks();
        if (this.clipboard) this.deleteSelectedBlocks();
    }

    duplicateSelectedBlocks() {
        this.copySelectedBlocks();
        if (this.clipboard) this.pasteFromClipboard();
    }

    // --- Expression Evaluation -----------------------------------------------

    evaluateSelectedExpression() {
        const blocks = this.selection.getSelected();
        if (blocks.length === 0) {
            this.toast.show('No blocks selected');
            return;
        }

        const sortedBlocks = [...blocks].sort(
            (a, b) => parseFloat(a.style.left) - parseFloat(b.style.left)
        );

        const equalsIndex = sortedBlocks.findIndex(
            b => b.dataset.type === BlockType.OPERATOR && b.dataset.value === '='
        );

        if (equalsIndex === -1) {
            this.toast.show('No equals sign found. Select blocks including "="');
            return;
        }

        const expressionBlocks = sortedBlocks.slice(0, equalsIndex);
        const equalsBlock = sortedBlocks[equalsIndex];

        if (expressionBlocks.length === 0) {
            this.toast.show('No expression to evaluate');
            return;
        }

        try {
            const result = this.evaluator.parseAndEvaluate(expressionBlocks);

            if (result === null || isNaN(result)) {
                this.toast.show('Could not evaluate expression');
                return;
            }

            const resultBlock = this.createBlock(BlockType.NUMBER, String(result));

            const equalsRight = parseFloat(equalsBlock.style.left) + equalsBlock.offsetWidth;
            const equalsTop = parseFloat(equalsBlock.style.top);
            resultBlock.style.left = (equalsRight + CONFIG.BLOCK_SPACING) + 'px';
            resultBlock.style.top = equalsTop + 'px';

            const formatted = this.evaluator.formatResult(result);
            resultBlock.querySelectorAll('.connection-point').forEach(cp => cp.remove());
            resultBlock.textContent = formatted;
            resultBlock.dataset.value = String(result);
            this.addConnectionPoints(resultBlock, BlockType.NUMBER);

            this.trackBlockCreation(resultBlock);

            this.drag.lastBlockPosition.x = parseFloat(resultBlock.style.left) + resultBlock.offsetWidth + CONFIG.BLOCK_SPACING;
            this.drag.lastBlockPosition.y = equalsTop;

            const hint = this.canvas.querySelector('.canvas-hint');
            if (hint) hint.style.display = 'none';

            this.toast.show(`Result: ${formatted}`);
            this.scheduleSave();
        } catch (error) {
            this.toast.show('Error evaluating expression');
            console.error('Evaluation error:', error);
        }
    }
}

// Initialize the application
window.mathCanvas = new MathBlockCanvas();
