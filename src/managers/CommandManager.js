export class CommandManager {
    constructor() {
        this.undoStack = [];
        this.redoStack = [];
    }

    push(command) {
        this.undoStack.push(command);
        this.redoStack = [];
    }

    undo() {
        if (this.undoStack.length === 0) return false;
        const command = this.undoStack.pop();
        command.undo();
        this.redoStack.push(command);
        return true;
    }

    redo() {
        if (this.redoStack.length === 0) return false;
        const command = this.redoStack.pop();
        command.redo();
        this.undoStack.push(command);
        return true;
    }

    createComposite(commands, description = 'composite') {
        return {
            type: 'composite',
            description,
            commands,
            undo() {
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
}
