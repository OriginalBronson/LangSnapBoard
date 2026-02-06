import { CONFIG } from './config.js';

export class Toast {
    constructor() {
        this.container = document.createElement('div');
        this.container.id = 'toast-container';
        document.body.appendChild(this.container);
    }

    show(message, undoAction = null) {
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
                setTimeout(() => toast.remove(), CONFIG.TOAST_FADE_MS);
            });
            toast.appendChild(undoBtn);
        }

        this.container.appendChild(toast);

        requestAnimationFrame(() => toast.classList.add('show'));

        timeoutId = setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), CONFIG.TOAST_FADE_MS);
        }, CONFIG.TOAST_DURATION);
    }
}
