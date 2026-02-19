import { CONFIG } from './config.js';

export class Persistence {
    static save(state) {
        try {
            localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(state));
        } catch (e) {
            console.warn('Failed to save state:', e);
        }
    }

    static load() {
        try {
            const data = localStorage.getItem(CONFIG.STORAGE_KEY);
            return data ? JSON.parse(data) : null;
        } catch (e) {
            console.warn('Failed to load state:', e);
            return null;
        }
    }

    static clear() {
        localStorage.removeItem(CONFIG.STORAGE_KEY);
    }
}
