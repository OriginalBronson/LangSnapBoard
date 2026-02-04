import './styles.css'

// Math Block Canvas Application

class MathBlockCanvas {
    constructor() {
        this.canvas = document.getElementById('canvas');
        this.blocks = [];
        this.connections = [];
        this.groups = [];
        this.draggedBlock = null;
        this.dragOffset = { x: 0, y: 0 };
        this.blockIdCounter = 0;
        this.groupIdCounter = 0;
        this.snapDistance = 30;

        // Marquee selection state
        this.isSelecting = false;
        this.selectionStart = { x: 0, y: 0 };
        this.selectionBox = null;

        // Undo/Redo history (Command Pattern)
        this.undoStack = [];
        this.redoStack = [];

        // Block selection state (multi-select)
        this.selectedBlocks = new Set();

        // Internal clipboard
        this.clipboard = null;
        this.pasteOffset = 20;

        // Track last added block position for auto-placement
        this.lastBlockPosition = { x: 30, y: 100 };

        // Mobile/touch state
        this.isMobile = false;
        this.touchStartTime = 0;
        this.longPressTimeout = null;
        this.longPressDuration = 500; // ms for long press to delete

        // Group colors
        this.groupColors = [
            '#9b59b6', // purple
            '#3498db', // blue
            '#e67e22', // orange
            '#1abc9c', // teal
            '#e91e63', // pink
            '#8bc34a', // lime
            '#00bcd4', // cyan
            '#ff5722', // deep orange
        ];
        this.colorIndex = 0;

        this.init();
    }

    init() {
        this.checkMobile();
        this.setupPaletteListeners();
        this.setupCanvasListeners();
        this.setupKeyboardListeners();
        this.setupMobileMenu();
        this.createToastContainer();

        // Re-check mobile on resize
        window.addEventListener('resize', () => this.checkMobile());
    }

    checkMobile() {
        this.isMobile = window.matchMedia('(max-width: 768px)').matches ||
                        window.matchMedia('(pointer: coarse)').matches;
    }

    setupMobileMenu() {
        const menuToggle = document.getElementById('mobileMenuToggle');
        const palette = document.getElementById('palette');
        const overlay = document.getElementById('mobileOverlay');
        const closeBtn = document.getElementById('paletteClose');

        if (!menuToggle || !palette || !overlay) return;

        const openPalette = () => {
            palette.classList.add('open');
            menuToggle.classList.add('active');
            overlay.classList.add('visible');
            document.body.style.overflow = 'hidden';
        };

        const closePalette = () => {
            palette.classList.remove('open');
            menuToggle.classList.remove('active');
            overlay.classList.remove('visible');
            document.body.style.overflow = '';
        };

        menuToggle.addEventListener('click', () => {
            if (palette.classList.contains('open')) {
                closePalette();
            } else {
                openPalette();
            }
        });

        // Close palette when clicking overlay
        overlay.addEventListener('click', closePalette);

        // Close button
        if (closeBtn) {
            closeBtn.addEventListener('click', closePalette);
        }

        // Close palette when dragging a block out (for mobile UX)
        this.closeMobilePalette = closePalette;
    }

    createToastContainer() {
        const container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }

    showToast(message, undoAction = null) {
        const container = document.getElementById('toast-container');
        const toast = document.createElement('div');
        toast.className = 'toast';

        const text = document.createElement('span');
        text.textContent = message;
        toast.appendChild(text);

        let timeoutId;

        if (undoAction) {
            const undoBtn = document.createElement('button');
            undoBtn.className = 'toast-undo-btn';
            undoBtn.textContent = 'Undo';
            undoBtn.addEventListener('click', () => {
                undoAction();
                clearTimeout(timeoutId);
                toast.classList.remove('show');
                setTimeout(() => toast.remove(), 300);
            });
            toast.appendChild(undoBtn);
        }

        container.appendChild(toast);

        // Trigger animation
        requestAnimationFrame(() => toast.classList.add('show'));

        // Remove after delay
        timeoutId = setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, 4000);
    }

    // Command Pattern: Push a command to the undo stack and clear redo stack
    pushCommand(command) {
        this.undoStack.push(command);
        this.redoStack = []; // New action invalidates redo history
    }

    // Block selection methods (multi-select)
    selectBlock(block, addToSelection = false) {
        if (!addToSelection) {
            this.deselectAll();
        }
        this.selectedBlocks.add(block);
        block.classList.add('selected');
    }

    deselectBlock(block) {
        this.selectedBlocks.delete(block);
        block.classList.remove('selected');
    }

    deselectAll() {
        this.selectedBlocks.forEach(b => b.classList.remove('selected'));
        this.selectedBlocks.clear();
    }

    toggleBlockSelection(block) {
        if (this.selectedBlocks.has(block)) {
            this.deselectBlock(block);
        } else {
            this.selectedBlocks.add(block);
            block.classList.add('selected');
        }
    }

    isSelected(block) {
        return this.selectedBlocks.has(block);
    }

    getSelectedBlocks() {
        return Array.from(this.selectedBlocks);
    }

    selectAllBlocks() {
        this.blocks.forEach(block => {
            this.selectedBlocks.add(block);
            block.classList.add('selected');
        });
    }

    setupPaletteListeners() {
        const paletteBlocks = document.querySelectorAll('.palette-block');

        paletteBlocks.forEach(block => {
            // Mouse events
            block.addEventListener('mousedown', (e) => this.startDragFromPalette(e, block));

            // Touch events
            block.addEventListener('touchstart', (e) => this.startDragFromPalette(e, block), { passive: false });
        });
    }

    setupCanvasListeners() {
        // Mouse events
        this.canvas.addEventListener('mousedown', (e) => this.onCanvasMouseDown(e));
        document.addEventListener('mousemove', (e) => this.onMouseMove(e));
        document.addEventListener('mouseup', (e) => this.onMouseUp(e));

        // Touch events
        this.canvas.addEventListener('touchstart', (e) => this.onCanvasTouchStart(e), { passive: false });
        document.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false });
        document.addEventListener('touchend', (e) => this.onTouchEnd(e));
        document.addEventListener('touchcancel', (e) => this.onTouchEnd(e));

        document.addEventListener('selectstart', (e) => {
            if (this.draggedBlock || this.isSelecting) e.preventDefault();
        });
    }

    setupKeyboardListeners() {
        document.addEventListener('keydown', (e) => {
            // Don't handle shortcuts while editing
            const isEditing = document.activeElement?.classList.contains('block-input');
            if (isEditing && !e.metaKey && !e.ctrlKey) return;

            // Ctrl/Cmd + Shift + Z for redo
            if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
                e.preventDefault();
                this.redo();
                return;
            }

            // Cmd/Ctrl + Z for undo
            if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
                e.preventDefault();
                this.undo();
                return;
            }

            // Cmd/Ctrl + C for copy
            if ((e.metaKey || e.ctrlKey) && e.key === 'c') {
                if (this.selectedBlocks.size > 0) {
                    e.preventDefault();
                    this.copySelectedBlocks();
                }
                return;
            }

            // Cmd/Ctrl + X for cut
            if ((e.metaKey || e.ctrlKey) && e.key === 'x') {
                if (this.selectedBlocks.size > 0) {
                    e.preventDefault();
                    this.cutSelectedBlocks();
                }
                return;
            }

            // Cmd/Ctrl + V for paste
            if ((e.metaKey || e.ctrlKey) && e.key === 'v') {
                if (this.clipboard) {
                    e.preventDefault();
                    this.pasteFromClipboard();
                }
                return;
            }

            // Cmd/Ctrl + D for duplicate
            if ((e.metaKey || e.ctrlKey) && e.key === 'd') {
                if (this.selectedBlocks.size > 0) {
                    e.preventDefault();
                    this.duplicateSelectedBlocks();
                }
                return;
            }

            // Cmd/Ctrl + A for select all
            if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
                e.preventDefault();
                this.selectAllBlocks();
                return;
            }

            // Delete/Backspace to remove selected blocks
            if (e.key === 'Delete' || e.key === 'Backspace') {
                if (this.selectedBlocks.size > 0 && !isEditing) {
                    e.preventDefault();
                    this.deleteSelectedBlocks();
                }
            }

            // Enter to evaluate selected expression
            if (e.key === 'Enter') {
                if (!isEditing && this.selectedBlocks.size > 0) {
                    e.preventDefault();
                    this.evaluateSelectedExpression();
                }
            }
        });
    }

    onCanvasMouseDown(e) {
        // Only start selection if clicking directly on the canvas (not on a block)
        if (e.target === this.canvas || e.target.classList.contains('canvas-hint')) {
            this.deselectAll(); // Deselect any selected blocks
            this.startSelection(e);
        }
    }

    onCanvasTouchStart(e) {
        // Only start selection if touching directly on the canvas (not on a block)
        if (e.target === this.canvas || e.target.classList.contains('canvas-hint') ||
            e.target.classList.contains('hint-main') || e.target.classList.contains('hint-tips')) {
            this.deselectAll();
            // Convert touch to mouse-like event
            const touch = e.touches[0];
            const mouseEvent = {
                clientX: touch.clientX,
                clientY: touch.clientY,
                target: e.target
            };
            this.startSelection(mouseEvent);
            e.preventDefault();
        }
    }

    onTouchMove(e) {
        if (!this.draggedBlock && !this.isSelecting) return;

        e.preventDefault();

        const touch = e.touches[0];
        const mouseEvent = {
            clientX: touch.clientX,
            clientY: touch.clientY
        };

        this.onMouseMove(mouseEvent);
    }

    onTouchEnd(e) {
        // Clear any long press timeout
        if (this.longPressTimeout) {
            clearTimeout(this.longPressTimeout);
            this.longPressTimeout = null;
        }

        // Use changedTouches for the final position
        const touch = e.changedTouches ? e.changedTouches[0] : null;
        const mouseEvent = touch ? {
            clientX: touch.clientX,
            clientY: touch.clientY
        } : { clientX: 0, clientY: 0 };

        this.onMouseUp(mouseEvent);
    }

    // Helper to get coordinates from either mouse or touch event
    getEventCoords(e) {
        if (e.touches && e.touches.length > 0) {
            return { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }
        if (e.changedTouches && e.changedTouches.length > 0) {
            return { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY };
        }
        return { x: e.clientX, y: e.clientY };
    }

    startSelection(e) {
        const canvasRect = this.canvas.getBoundingClientRect();
        this.isSelecting = true;
        this.selectionStart = {
            x: e.clientX - canvasRect.left,
            y: e.clientY - canvasRect.top
        };

        // Create selection box element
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

        // Highlight blocks within selection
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

            // Check if block overlaps with selection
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

        // Select all marquee-selected blocks (including single block)
        if (marqueeBlocks.length >= 1) {
            marqueeBlocks.forEach(b => {
                this.selectedBlocks.add(b);
                b.classList.add('selected');
            });
        }

        // Create group only if 2+ blocks selected
        if (marqueeBlocks.length > 1) {
            this.createGroup(marqueeBlocks);
        }

        // Clear marquee visuals
        marqueeBlocks.forEach(b => b.classList.remove('marquee-selected'));

        if (this.selectionBox) {
            this.selectionBox.remove();
            this.selectionBox = null;
        }

        this.isSelecting = false;
    }

    createGroup(blocks) {
        const groupId = this.groupIdCounter++;
        const color = this.groupColors[this.colorIndex % this.groupColors.length];
        this.colorIndex++;

        // Store block IDs and their relative positions
        const blockData = blocks.map(block => ({
            id: block.dataset.id,
            element: block
        }));

        const group = {
            id: groupId,
            blockIds: blockData.map(b => b.id),
            blocks: blocks,
            color: color
        };

        // Mark blocks as part of this group
        blocks.forEach(block => {
            block.dataset.groupId = groupId;
            block.classList.add('grouped');
            block.style.setProperty('--group-color', color);
        });

        this.groups.push(group);

        // Add command to undo stack (Command Pattern)
        const groupIdToUndo = groupId;
        this.pushCommand({
            type: 'group',
            undo: () => {
                this.ungroupByGroupId(groupIdToUndo);
            },
            redo: () => {
                this.regroupBlocks(groupIdToUndo, [...group.blockIds], color);
            }
        });

        this.showToast(`Grouped ${blocks.length} blocks`, () => {
            this.undo();
        });

        // Auto-evaluate if group contains an equals sign
        const hasEquals = blocks.some(b => b.dataset.type === 'operator' && b.dataset.value === '=');
        if (hasEquals) {
            // Use setTimeout to let the group finish forming
            setTimeout(() => this.evaluateSelectedExpression(), 100);
        }
    }

    regroupBlocks(groupId, blockIds, color) {
        // Find the blocks by their IDs
        const blocks = blockIds.map(id => this.blocks.find(b => b.dataset.id === id)).filter(Boolean);
        if (blocks.length < 2) return;

        const group = {
            id: groupId,
            blockIds: blockIds,
            blocks: blocks,
            color: color
        };

        // Mark blocks as part of this group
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

        // Remove group markers from blocks
        group.blocks.forEach(block => {
            delete block.dataset.groupId;
            block.classList.remove('grouped');
            block.style.removeProperty('--group-color');
        });

        this.groups.splice(groupIndex, 1);
    }

    undo() {
        if (this.undoStack.length === 0) return;

        const command = this.undoStack.pop();
        command.undo();
        this.redoStack.push(command);
        this.showToast('Undo');
    }

    redo() {
        if (this.redoStack.length === 0) return;

        const command = this.redoStack.pop();
        command.redo();
        this.undoStack.push(command);
        this.showToast('Redo');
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

    startDragFromPalette(e, paletteBlock) {
        e.preventDefault();

        const type = paletteBlock.dataset.type;
        const value = paletteBlock.dataset.value;

        // Get coordinates from mouse or touch event
        const coords = this.getEventCoords(e);

        // Create a new block on the canvas
        const block = this.createBlock(type, value);

        // Mark as new for auto-edit behavior
        block.dataset.isNew = 'true';

        // Position it at the touch/mouse point
        const canvasRect = this.canvas.getBoundingClientRect();
        const offsetSize = this.isMobile ? 30 : 25;
        block.style.left = (coords.x - canvasRect.left - offsetSize) + 'px';
        block.style.top = (coords.y - canvasRect.top - offsetSize) + 'px';

        // Start dragging
        this.draggedBlock = block;
        this.dragOffset = { x: offsetSize, y: offsetSize };
        block.classList.add('dragging');
        if (this.isMobile) {
            block.classList.add('touch-dragging');
        }

        // Close mobile palette when starting to drag
        if (this.isMobile && this.closeMobilePalette) {
            this.closeMobilePalette();
        }

        // Add dragging class to app for preventing text selection
        document.querySelector('.app').classList.add('dragging');

        // Hide hint
        const hint = this.canvas.querySelector('.canvas-hint');
        if (hint) hint.style.display = 'none';
    }

    createBlock(type, value) {
        const block = document.createElement('div');
        block.className = 'block';
        block.dataset.id = this.blockIdCounter++;
        block.dataset.type = type;
        block.dataset.value = value;

        // Set display content
        if (type === 'fraction') {
            block.classList.add('fraction');
            block.textContent = '';
        } else if (type === 'variable') {
            block.classList.add('variable');
            // Display blank for "_" placeholder, otherwise show the value
            block.textContent = value === '_' ? '' : value;
        } else if (type === 'operator') {
            // Use proper display symbols
            const symbols = { '+': '+', '-': '−', '*': '×', '=': '=' };
            block.textContent = symbols[value] || value;
        } else if (type === 'number') {
            block.classList.add('number');
            block.textContent = '?';
            block.dataset.value = '';
        } else {
            block.textContent = value;
        }

        // Add connection points
        this.addConnectionPoints(block, type);

        // Add drag listener (mouse)
        block.addEventListener('mousedown', (e) => this.startDragBlock(e, block));

        // Add drag listener (touch)
        block.addEventListener('touchstart', (e) => this.startDragBlockTouch(e, block), { passive: false });

        // Click to select block (and edit for number/variable blocks)
        block.addEventListener('click', (e) => {
            if (!block.classList.contains('dragging')) {
                const addToSelection = e.shiftKey || e.metaKey || e.ctrlKey;
                if (addToSelection) {
                    this.toggleBlockSelection(block);
                } else {
                    this.selectBlock(block);
                }
                // Edit number/variable blocks only on simple click
                if (type === 'number' && !addToSelection) {
                    this.editNumberBlock(block);
                } else if (type === 'variable' && !addToSelection) {
                    this.editVariableBlock(block);
                }
            }
        });

        // Double-click to delete (but not for number blocks during editing)
        block.addEventListener('dblclick', (e) => {
            if (!block.classList.contains('editing')) {
                this.deleteBlock(block);
                this.showToast('Block deleted', () => this.undo());
            }
        });

        this.canvas.appendChild(block);
        this.blocks.push(block);

        return block;
    }

    editNumberBlock(block) {
        if (block.classList.contains('editing')) return;

        block.classList.add('editing');

        const currentValue = block.dataset.value || '';
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'block-input';
        input.value = currentValue;
        input.placeholder = '0';
        input.inputMode = 'decimal';

        // Only allow numeric input (digits, decimal point, negative sign)
        input.addEventListener('input', () => {
            // Remove any characters that aren't digits, decimal, or minus
            let value = input.value.replace(/[^0-9.\-]/g, '');
            // Only allow one decimal point
            const parts = value.split('.');
            if (parts.length > 2) {
                value = parts[0] + '.' + parts.slice(1).join('');
            }
            // Only allow minus at the start
            if (value.indexOf('-') > 0) {
                value = value.replace(/-/g, '');
                if (input.value.startsWith('-')) {
                    value = '-' + value;
                }
            }
            // Only allow one minus sign
            const minusCount = (value.match(/-/g) || []).length;
            if (minusCount > 1) {
                value = '-' + value.replace(/-/g, '');
            }
            input.value = value;
        });

        // Clear the block content and add input
        block.textContent = '';
        block.appendChild(input);

        // Re-add connection points
        this.addConnectionPoints(block, 'number');

        input.focus();
        input.select();

        const finishEdit = () => {
            const newValue = input.value.trim();
            block.classList.remove('editing');

            // Remove input and connection points
            block.innerHTML = '';

            // Set new value
            if (newValue && !isNaN(newValue)) {
                block.dataset.value = newValue;
                block.textContent = newValue;
            } else if (newValue) {
                // Allow non-numeric values too (like expressions)
                block.dataset.value = newValue;
                block.textContent = newValue;
            } else {
                block.dataset.value = '';
                block.textContent = '?';
            }

            // Re-add connection points
            this.addConnectionPoints(block, 'number');
        };

        input.addEventListener('blur', finishEdit);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                input.blur();
            } else if (e.key === 'Escape') {
                input.value = currentValue;
                input.blur();
            }
        });

        // Prevent drag while editing
        input.addEventListener('mousedown', (e) => e.stopPropagation());
    }

    editVariableBlock(block) {
        if (block.classList.contains('editing')) return;

        block.classList.add('editing');

        const currentValue = block.dataset.value || '';
        // Don't show "_" in the input field
        const displayValue = currentValue === '_' ? '' : currentValue;

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'block-input';
        input.value = displayValue;
        input.placeholder = 'x';

        // Clear the block content and add input
        block.textContent = '';
        block.appendChild(input);

        // Re-add connection points
        this.addConnectionPoints(block, 'variable');

        input.focus();
        input.select();

        const finishEdit = () => {
            const newValue = input.value.trim();
            block.classList.remove('editing');

            // Remove input and connection points
            block.innerHTML = '';

            // Set new value
            if (newValue) {
                block.dataset.value = newValue;
                block.textContent = newValue;
            } else {
                // Empty input means blank variable
                block.dataset.value = '_';
                block.textContent = '';
            }

            // Re-add connection points
            this.addConnectionPoints(block, 'variable');
        };

        input.addEventListener('blur', finishEdit);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                input.blur();
            } else if (e.key === 'Escape') {
                input.value = displayValue;
                input.blur();
            }
        });

        // Prevent drag while editing
        input.addEventListener('mousedown', (e) => e.stopPropagation());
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

        // Store original positions for group dragging
        const group = this.getBlockGroup(block);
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

        // Show delete zone
        document.getElementById('palette').classList.add('drag-active');

        // Break existing connections when dragging
        this.breakConnections(block);
    }

    startDragBlockTouch(e, block) {
        if (e.target.classList.contains('connection-point')) return;

        e.preventDefault();
        e.stopPropagation();

        const touch = e.touches[0];
        const rect = block.getBoundingClientRect();

        // Track touch start time for long press detection
        this.touchStartTime = Date.now();
        this.touchStartBlock = block;

        // Set up long press for deletion
        this.longPressTimeout = setTimeout(() => {
            // Long press detected - delete the block
            if (this.touchStartBlock && !this.draggedBlock?.classList.contains('dragging')) {
                this.deleteBlock(this.touchStartBlock);
                this.showToast('Block deleted', () => this.undo());
                this.touchStartBlock = null;
            }
        }, this.longPressDuration);

        this.draggedBlock = block;
        this.dragOffset = {
            x: touch.clientX - rect.left,
            y: touch.clientY - rect.top
        };

        // Store original positions for group dragging
        const group = this.getBlockGroup(block);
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
        block.classList.add('touch-dragging');

        // Add dragging class to app
        document.querySelector('.app').classList.add('dragging');

        // Show delete zone
        document.getElementById('palette').classList.add('drag-active');

        // Break existing connections when dragging
        this.breakConnections(block);
    }

    onMouseMove(e) {
        if (this.isSelecting) {
            this.updateSelection(e);
            return;
        }

        if (!this.draggedBlock) return;

        // Cancel long press if we're moving (user is dragging, not long-pressing)
        if (this.longPressTimeout) {
            clearTimeout(this.longPressTimeout);
            this.longPressTimeout = null;
        }

        const canvasRect = this.canvas.getBoundingClientRect();
        let newX = e.clientX - canvasRect.left - this.dragOffset.x;
        let newY = e.clientY - canvasRect.top - this.dragOffset.y;

        // Keep within canvas bounds
        newX = Math.max(0, Math.min(newX, canvasRect.width - this.draggedBlock.offsetWidth));
        newY = Math.max(0, Math.min(newY, canvasRect.height - this.draggedBlock.offsetHeight));

        // Calculate delta for group movement
        const deltaX = newX - parseFloat(this.draggedBlock.dataset.originalX);
        const deltaY = newY - parseFloat(this.draggedBlock.dataset.originalY);

        // Check if block is in a group
        const group = this.getBlockGroup(this.draggedBlock);
        if (group) {
            // Move all blocks in the group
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

        // Check for potential snap targets
        this.highlightSnapTargets();

        // Check if over palette (for deletion)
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

        // Hide delete zone
        document.getElementById('palette').classList.remove('drag-active');

        // Check if dropped over palette (delete)
        // But don't delete new blocks - place them on the canvas instead
        const paletteRect = document.querySelector('.palette').getBoundingClientRect();
        if (e.clientX < paletteRect.right && !wasNewBlock) {
            this.deleteBlock(this.draggedBlock);
            this.showToast('Block deleted', () => this.undo());
        } else if (e.clientX < paletteRect.right && wasNewBlock) {
            // New block clicked but not dragged - place it to the right of last block
            this.draggedBlock.style.left = this.lastBlockPosition.x + 'px';
            this.draggedBlock.style.top = this.lastBlockPosition.y + 'px';

            // Update last block position for next block (to the right with gap)
            this.lastBlockPosition.x += this.draggedBlock.offsetWidth + 10;

            // Track block creation for undo
            this.trackBlockCreation(this.draggedBlock);

            // Auto-edit new number/variable blocks
            if (blockType === 'number') {
                const blockToEdit = this.draggedBlock;
                setTimeout(() => this.editNumberBlock(blockToEdit), 50);
            } else if (blockType === 'variable') {
                const blockToEdit = this.draggedBlock;
                setTimeout(() => this.editVariableBlock(blockToEdit), 50);
            }
        } else {
            // Try to snap to nearby blocks
            this.trySnap();

            // Track block creation for undo (if it's a new block)
            if (wasNewBlock) {
                this.trackBlockCreation(this.draggedBlock);

                // Update last block position for next auto-placed block
                this.lastBlockPosition.x = parseFloat(this.draggedBlock.style.left) + this.draggedBlock.offsetWidth + 10;
                this.lastBlockPosition.y = parseFloat(this.draggedBlock.style.top);
            }

            // Auto-edit new number/variable blocks
            if (wasNewBlock && blockType === 'number') {
                const blockToEdit = this.draggedBlock;
                setTimeout(() => this.editNumberBlock(blockToEdit), 50);
            } else if (wasNewBlock && blockType === 'variable') {
                const blockToEdit = this.draggedBlock;
                setTimeout(() => this.editVariableBlock(blockToEdit), 50);
            }
        }

        this.clearHighlights();

        if (this.draggedBlock) {
            // Track move for undo (only if not new and not deleted)
            if (!wasNewBlock && e.clientX >= paletteRect.right) {
                const group = this.getBlockGroup(this.draggedBlock);
                if (this.didPositionChange(this.draggedBlock, group)) {
                    this.pushMoveCommand(this.draggedBlock, group);
                }
            }

            this.draggedBlock.classList.remove('dragging');
            this.draggedBlock.classList.remove('delete-hover');
            this.draggedBlock.classList.remove('touch-dragging');
            delete this.draggedBlock.dataset.isNew;
        }

        this.draggedBlock = null;
        this.touchStartBlock = null;

        // Remove dragging class from app
        document.querySelector('.app')?.classList.remove('dragging');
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

            this.pushCommand({
                type: 'move',
                undo: () => {
                    positions.forEach(p => {
                        const b = this.blocks.find(x => x.dataset.id === p.blockId);
                        if (b) {
                            b.style.left = p.fromX;
                            b.style.top = p.fromY;
                        }
                    });
                },
                redo: () => {
                    positions.forEach(p => {
                        const b = this.blocks.find(x => x.dataset.id === p.blockId);
                        if (b) {
                            b.style.left = p.toX;
                            b.style.top = p.toY;
                        }
                    });
                }
            });
        } else {
            const fromX = block.dataset.originalX;
            const fromY = block.dataset.originalY;
            const toX = block.style.left;
            const toY = block.style.top;
            const blockId = block.dataset.id;

            this.pushCommand({
                type: 'move',
                undo: () => {
                    const b = this.blocks.find(x => x.dataset.id === blockId);
                    if (b) {
                        b.style.left = fromX;
                        b.style.top = fromY;
                    }
                },
                redo: () => {
                    const b = this.blocks.find(x => x.dataset.id === blockId);
                    if (b) {
                        b.style.left = toX;
                        b.style.top = toY;
                    }
                }
            });
        }
    }

    highlightSnapTargets() {
        this.clearHighlights();

        const snapTarget = this.findSnapTarget();
        if (snapTarget) {
            if (snapTarget.isGroup) {
                // Highlight all blocks in the target group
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

        // Get the group of the dragged block (if any)
        const draggedGroup = this.getBlockGroup(this.draggedBlock);
        const excludeIds = draggedGroup ? draggedGroup.blockIds : [this.draggedBlock.dataset.id];
        const excludeGroupId = draggedGroup ? draggedGroup.id : null;

        // Calculate dragged bounding box (use group bbox if in a group)
        let draggedLeft, draggedTop, draggedRight, draggedBottom, draggedCenterX, draggedCenterY;

        if (draggedGroup) {
            const bbox = this.getGroupBoundingBox(draggedGroup);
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
        let closestDistance = this.snapDistance;

        // Check individual blocks (that aren't in groups)
        this.blocks.forEach(block => {
            if (excludeIds.includes(block.dataset.id)) return;

            // Skip blocks that are in groups - we'll check groups separately
            if (block.dataset.groupId !== undefined) return;

            const blockLeft = parseFloat(block.style.left);
            const blockTop = parseFloat(block.style.top);
            const blockRight = blockLeft + block.offsetWidth;
            const blockBottom = blockTop + block.offsetHeight;
            const blockCenterX = (blockLeft + blockRight) / 2;
            const blockCenterY = (blockTop + blockBottom) / 2;

            const connections = [
                { dragPos: 'right', targetPos: 'left',
                  dx: draggedRight - blockLeft,
                  dy: draggedCenterY - blockCenterY },
                { dragPos: 'left', targetPos: 'right',
                  dx: draggedLeft - blockRight,
                  dy: draggedCenterY - blockCenterY },
                { dragPos: 'bottom', targetPos: 'top',
                  dx: draggedCenterX - blockCenterX,
                  dy: draggedBottom - blockTop },
                { dragPos: 'top', targetPos: 'bottom',
                  dx: draggedCenterX - blockCenterX,
                  dy: draggedTop - blockBottom }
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
        this.groups.forEach(group => {
            // Skip if this is the same group as the dragged block
            if (excludeGroupId !== null && group.id === excludeGroupId) return;

            const bbox = this.getGroupBoundingBox(group);

            const connections = [
                { dragPos: 'right', targetPos: 'left',
                  dx: draggedRight - bbox.left,
                  dy: draggedCenterY - bbox.centerY },
                { dragPos: 'left', targetPos: 'right',
                  dx: draggedLeft - bbox.right,
                  dy: draggedCenterY - bbox.centerY },
                { dragPos: 'bottom', targetPos: 'top',
                  dx: draggedCenterX - bbox.centerX,
                  dy: draggedBottom - bbox.top },
                { dragPos: 'top', targetPos: 'bottom',
                  dx: draggedCenterX - bbox.centerX,
                  dy: draggedTop - bbox.bottom }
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

        const draggedGroup = this.getBlockGroup(this.draggedBlock);

        // Get the bounding box of what we're dragging (single block or group)
        let draggedBbox;
        if (draggedGroup) {
            draggedBbox = this.getGroupBoundingBox(draggedGroup);
        } else {
            const left = parseFloat(this.draggedBlock.style.left);
            const top = parseFloat(this.draggedBlock.style.top);
            draggedBbox = {
                left: left,
                top: top,
                right: left + this.draggedBlock.offsetWidth,
                bottom: top + this.draggedBlock.offsetHeight,
                width: this.draggedBlock.offsetWidth,
                height: this.draggedBlock.offsetHeight,
                centerX: left + this.draggedBlock.offsetWidth / 2,
                centerY: top + this.draggedBlock.offsetHeight / 2
            };
        }

        // Get the target's bounding box
        let targetBbox;
        if (target.isGroup) {
            targetBbox = target.bbox;
        } else {
            const left = parseFloat(target.block.style.left);
            const top = parseFloat(target.block.style.top);
            targetBbox = {
                left: left,
                top: top,
                right: left + target.block.offsetWidth,
                bottom: top + target.block.offsetHeight,
                width: target.block.offsetWidth,
                height: target.block.offsetHeight,
                centerX: left + target.block.offsetWidth / 2,
                centerY: top + target.block.offsetHeight / 2
            };
        }

        let deltaX = 0, deltaY = 0;

        // Calculate snap position based on which sides are connecting
        if (target.dragPos === 'right' && target.targetPos === 'left') {
            // Snap dragged right edge to target's left edge
            deltaX = targetBbox.left - draggedBbox.right - 5;
            deltaY = targetBbox.centerY - draggedBbox.centerY;
        } else if (target.dragPos === 'left' && target.targetPos === 'right') {
            // Snap dragged left edge to target's right edge
            deltaX = targetBbox.right - draggedBbox.left + 5;
            deltaY = targetBbox.centerY - draggedBbox.centerY;
        } else if (target.dragPos === 'bottom' && target.targetPos === 'top') {
            // Snap dragged bottom edge to target's top edge
            deltaX = targetBbox.centerX - draggedBbox.centerX;
            deltaY = targetBbox.top - draggedBbox.bottom - 5;
        } else if (target.dragPos === 'top' && target.targetPos === 'bottom') {
            // Snap dragged top edge to target's bottom edge
            deltaX = targetBbox.centerX - draggedBbox.centerX;
            deltaY = targetBbox.bottom - draggedBbox.top + 5;
        }

        // Apply the delta to move the dragged block(s)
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

        // Create connection (for tracking purposes)
        if (!target.isGroup) {
            this.createConnection(this.draggedBlock, target.block, target.dragPos, target.targetPos);
        }
    }

    createConnection(block1, block2, pos1, pos2) {
        const connection = {
            id: `${block1.dataset.id}-${block2.dataset.id}`,
            block1: block1,
            block2: block2,
            pos1: pos1,
            pos2: pos2
        };

        this.connections.push(connection);
    }

    breakConnections(block) {
        this.connections = this.connections.filter(conn =>
            conn.block1 !== block && conn.block2 !== block
        );
    }

    deleteBlock(block, addToUndoStack = true) {
        // Capture state for undo BEFORE making any changes
        const blockState = {
            type: block.dataset.type,
            value: block.dataset.value,
            left: block.style.left,
            top: block.style.top,
            id: block.dataset.id
        };

        // Capture group membership
        const group = this.getBlockGroup(block);
        let groupState = null;
        if (group) {
            groupState = {
                id: group.id,
                color: group.color,
                wasLastMember: group.blocks.length <= 2, // Will dissolve after removal
                remainingBlockId: group.blocks.length === 2
                    ? group.blocks.find(b => b !== block)?.dataset.id
                    : null
            };
        }

        // Capture connections that will be broken
        const connectionStates = this.connections
            .filter(conn => conn.block1 === block || conn.block2 === block)
            .map(conn => ({
                otherBlockId: conn.block1 === block ? conn.block2.dataset.id : conn.block1.dataset.id,
                pos1: conn.block1 === block ? conn.pos1 : conn.pos2,
                pos2: conn.block1 === block ? conn.pos2 : conn.pos1,
                wasBlock1: conn.block1 === block
            }));

        // Add command to undo stack before deletion (Command Pattern)
        if (addToUndoStack) {
            const capturedBlockState = blockState;
            const capturedGroupState = groupState;
            const capturedConnectionStates = connectionStates;
            this.pushCommand({
                type: 'delete',
                undo: () => {
                    this.restoreBlock(capturedBlockState, capturedGroupState, capturedConnectionStates);
                },
                redo: () => {
                    // Find the block by its position (it was restored at the same location)
                    const blockToDelete = this.blocks.find(b =>
                        b.style.left === capturedBlockState.left &&
                        b.style.top === capturedBlockState.top &&
                        b.dataset.type === capturedBlockState.type
                    );
                    if (blockToDelete) {
                        this.deleteBlock(blockToDelete, false);
                    }
                }
            });
        }

        // Now perform the actual deletion
        if (group) {
            const idx = group.blocks.indexOf(block);
            if (idx > -1) {
                group.blocks.splice(idx, 1);
                group.blockIds = group.blockIds.filter(id => id !== block.dataset.id);
            }
            // If group has only one block left, dissolve the group
            if (group.blocks.length <= 1) {
                if (group.blocks.length === 1) {
                    delete group.blocks[0].dataset.groupId;
                    group.blocks[0].classList.remove('grouped');
                    group.blocks[0].style.removeProperty('--group-color');
                }
                this.groups = this.groups.filter(g => g.id !== group.id);
            }
        }

        this.breakConnections(block);
        const index = this.blocks.indexOf(block);
        if (index > -1) {
            this.blocks.splice(index, 1);
        }
        block.remove();

        // Show hint if no blocks left
        if (this.blocks.length === 0) {
            const hint = this.canvas.querySelector('.canvas-hint');
            if (hint) hint.style.display = 'block';
        }
    }

    restoreBlock(blockState, groupState, connectionStates) {
        // Recreate the block
        const block = this.createBlock(blockState.type, blockState.value);

        // Restore position
        block.style.left = blockState.left;
        block.style.top = blockState.top;

        // For number blocks, restore the display value
        if (blockState.type === 'number') {
            if (blockState.value && blockState.value !== '') {
                block.textContent = '';
                block.dataset.value = blockState.value;
                // Need to rebuild content without connection points interfering
                const connectionPoints = block.querySelectorAll('.connection-point');
                connectionPoints.forEach(cp => cp.remove());
                block.textContent = blockState.value;
                this.addConnectionPoints(block, 'number');
            }
        }

        // For variable blocks, restore the display value
        if (blockState.type === 'variable') {
            block.dataset.value = blockState.value;
            const connectionPoints = block.querySelectorAll('.connection-point');
            connectionPoints.forEach(cp => cp.remove());
            block.textContent = blockState.value === '_' ? '' : blockState.value;
            this.addConnectionPoints(block, 'variable');
        }

        // Restore group membership
        if (groupState) {
            let group = this.groups.find(g => g.id === groupState.id);

            if (!group) {
                // Group was dissolved, need to recreate it
                group = {
                    id: groupState.id,
                    blockIds: [],
                    blocks: [],
                    color: groupState.color
                };
                this.groups.push(group);

                // If there was a remaining block that lost its group, re-add it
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

            // Add restored block to group
            block.dataset.groupId = groupState.id;
            block.classList.add('grouped');
            block.style.setProperty('--group-color', groupState.color);
            group.blocks.push(block);
            group.blockIds.push(block.dataset.id);
        }

        // Restore connections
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

        // Hide hint since we have a block now
        const hint = this.canvas.querySelector('.canvas-hint');
        if (hint) hint.style.display = 'none';

        return block;
    }

    trackBlockCreation(block) {
        // Capture block state for undo/redo
        const blockState = {
            type: block.dataset.type,
            value: block.dataset.value,
            left: block.style.left,
            top: block.style.top
        };

        this.pushCommand({
            type: 'create',
            undo: () => {
                // Find the block and remove it (without adding to undo stack)
                const blockToRemove = this.blocks.find(b =>
                    b.style.left === blockState.left &&
                    b.style.top === blockState.top &&
                    b.dataset.type === blockState.type
                );
                if (blockToRemove) {
                    this.deleteBlock(blockToRemove, false);
                }
            },
            redo: () => {
                // Recreate the block
                const newBlock = this.createBlock(blockState.type, blockState.value);
                newBlock.style.left = blockState.left;
                newBlock.style.top = blockState.top;

                // For number blocks, restore the display value
                if (blockState.type === 'number' && blockState.value) {
                    const connectionPoints = newBlock.querySelectorAll('.connection-point');
                    connectionPoints.forEach(cp => cp.remove());
                    newBlock.textContent = blockState.value;
                    this.addConnectionPoints(newBlock, 'number');
                }

                // For variable blocks, restore the display value
                if (blockState.type === 'variable') {
                    const connectionPoints = newBlock.querySelectorAll('.connection-point');
                    connectionPoints.forEach(cp => cp.remove());
                    newBlock.textContent = blockState.value === '_' ? '' : blockState.value;
                    this.addConnectionPoints(newBlock, 'variable');
                }

                // Hide hint
                const hint = this.canvas.querySelector('.canvas-hint');
                if (hint) hint.style.display = 'none';
            }
        });
    }

    // Composite Command Helper
    createCompositeCommand(commands, description = 'composite') {
        return {
            type: 'composite',
            description,
            commands,
            undo() {
                // Reverse order for undo
                for (let i = this.commands.length - 1; i >= 0; i--) {
                    this.commands[i].undo();
                }
            },
            redo() {
                for (const cmd of this.commands) {
                    cmd.redo();
                }
            }
        };
    }

    // Create a delete command without pushing to stack
    createDeleteCommand(block) {
        // Capture state for undo BEFORE making any changes
        const blockState = {
            type: block.dataset.type,
            value: block.dataset.value,
            left: block.style.left,
            top: block.style.top,
            id: block.dataset.id
        };

        // Capture group membership
        const group = this.getBlockGroup(block);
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

        // Capture connections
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
            blockState,
            groupState,
            connectionStates,
            undo: () => {
                this.restoreBlock(blockState, groupState, connectionStates);
            },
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

    // Delete all selected blocks
    deleteSelectedBlocks() {
        const blocks = this.getSelectedBlocks();
        if (blocks.length === 0) return;

        if (blocks.length === 1) {
            this.deleteBlock(blocks[0]);
            this.showToast('Block deleted', () => this.undo());
        } else {
            // Create individual delete commands WITHOUT pushing to stack
            const commands = blocks.map(block => this.createDeleteCommand(block));

            // Execute all deletes (in reverse to handle group dissolution properly)
            for (let i = blocks.length - 1; i >= 0; i--) {
                this.deleteBlock(blocks[i], false);
            }

            // Push composite command
            this.pushCommand(this.createCompositeCommand(commands, 'delete-multiple'));
            this.showToast(`Deleted ${blocks.length} blocks`, () => this.undo());
        }

        this.deselectAll();
    }

    // Copy selected blocks to internal clipboard
    copySelectedBlocks() {
        const blocks = this.getSelectedBlocks();
        if (blocks.length === 0) return;

        // Find top-left corner for relative positioning
        let minX = Infinity, minY = Infinity;
        blocks.forEach(b => {
            minX = Math.min(minX, parseFloat(b.style.left));
            minY = Math.min(minY, parseFloat(b.style.top));
        });

        // Identify groups among selected blocks
        const groupMap = new Map(); // groupId -> group info
        const blockData = blocks.map((block, index) => {
            const groupId = block.dataset.groupId;
            let groupIndex = null;

            if (groupId !== undefined) {
                if (!groupMap.has(groupId)) {
                    const group = this.getBlockGroup(block);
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

        // Reset paste offset for fresh copy
        this.pasteOffset = 20;

        this.showToast(`Copied ${blocks.length} block${blocks.length > 1 ? 's' : ''}`);
    }

    // Paste from internal clipboard
    pasteFromClipboard() {
        if (!this.clipboard || this.clipboard.blocks.length === 0) return;

        // Calculate paste position (offset from original)
        const baseX = this.pasteOffset;
        const baseY = this.pasteOffset;

        // Increment offset for next paste
        this.pasteOffset += 20;

        const createdBlocks = [];
        const commands = [];

        // Create blocks
        this.clipboard.blocks.forEach((data, index) => {
            const block = this.createBlock(data.type, data.value);
            block.style.left = (data.relativeX + baseX) + 'px';
            block.style.top = (data.relativeY + baseY) + 'px';

            // Restore number/variable display
            if (data.type === 'number' && data.value) {
                const cps = block.querySelectorAll('.connection-point');
                cps.forEach(cp => cp.remove());
                block.textContent = data.value;
                this.addConnectionPoints(block, 'number');
            } else if (data.type === 'variable' && data.value && data.value !== '_') {
                const cps = block.querySelectorAll('.connection-point');
                cps.forEach(cp => cp.remove());
                block.textContent = data.value;
                this.addConnectionPoints(block, 'variable');
            }

            createdBlocks.push(block);

            // Create command for this block
            const blockState = {
                type: data.type,
                value: data.value,
                left: block.style.left,
                top: block.style.top
            };
            commands.push({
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
                    if (blockState.type === 'number' && blockState.value) {
                        const cps = b.querySelectorAll('.connection-point');
                        cps.forEach(cp => cp.remove());
                        b.textContent = blockState.value;
                        this.addConnectionPoints(b, 'number');
                    } else if (blockState.type === 'variable' && blockState.value && blockState.value !== '_') {
                        const cps = b.querySelectorAll('.connection-point');
                        cps.forEach(cp => cp.remove());
                        b.textContent = blockState.value;
                        this.addConnectionPoints(b, 'variable');
                    }
                }
            });
        });

        // Recreate groups among pasted blocks
        this.clipboard.groups.forEach(groupData => {
            const groupBlocks = groupData.blockIndices.map(i => createdBlocks[i]);
            if (groupBlocks.length >= 2) {
                // Manually create group without pushing to undo stack
                const groupId = this.groupIdCounter++;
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
                this.groups.push(group);
            }
        });

        // Push composite command
        this.pushCommand(this.createCompositeCommand(commands, 'paste'));

        // Select pasted blocks
        this.deselectAll();
        createdBlocks.forEach(b => {
            this.selectedBlocks.add(b);
            b.classList.add('selected');
        });

        // Hide hint
        const hint = this.canvas.querySelector('.canvas-hint');
        if (hint) hint.style.display = 'none';

        this.showToast(`Pasted ${createdBlocks.length} block${createdBlocks.length > 1 ? 's' : ''}`);
    }

    // Cut selected blocks (copy + delete)
    cutSelectedBlocks() {
        this.copySelectedBlocks();
        if (this.clipboard) {
            this.deleteSelectedBlocks();
        }
    }

    // Duplicate selected blocks (copy + paste)
    duplicateSelectedBlocks() {
        this.copySelectedBlocks();
        if (this.clipboard) {
            this.pasteFromClipboard();
        }
    }

    // Evaluate selected expression
    evaluateSelectedExpression() {
        const blocks = this.getSelectedBlocks();
        if (blocks.length === 0) {
            this.showToast('No blocks selected');
            return;
        }

        // Sort blocks by x position (left to right)
        const sortedBlocks = [...blocks].sort((a, b) => {
            return parseFloat(a.style.left) - parseFloat(b.style.left);
        });

        // Debug: show what we're working with
        const types = sortedBlocks.map(b => `${b.dataset.type}:${b.dataset.value}`).join(', ');
        console.log('Evaluating blocks:', types);

        // Find the equals sign
        const equalsIndex = sortedBlocks.findIndex(b =>
            b.dataset.type === 'operator' && b.dataset.value === '='
        );

        if (equalsIndex === -1) {
            this.showToast('No equals sign found. Select blocks including "="');
            return;
        }

        // Get blocks before the equals sign (the expression)
        const expressionBlocks = sortedBlocks.slice(0, equalsIndex);
        const equalsBlock = sortedBlocks[equalsIndex];

        if (expressionBlocks.length === 0) {
            this.showToast('No expression to evaluate');
            return;
        }

        // Parse and evaluate the expression
        try {
            const result = this.parseAndEvaluate(expressionBlocks);

            if (result === null || isNaN(result)) {
                this.showToast('Could not evaluate expression');
                return;
            }

            // Show what was evaluated (for debugging)
            const exprStr = expressionBlocks.map(b => b.dataset.value).join(' ');
            console.log(`Evaluated: ${exprStr} = ${result}`);

            // Create result block to the right of equals sign
            const resultBlock = this.createBlock('number', String(result));

            // Position it to the right of the equals sign
            const equalsRight = parseFloat(equalsBlock.style.left) + equalsBlock.offsetWidth;
            const equalsTop = parseFloat(equalsBlock.style.top);
            resultBlock.style.left = (equalsRight + 10) + 'px';
            resultBlock.style.top = equalsTop + 'px';

            // Update display for number block
            const cps = resultBlock.querySelectorAll('.connection-point');
            cps.forEach(cp => cp.remove());
            resultBlock.textContent = this.formatResult(result);
            resultBlock.dataset.value = String(result);
            this.addConnectionPoints(resultBlock, 'number');

            // Track creation for undo
            this.trackBlockCreation(resultBlock);

            // Update last block position
            this.lastBlockPosition.x = parseFloat(resultBlock.style.left) + resultBlock.offsetWidth + 10;
            this.lastBlockPosition.y = equalsTop;

            // Hide hint
            const hint = this.canvas.querySelector('.canvas-hint');
            if (hint) hint.style.display = 'none';

            this.showToast(`Result: ${this.formatResult(result)}`);
        } catch (error) {
            this.showToast('Error evaluating expression');
            console.error('Evaluation error:', error);
        }
    }

    // Parse blocks into expression and evaluate
    parseAndEvaluate(blocks) {
        // Step 1: Identify fraction bars and their associated numerator/denominator blocks
        const fractionBars = blocks.filter(b => b.dataset.type === 'fraction');
        const fractionGroups = [];
        const usedBlocks = new Set();

        for (const bar of fractionBars) {
            const barLeft = parseFloat(bar.style.left);
            const barWidth = bar.offsetWidth || 50;
            const barCenterX = barLeft + barWidth / 2;
            const barTop = parseFloat(bar.style.top);
            const barHeight = bar.offsetHeight || 20;
            const barCenterY = barTop + barHeight / 2;

            // Find blocks horizontally aligned with this fraction bar
            const alignedBlocks = blocks.filter(b => {
                if (b === bar || b.dataset.type === 'fraction') return false;
                // Only exclude "=" from fractions (it marks the end of expression)
                if (b.dataset.type === 'operator' && b.dataset.value === '=') return false;

                const bLeft = parseFloat(b.style.left);
                const bWidth = b.offsetWidth || 50;
                const bCenterX = bLeft + bWidth / 2;

                // Check if block's center is within the bar's horizontal span (with tolerance)
                return Math.abs(bCenterX - barCenterX) < Math.max(barWidth, 60);
            });

            // Split into numerator (above bar) and denominator (below bar)
            const numerator = alignedBlocks.filter(b => {
                const bTop = parseFloat(b.style.top);
                return bTop < barTop;
            });
            const denominator = alignedBlocks.filter(b => {
                const bTop = parseFloat(b.style.top);
                return bTop > barTop;
            });

            // Only create a fraction group if we have both numerator and denominator
            if (numerator.length > 0 && denominator.length > 0) {
                fractionGroups.push({
                    bar,
                    centerX: barCenterX,
                    numerator,
                    denominator
                });

                // Mark these blocks as used
                usedBlocks.add(bar);
                numerator.forEach(b => usedBlocks.add(b));
                denominator.forEach(b => usedBlocks.add(b));
            }
        }

        // Step 2: Get remaining blocks (not part of any fraction)
        const linearBlocks = blocks.filter(b => !usedBlocks.has(b));

        // Step 3: Build a combined list of elements (single blocks + fraction groups)
        const elements = [];

        linearBlocks.forEach(b => {
            elements.push({
                type: 'block',
                block: b,
                x: parseFloat(b.style.left)
            });
        });

        fractionGroups.forEach(fg => {
            elements.push({
                type: 'fraction-group',
                group: fg,
                x: fg.centerX
            });
        });

        // Sort by x position
        elements.sort((a, b) => a.x - b.x);

        // Debug
        console.log('Elements:', elements.map(e =>
            e.type === 'block'
                ? `${e.block.dataset.type}:${e.block.dataset.value}`
                : `FRAC(${e.group.numerator.map(b=>b.dataset.value).join('')}/${e.group.denominator.map(b=>b.dataset.value).join('')})`
        ).join(' → '));

        // Step 4: Build expression string
        let expression = '';

        for (const elem of elements) {
            if (elem.type === 'block') {
                expression += this.blockToExpressionToken(elem.block);
            } else if (elem.type === 'fraction-group') {
                // Sort numerator and denominator blocks left-to-right
                const numBlocks = [...elem.group.numerator].sort((a, b) =>
                    parseFloat(a.style.left) - parseFloat(b.style.left)
                );
                const denomBlocks = [...elem.group.denominator].sort((a, b) =>
                    parseFloat(a.style.left) - parseFloat(b.style.left)
                );

                const numExpr = numBlocks.map(b => this.blockToExpressionToken(b)).join('');
                const denomExpr = denomBlocks.map(b => this.blockToExpressionToken(b)).join('');

                // Wrap in parentheses to ensure correct order of operations
                expression += `(${numExpr})/(${denomExpr})`;
            }
        }

        console.log('Expression:', expression);

        // Evaluate the expression safely
        return this.safeEvaluate(expression);
    }

    // Convert a single block to an expression token
    blockToExpressionToken(block) {
        const type = block.dataset.type;
        const value = block.dataset.value;

        if (type === 'number') {
            if (!value || value === '') {
                throw new Error('Empty number block');
            }
            return value;
        } else if (type === 'variable') {
            if (value && value !== '_' && !isNaN(value)) {
                return value;
            } else if (value && value !== '_') {
                throw new Error(`Variable "${value}" has no numeric value`);
            } else {
                throw new Error('Empty variable block');
            }
        } else if (type === 'operator') {
            if (['+', '-', '*', '/'].includes(value)) {
                return value;
            }
        } else if (type === 'fraction') {
            return '/';
        } else if (type === 'paren') {
            return value;
        }
        return '';
    }

    // Safely evaluate a mathematical expression
    safeEvaluate(expression) {
        // Only allow numbers, operators, parentheses, and decimal points
        const sanitized = expression.replace(/[^0-9+\-*/().]/g, '');

        if (sanitized !== expression) {
            throw new Error('Invalid characters in expression');
        }

        if (sanitized === '') {
            return null;
        }

        // Use Function constructor for safe evaluation (no access to global scope)
        try {
            const result = new Function(`return (${sanitized})`)();
            return result;
        } catch (e) {
            throw new Error('Invalid expression syntax');
        }
    }

    // Format result for display (handle decimals nicely)
    formatResult(value) {
        if (Number.isInteger(value)) {
            return String(value);
        }
        // Round to reasonable precision
        const rounded = Math.round(value * 1000000) / 1000000;
        return String(rounded);
    }
}

// Initialize the application
window.mathCanvas = new MathBlockCanvas();
