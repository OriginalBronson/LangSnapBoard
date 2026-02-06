import './styles.css';
import { CONFIG, BlockType } from './config.js';
import { Toast } from './Toast.js';
import { CommandManager } from './managers/CommandManager.js';
import { SelectionManager } from './managers/SelectionManager.js';
import { GroupManager } from './managers/GroupManager.js';
import { ExpressionEvaluator } from './ExpressionEvaluator.js';
import { editBlock } from './BlockEditor.js';
import { Persistence } from './Persistence.js';

// Math Block Canvas Application

class MathBlockCanvas {
    constructor() {
        this.canvas = document.getElementById('canvas');
        this.blocks = [];
        this.connections = [];
        this.blockIdCounter = 0;

        this.draggedBlock = null;
        this.dragOffset = { x: 0, y: 0 };

        // Marquee selection state
        this.isSelecting = false;
        this.selectionStart = { x: 0, y: 0 };
        this.selectionBox = null;

        // Clipboard
        this.clipboard = null;
        this.pasteOffset = CONFIG.PASTE_OFFSET_INITIAL;

        // Track last added block position for auto-placement
        this.lastBlockPosition = { ...CONFIG.INITIAL_BLOCK_POSITION };

        // Managers
        this.commands = new CommandManager();
        this.selection = new SelectionManager();
        this.groupManager = new GroupManager();
        this.toast = new Toast();
        this.evaluator = new ExpressionEvaluator();

        // Debounced save
        this._saveTimer = null;

        this.init();
    }

    init() {
        this.setupPaletteListeners();
        this.setupCanvasListeners();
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

        const blockMap = new Map();

        state.blocks.forEach(data => {
            const block = this.createBlock(data.type, data.value, data.id);
            block.style.left = data.left;
            block.style.top = data.top;

            this.restoreBlockDisplay(block, data.type, data.value);
            blockMap.set(data.id, block);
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

    // --- Event Setup ---------------------------------------------------------

    setupPaletteListeners() {
        const paletteBlocks = document.querySelectorAll('.palette-block');
        paletteBlocks.forEach(block => {
            block.addEventListener('mousedown', (e) => this.startDragFromPalette(e, block));
        });
    }

    setupCanvasListeners() {
        this.canvas.addEventListener('mousedown', (e) => this.onCanvasMouseDown(e));
        document.addEventListener('mousemove', (e) => this.onMouseMove(e));
        document.addEventListener('mouseup', (e) => this.onMouseUp(e));
        document.addEventListener('selectstart', (e) => {
            if (this.draggedBlock || this.isSelecting) e.preventDefault();
        });
    }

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

    // --- Canvas Mouse Events -------------------------------------------------

    onCanvasMouseDown(e) {
        if (e.target === this.canvas || e.target.classList.contains('canvas-hint')) {
            this.selection.deselectAll();
            this.startSelection(e);
        }
    }

    startSelection(e) {
        const canvasRect = this.canvas.getBoundingClientRect();
        this.isSelecting = true;
        this.selectionStart = {
            x: e.clientX - canvasRect.left,
            y: e.clientY - canvasRect.top
        };

        this.selectionBox = document.createElement('div');
        this.selectionBox.className = 'selection-box';
        this.selectionBox.style.left = this.selectionStart.x + 'px';
        this.selectionBox.style.top = this.selectionStart.y + 'px';
        this.canvas.appendChild(this.selectionBox);
    }

    updateSelection(e) {
        if (!this.isSelecting || !this.selectionBox) return;

        const canvasRect = this.canvas.getBoundingClientRect();
        const currentX = e.clientX - canvasRect.left;
        const currentY = e.clientY - canvasRect.top;

        const left = Math.min(this.selectionStart.x, currentX);
        const top = Math.min(this.selectionStart.y, currentY);
        const width = Math.abs(currentX - this.selectionStart.x);
        const height = Math.abs(currentY - this.selectionStart.y);

        this.selectionBox.style.left = left + 'px';
        this.selectionBox.style.top = top + 'px';
        this.selectionBox.style.width = width + 'px';
        this.selectionBox.style.height = height + 'px';

        this.highlightBlocksInSelection(left, top, width, height);
    }

    highlightBlocksInSelection(selLeft, selTop, selWidth, selHeight) {
        const selRight = selLeft + selWidth;
        const selBottom = selTop + selHeight;

        this.blocks.forEach(block => {
            const blockLeft = parseFloat(block.style.left);
            const blockTop = parseFloat(block.style.top);
            const blockRight = blockLeft + block.offsetWidth;
            const blockBottom = blockTop + block.offsetHeight;

            const overlaps = !(blockRight < selLeft || blockLeft > selRight ||
                              blockBottom < selTop || blockTop > selBottom);

            if (overlaps) {
                block.classList.add('marquee-selected');
            } else {
                block.classList.remove('marquee-selected');
            }
        });
    }

    endSelection() {
        if (!this.isSelecting) return;

        const marqueeBlocks = this.blocks.filter(b => b.classList.contains('marquee-selected'));

        if (marqueeBlocks.length >= 1) {
            marqueeBlocks.forEach(b => {
                this.selection.selectedBlocks.add(b);
                b.classList.add('selected');
            });
        }

        if (marqueeBlocks.length > 1) {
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

        marqueeBlocks.forEach(b => b.classList.remove('marquee-selected'));

        if (this.selectionBox) {
            this.selectionBox.remove();
            this.selectionBox = null;
        }

        this.isSelecting = false;
    }

    // --- Block Creation & Editing --------------------------------------------

    createBlock(type, value, id = null) {
        const block = document.createElement('div');
        block.className = 'block';
        if (id !== null) {
            block.dataset.id = id;
            // Keep blockIdCounter ahead of any loaded id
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

        block.addEventListener('mousedown', (e) => this.startDragBlock(e, block));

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

    /** Restore display text for a loaded block (number/variable/concept). */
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

    // --- Drag & Drop ---------------------------------------------------------

    startDragFromPalette(e, paletteBlock) {
        e.preventDefault();

        const type = paletteBlock.dataset.type;
        const value = paletteBlock.dataset.value;

        const block = this.createBlock(type, value);
        block.dataset.isNew = 'true';

        const canvasRect = this.canvas.getBoundingClientRect();
        block.style.left = (e.clientX - canvasRect.left - CONFIG.BLOCK_CENTER_OFFSET) + 'px';
        block.style.top = (e.clientY - canvasRect.top - CONFIG.BLOCK_CENTER_OFFSET) + 'px';

        this.draggedBlock = block;
        this.dragOffset = { x: CONFIG.BLOCK_CENTER_OFFSET, y: CONFIG.BLOCK_CENTER_OFFSET };
        block.classList.add('dragging');

        const hint = this.canvas.querySelector('.canvas-hint');
        if (hint) hint.style.display = 'none';
    }

    startDragBlock(e, block) {
        if (e.target.classList.contains('connection-point')) return;

        e.preventDefault();
        e.stopPropagation();

        const rect = block.getBoundingClientRect();

        this.draggedBlock = block;
        this.dragOffset = {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };

        const group = this.groupManager.getBlockGroup(block);
        if (group) {
            group.blocks.forEach(b => {
                b.dataset.originalX = b.style.left;
                b.dataset.originalY = b.style.top;
            });
        } else {
            block.dataset.originalX = block.style.left;
            block.dataset.originalY = block.style.top;
        }

        block.classList.add('dragging');
        document.getElementById('palette').classList.add('drag-active');
        this.breakConnections(block);
    }

    onMouseMove(e) {
        if (this.isSelecting) {
            this.updateSelection(e);
            return;
        }

        if (!this.draggedBlock) return;

        const canvasRect = this.canvas.getBoundingClientRect();
        let newX = e.clientX - canvasRect.left - this.dragOffset.x;
        let newY = e.clientY - canvasRect.top - this.dragOffset.y;

        newX = Math.max(0, Math.min(newX, canvasRect.width - this.draggedBlock.offsetWidth));
        newY = Math.max(0, Math.min(newY, canvasRect.height - this.draggedBlock.offsetHeight));

        const deltaX = newX - parseFloat(this.draggedBlock.dataset.originalX);
        const deltaY = newY - parseFloat(this.draggedBlock.dataset.originalY);

        const group = this.groupManager.getBlockGroup(this.draggedBlock);
        if (group) {
            group.blocks.forEach(block => {
                const origX = parseFloat(block.dataset.originalX);
                const origY = parseFloat(block.dataset.originalY);
                block.style.left = (origX + deltaX) + 'px';
                block.style.top = (origY + deltaY) + 'px';
            });
        } else {
            this.draggedBlock.style.left = newX + 'px';
            this.draggedBlock.style.top = newY + 'px';
        }

        this.highlightSnapTargets();

        const paletteRect = document.querySelector('.palette').getBoundingClientRect();
        if (e.clientX < paletteRect.right) {
            this.draggedBlock.classList.add('delete-hover');
        } else {
            this.draggedBlock.classList.remove('delete-hover');
        }
    }

    onMouseUp(e) {
        if (this.isSelecting) {
            this.endSelection();
            return;
        }

        if (!this.draggedBlock) return;

        const wasNewBlock = this.draggedBlock.dataset.isNew === 'true';
        const blockType = this.draggedBlock.dataset.type;

        document.getElementById('palette').classList.remove('drag-active');

        const paletteRect = document.querySelector('.palette').getBoundingClientRect();
        if (e.clientX < paletteRect.right && !wasNewBlock) {
            this.deleteBlock(this.draggedBlock);
            this.toast.show('Block deleted', () => {
                if (this.commands.undo()) this.toast.show('Undo');
            });
        } else if (e.clientX < paletteRect.right && wasNewBlock) {
            this.draggedBlock.style.left = this.lastBlockPosition.x + 'px';
            this.draggedBlock.style.top = this.lastBlockPosition.y + 'px';

            this.lastBlockPosition.x += this.draggedBlock.offsetWidth + CONFIG.BLOCK_SPACING;

            this.trackBlockCreation(this.draggedBlock);
            this.autoEditNewBlock(this.draggedBlock, blockType);
        } else {
            this.trySnap();

            if (wasNewBlock) {
                this.trackBlockCreation(this.draggedBlock);
                this.lastBlockPosition.x = parseFloat(this.draggedBlock.style.left) + this.draggedBlock.offsetWidth + CONFIG.BLOCK_SPACING;
                this.lastBlockPosition.y = parseFloat(this.draggedBlock.style.top);
            }

            if (wasNewBlock) {
                this.autoEditNewBlock(this.draggedBlock, blockType);
            }
        }

        this.clearHighlights();

        if (this.draggedBlock) {
            if (!wasNewBlock && e.clientX >= paletteRect.right) {
                const group = this.groupManager.getBlockGroup(this.draggedBlock);
                if (this.didPositionChange(this.draggedBlock, group)) {
                    this.pushMoveCommand(this.draggedBlock, group);
                }
            }

            this.draggedBlock.classList.remove('dragging');
            this.draggedBlock.classList.remove('delete-hover');
            delete this.draggedBlock.dataset.isNew;
        }

        this.draggedBlock = null;
        this.scheduleSave();
    }

    autoEditNewBlock(block, type) {
        if (this.isEditableType(type)) {
            setTimeout(
                () => editBlock(block, (b, t) => this.addConnectionPoints(b, t)),
                CONFIG.AUTO_EDIT_DELAY
            );
        }
    }

    didPositionChange(block, group) {
        if (group) {
            return group.blocks.some(b =>
                b.style.left !== b.dataset.originalX ||
                b.style.top !== b.dataset.originalY
            );
        }
        return block.style.left !== block.dataset.originalX ||
               block.style.top !== block.dataset.originalY;
    }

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

    // --- Snap Logic ----------------------------------------------------------

    highlightSnapTargets() {
        this.clearHighlights();

        const snapTarget = this.findSnapTarget();
        if (snapTarget) {
            if (snapTarget.isGroup) {
                snapTarget.group.blocks.forEach(block => {
                    block.classList.add('snap-highlight');
                });
            } else {
                snapTarget.point.classList.add('highlight');
            }
        }
    }

    clearHighlights() {
        document.querySelectorAll('.connection-point.highlight').forEach(point => {
            point.classList.remove('highlight');
        });
        document.querySelectorAll('.block.snap-highlight').forEach(block => {
            block.classList.remove('snap-highlight');
        });
    }

    findSnapTarget() {
        if (!this.draggedBlock) return null;

        const draggedGroup = this.groupManager.getBlockGroup(this.draggedBlock);
        const excludeIds = draggedGroup ? draggedGroup.blockIds : [this.draggedBlock.dataset.id];
        const excludeGroupId = draggedGroup ? draggedGroup.id : null;

        let draggedLeft, draggedTop, draggedRight, draggedBottom, draggedCenterX, draggedCenterY;

        if (draggedGroup) {
            const bbox = this.groupManager.getGroupBoundingBox(draggedGroup);
            draggedLeft = bbox.left;
            draggedTop = bbox.top;
            draggedRight = bbox.right;
            draggedBottom = bbox.bottom;
            draggedCenterX = bbox.centerX;
            draggedCenterY = bbox.centerY;
        } else {
            draggedLeft = parseFloat(this.draggedBlock.style.left);
            draggedTop = parseFloat(this.draggedBlock.style.top);
            draggedRight = draggedLeft + this.draggedBlock.offsetWidth;
            draggedBottom = draggedTop + this.draggedBlock.offsetHeight;
            draggedCenterX = (draggedLeft + draggedRight) / 2;
            draggedCenterY = (draggedTop + draggedBottom) / 2;
        }

        let closestTarget = null;
        let closestDistance = CONFIG.SNAP_DISTANCE;

        // Check individual blocks (not in groups)
        this.blocks.forEach(block => {
            if (excludeIds.includes(block.dataset.id)) return;
            if (block.dataset.groupId !== undefined) return;

            const blockLeft = parseFloat(block.style.left);
            const blockTop = parseFloat(block.style.top);
            const blockRight = blockLeft + block.offsetWidth;
            const blockBottom = blockTop + block.offsetHeight;
            const blockCenterX = (blockLeft + blockRight) / 2;
            const blockCenterY = (blockTop + blockBottom) / 2;

            const connections = [
                { dragPos: 'right', targetPos: 'left',
                  dx: draggedRight - blockLeft, dy: draggedCenterY - blockCenterY },
                { dragPos: 'left', targetPos: 'right',
                  dx: draggedLeft - blockRight, dy: draggedCenterY - blockCenterY },
                { dragPos: 'bottom', targetPos: 'top',
                  dx: draggedCenterX - blockCenterX, dy: draggedBottom - blockTop },
                { dragPos: 'top', targetPos: 'bottom',
                  dx: draggedCenterX - blockCenterX, dy: draggedTop - blockBottom }
            ];

            connections.forEach(conn => {
                const distance = Math.sqrt(conn.dx * conn.dx + conn.dy * conn.dy);
                if (distance < closestDistance) {
                    closestDistance = distance;
                    closestTarget = {
                        block: block,
                        dragPos: conn.dragPos,
                        targetPos: conn.targetPos,
                        point: block.querySelector(`.connection-point.${conn.targetPos}`),
                        isGroup: false
                    };
                }
            });
        });

        // Check groups as snap targets
        this.groupManager.groups.forEach(group => {
            if (excludeGroupId !== null && group.id === excludeGroupId) return;

            const bbox = this.groupManager.getGroupBoundingBox(group);

            const connections = [
                { dragPos: 'right', targetPos: 'left',
                  dx: draggedRight - bbox.left, dy: draggedCenterY - bbox.centerY },
                { dragPos: 'left', targetPos: 'right',
                  dx: draggedLeft - bbox.right, dy: draggedCenterY - bbox.centerY },
                { dragPos: 'bottom', targetPos: 'top',
                  dx: draggedCenterX - bbox.centerX, dy: draggedBottom - bbox.top },
                { dragPos: 'top', targetPos: 'bottom',
                  dx: draggedCenterX - bbox.centerX, dy: draggedTop - bbox.bottom }
            ];

            connections.forEach(conn => {
                const distance = Math.sqrt(conn.dx * conn.dx + conn.dy * conn.dy);
                if (distance < closestDistance) {
                    closestDistance = distance;
                    closestTarget = {
                        group: group,
                        bbox: bbox,
                        dragPos: conn.dragPos,
                        targetPos: conn.targetPos,
                        isGroup: true
                    };
                }
            });
        });

        return closestTarget;
    }

    trySnap() {
        const target = this.findSnapTarget();
        if (!target) return;

        const draggedGroup = this.groupManager.getBlockGroup(this.draggedBlock);

        let draggedBbox;
        if (draggedGroup) {
            draggedBbox = this.groupManager.getGroupBoundingBox(draggedGroup);
        } else {
            const left = parseFloat(this.draggedBlock.style.left);
            const top = parseFloat(this.draggedBlock.style.top);
            draggedBbox = {
                left, top,
                right: left + this.draggedBlock.offsetWidth,
                bottom: top + this.draggedBlock.offsetHeight,
                width: this.draggedBlock.offsetWidth,
                height: this.draggedBlock.offsetHeight,
                centerX: left + this.draggedBlock.offsetWidth / 2,
                centerY: top + this.draggedBlock.offsetHeight / 2
            };
        }

        let targetBbox;
        if (target.isGroup) {
            targetBbox = target.bbox;
        } else {
            const left = parseFloat(target.block.style.left);
            const top = parseFloat(target.block.style.top);
            targetBbox = {
                left, top,
                right: left + target.block.offsetWidth,
                bottom: top + target.block.offsetHeight,
                width: target.block.offsetWidth,
                height: target.block.offsetHeight,
                centerX: left + target.block.offsetWidth / 2,
                centerY: top + target.block.offsetHeight / 2
            };
        }

        let deltaX = 0, deltaY = 0;
        const gap = CONFIG.SNAP_GAP;

        if (target.dragPos === 'right' && target.targetPos === 'left') {
            deltaX = targetBbox.left - draggedBbox.right - gap;
            deltaY = targetBbox.centerY - draggedBbox.centerY;
        } else if (target.dragPos === 'left' && target.targetPos === 'right') {
            deltaX = targetBbox.right - draggedBbox.left + gap;
            deltaY = targetBbox.centerY - draggedBbox.centerY;
        } else if (target.dragPos === 'bottom' && target.targetPos === 'top') {
            deltaX = targetBbox.centerX - draggedBbox.centerX;
            deltaY = targetBbox.top - draggedBbox.bottom - gap;
        } else if (target.dragPos === 'top' && target.targetPos === 'bottom') {
            deltaX = targetBbox.centerX - draggedBbox.centerX;
            deltaY = targetBbox.bottom - draggedBbox.top + gap;
        }

        if (draggedGroup) {
            draggedGroup.blocks.forEach(block => {
                const currentX = parseFloat(block.style.left);
                const currentY = parseFloat(block.style.top);
                block.style.left = (currentX + deltaX) + 'px';
                block.style.top = (currentY + deltaY) + 'px';
            });
        } else {
            const currentX = parseFloat(this.draggedBlock.style.left);
            const currentY = parseFloat(this.draggedBlock.style.top);
            this.draggedBlock.style.left = (currentX + deltaX) + 'px';
            this.draggedBlock.style.top = (currentY + deltaY) + 'px';
        }

        if (!target.isGroup) {
            this.createConnection(this.draggedBlock, target.block, target.dragPos, target.targetPos);
        }
    }

    // --- Connections ---------------------------------------------------------

    createConnection(block1, block2, pos1, pos2) {
        this.connections.push({
            id: `${block1.dataset.id}-${block2.dataset.id}`,
            block1, block2, pos1, pos2
        });
    }

    breakConnections(block) {
        this.connections = this.connections.filter(conn =>
            conn.block1 !== block && conn.block2 !== block
        );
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

        const connectionStates = this.connections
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
        this.breakConnections(block);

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
                    this.createConnection(block, otherBlock, connState.pos1, connState.pos2);
                } else {
                    this.createConnection(otherBlock, block, connState.pos2, connState.pos1);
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

        const connectionStates = this.connections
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

            this.lastBlockPosition.x = parseFloat(resultBlock.style.left) + resultBlock.offsetWidth + CONFIG.BLOCK_SPACING;
            this.lastBlockPosition.y = equalsTop;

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
