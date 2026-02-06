import { CONFIG } from '../config.js';

/**
 * DragManager owns all pointer interaction: block dragging, palette dragging,
 * marquee selection, snap detection, and connection tracking.
 *
 * It communicates outcomes (block created, deleted, moved, grouped) back to the
 * app via the `handlers` object, keeping the drag/pointer logic decoupled from
 * undo, toast, persistence, and evaluation.
 *
 * Touch events are wired in parallel to mouse events, so mobile works out of
 * the box — this is the single place to maintain pointer logic.
 *
 * @param {Object} options
 * @param {HTMLElement}  options.canvas       - The canvas DOM element.
 * @param {GroupManager} options.groupManager - For snap calculations and group drags.
 * @param {Object}       options.handlers     - App-level callbacks (see below).
 *
 * handlers:
 *   getBlocks()                → HTMLElement[]
 *   createBlock(type, value)   → HTMLElement
 *   deleteBlock(block)
 *   trackBlockCreation(block)
 *   autoEditNewBlock(block, type)
 *   pushMoveCommand(block, group)
 *   deselectAll()
 *   addToSelection(blocks)
 *   onMarqueeGroup(blocks)     → { groupId, blockIds, color, hasEquals }
 *   scheduleSave()
 *   showDeleteToast()
 */
export class DragManager {
    constructor({ canvas, groupManager, handlers }) {
        this.canvas = canvas;
        this.groupManager = groupManager;
        this.h = handlers;

        // Drag state
        this.draggedBlock = null;
        this.dragOffset = { x: 0, y: 0 };

        // Marquee state
        this.isSelecting = false;
        this.selectionStart = { x: 0, y: 0 };
        this.selectionBox = null;

        // Connections
        this.connections = [];

        // Auto-placement tracking
        this.lastBlockPosition = { ...CONFIG.INITIAL_BLOCK_POSITION };

        this.setupListeners();
    }

    // --- Event binding (mouse + touch) ---------------------------------------

    setupListeners() {
        // Canvas: marquee start
        this.canvas.addEventListener('mousedown', (e) => this.onCanvasPointerDown(e));
        this.canvas.addEventListener('touchstart', (e) => this.onCanvasPointerDown(e), { passive: false });

        // Document: drag move / marquee update
        document.addEventListener('mousemove', (e) => this.onPointerMove(e));
        document.addEventListener('touchmove', (e) => this.onPointerMove(e), { passive: false });

        // Document: drag end / marquee end
        document.addEventListener('mouseup', (e) => this.onPointerUp(e));
        document.addEventListener('touchend', (e) => this.onPointerUp(e));
        document.addEventListener('touchcancel', (e) => this.onPointerUp(e));

        // Prevent text selection during drag/marquee
        document.addEventListener('selectstart', (e) => {
            if (this.draggedBlock || this.isSelecting) e.preventDefault();
        });
    }

    setupPaletteListeners() {
        const paletteBlocks = document.querySelectorAll('.palette-block');
        paletteBlocks.forEach(block => {
            block.addEventListener('mousedown', (e) => this.startDragFromPalette(e, block));
            block.addEventListener('touchstart', (e) => this.startDragFromPalette(e, block), { passive: false });
        });
    }

    /** Call from createBlock() to wire drag listeners onto a new canvas block. */
    registerBlock(block) {
        block.addEventListener('mousedown', (e) => this.startDragBlock(e, block));
        block.addEventListener('touchstart', (e) => this.startDragBlock(e, block), { passive: false });
    }

    // --- Pointer coordinate helpers ------------------------------------------

    /** Extract clientX/clientY from mouse or touch event. */
    getPointerPos(e) {
        if (e.touches && e.touches.length > 0) {
            return { clientX: e.touches[0].clientX, clientY: e.touches[0].clientY };
        }
        if (e.changedTouches && e.changedTouches.length > 0) {
            return { clientX: e.changedTouches[0].clientX, clientY: e.changedTouches[0].clientY };
        }
        return { clientX: e.clientX, clientY: e.clientY };
    }

    // --- Canvas pointer down (marquee) ---------------------------------------

    onCanvasPointerDown(e) {
        const target = e.target;
        if (target === this.canvas || target.classList.contains('canvas-hint')) {
            this.h.deselectAll();
            this.startSelection(e);
        }
    }

    startSelection(e) {
        if (e.cancelable) e.preventDefault();
        const { clientX, clientY } = this.getPointerPos(e);
        const canvasRect = this.canvas.getBoundingClientRect();
        this.isSelecting = true;
        this.selectionStart = {
            x: clientX - canvasRect.left,
            y: clientY - canvasRect.top
        };

        this.selectionBox = document.createElement('div');
        this.selectionBox.className = 'selection-box';
        this.selectionBox.style.left = this.selectionStart.x + 'px';
        this.selectionBox.style.top = this.selectionStart.y + 'px';
        this.canvas.appendChild(this.selectionBox);
    }

    updateSelection(e) {
        if (!this.isSelecting || !this.selectionBox) return;

        const { clientX, clientY } = this.getPointerPos(e);
        const canvasRect = this.canvas.getBoundingClientRect();
        const currentX = clientX - canvasRect.left;
        const currentY = clientY - canvasRect.top;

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

        this.h.getBlocks().forEach(block => {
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

        const blocks = this.h.getBlocks();
        const marqueeBlocks = blocks.filter(b => b.classList.contains('marquee-selected'));

        if (marqueeBlocks.length >= 1) {
            this.h.addToSelection(marqueeBlocks);
        }

        if (marqueeBlocks.length > 1) {
            this.h.onMarqueeGroup(marqueeBlocks);
        }

        marqueeBlocks.forEach(b => b.classList.remove('marquee-selected'));

        if (this.selectionBox) {
            this.selectionBox.remove();
            this.selectionBox = null;
        }

        this.isSelecting = false;
    }

    // --- Palette drag --------------------------------------------------------

    startDragFromPalette(e, paletteBlock) {
        if (e.cancelable) e.preventDefault();

        const type = paletteBlock.dataset.type;
        const value = paletteBlock.dataset.value;

        const block = this.h.createBlock(type, value);
        block.dataset.isNew = 'true';

        const { clientX, clientY } = this.getPointerPos(e);
        const canvasRect = this.canvas.getBoundingClientRect();
        block.style.left = (clientX - canvasRect.left - CONFIG.BLOCK_CENTER_OFFSET) + 'px';
        block.style.top = (clientY - canvasRect.top - CONFIG.BLOCK_CENTER_OFFSET) + 'px';

        this.draggedBlock = block;
        this.dragOffset = { x: CONFIG.BLOCK_CENTER_OFFSET, y: CONFIG.BLOCK_CENTER_OFFSET };
        block.classList.add('dragging');

        const hint = this.canvas.querySelector('.canvas-hint');
        if (hint) hint.style.display = 'none';
    }

    // --- Block drag ----------------------------------------------------------

    startDragBlock(e, block) {
        if (e.target.classList.contains('connection-point')) return;

        if (e.cancelable) e.preventDefault();
        e.stopPropagation();

        const { clientX, clientY } = this.getPointerPos(e);
        const rect = block.getBoundingClientRect();

        this.draggedBlock = block;
        this.dragOffset = {
            x: clientX - rect.left,
            y: clientY - rect.top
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

    // --- Pointer move --------------------------------------------------------

    onPointerMove(e) {
        if (this.isSelecting) {
            this.updateSelection(e);
            return;
        }

        if (!this.draggedBlock) return;
        if (e.cancelable) e.preventDefault();

        const { clientX, clientY } = this.getPointerPos(e);
        const canvasRect = this.canvas.getBoundingClientRect();
        let newX = clientX - canvasRect.left - this.dragOffset.x;
        let newY = clientY - canvasRect.top - this.dragOffset.y;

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
        if (clientX < paletteRect.right) {
            this.draggedBlock.classList.add('delete-hover');
        } else {
            this.draggedBlock.classList.remove('delete-hover');
        }
    }

    // --- Pointer up ----------------------------------------------------------

    onPointerUp(e) {
        if (this.isSelecting) {
            this.endSelection();
            return;
        }

        if (!this.draggedBlock) return;

        const wasNewBlock = this.draggedBlock.dataset.isNew === 'true';
        const blockType = this.draggedBlock.dataset.type;

        document.getElementById('palette').classList.remove('drag-active');

        const { clientX } = this.getPointerPos(e);
        const paletteRect = document.querySelector('.palette').getBoundingClientRect();

        if (clientX < paletteRect.right && !wasNewBlock) {
            // Drop existing block on palette → delete
            this.h.deleteBlock(this.draggedBlock);
            this.h.showDeleteToast();
        } else if (clientX < paletteRect.right && wasNewBlock) {
            // New block dropped on palette → auto-place on canvas
            this.draggedBlock.style.left = this.lastBlockPosition.x + 'px';
            this.draggedBlock.style.top = this.lastBlockPosition.y + 'px';

            this.lastBlockPosition.x += this.draggedBlock.offsetWidth + CONFIG.BLOCK_SPACING;

            this.h.trackBlockCreation(this.draggedBlock);
            this.h.autoEditNewBlock(this.draggedBlock, blockType);
        } else {
            // Dropped on canvas
            this.trySnap();

            if (wasNewBlock) {
                this.h.trackBlockCreation(this.draggedBlock);
                this.lastBlockPosition.x = parseFloat(this.draggedBlock.style.left) + this.draggedBlock.offsetWidth + CONFIG.BLOCK_SPACING;
                this.lastBlockPosition.y = parseFloat(this.draggedBlock.style.top);
            }

            if (wasNewBlock) {
                this.h.autoEditNewBlock(this.draggedBlock, blockType);
            }
        }

        this.clearHighlights();

        if (this.draggedBlock) {
            if (!wasNewBlock && clientX >= paletteRect.right) {
                const group = this.groupManager.getBlockGroup(this.draggedBlock);
                if (this.didPositionChange(this.draggedBlock, group)) {
                    this.h.pushMoveCommand(this.draggedBlock, group);
                }
            }

            this.draggedBlock.classList.remove('dragging');
            this.draggedBlock.classList.remove('delete-hover');
            delete this.draggedBlock.dataset.isNew;
        }

        this.draggedBlock = null;
        this.h.scheduleSave();
    }

    // --- Position change detection -------------------------------------------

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

    // --- Snap logic ----------------------------------------------------------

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

        const blocks = this.h.getBlocks();

        // Check individual blocks (not in groups)
        blocks.forEach(block => {
            if (excludeIds.includes(block.dataset.id)) return;
            if (block.dataset.groupId !== undefined) return;

            const blockLeft = parseFloat(block.style.left);
            const blockTop = parseFloat(block.style.top);
            const blockRight = blockLeft + block.offsetWidth;
            const blockBottom = blockTop + block.offsetHeight;
            const blockCenterX = (blockLeft + blockRight) / 2;
            const blockCenterY = (blockTop + blockBottom) / 2;

            const conns = [
                { dragPos: 'right', targetPos: 'left',
                  dx: draggedRight - blockLeft, dy: draggedCenterY - blockCenterY },
                { dragPos: 'left', targetPos: 'right',
                  dx: draggedLeft - blockRight, dy: draggedCenterY - blockCenterY },
                { dragPos: 'bottom', targetPos: 'top',
                  dx: draggedCenterX - blockCenterX, dy: draggedBottom - blockTop },
                { dragPos: 'top', targetPos: 'bottom',
                  dx: draggedCenterX - blockCenterX, dy: draggedTop - blockBottom }
            ];

            conns.forEach(conn => {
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

            const conns = [
                { dragPos: 'right', targetPos: 'left',
                  dx: draggedRight - bbox.left, dy: draggedCenterY - bbox.centerY },
                { dragPos: 'left', targetPos: 'right',
                  dx: draggedLeft - bbox.right, dy: draggedCenterY - bbox.centerY },
                { dragPos: 'bottom', targetPos: 'top',
                  dx: draggedCenterX - bbox.centerX, dy: draggedBottom - bbox.top },
                { dragPos: 'top', targetPos: 'bottom',
                  dx: draggedCenterX - bbox.centerX, dy: draggedTop - bbox.bottom }
            ];

            conns.forEach(conn => {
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
}
