
export class AIController {
  constructor(editor, request = null) {
    this.editor = editor;
    this.request = request;
  }

  bind() {
    this.aiInput = document.querySelector('#ai-instruction');
    this.aiSend = document.querySelector('#ai-send');
    this.aiStatus = document.querySelector('#ai-status');
    this.aiBusy = false;
    this.editor.listen(
      this.aiSend,
      'click',
      this.sendAIInstruction
    );
    this.editor.listen(this.aiInput, 'keydown', event => {
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        this.sendAIInstruction();
      }
    });
  }

  renderMessage(message) {
    if (this.disposed || this.editor.disposed) return;
    const container = document.querySelector('#ai-history');
    if (!container) return;
    const row = document.createElement('p');
    row.className = `ai-message ai-message-${message.role}`;
    const speaker = message.role === 'user' ? 'Creator' : message.role === 'assistant' ? 'Formi' : message.role;
    row.textContent = `${speaker}${message.local ? ' (local, not stored)' : ''}: ${message.content}`;
    container.appendChild(row);
    container.scrollTop = container.scrollHeight;
  }

  async loadHistory() {
    if (!this.editor.projectId || !this.editor.conversations) return;
    const note = document.querySelector('#ai-history-note');
    try {
      const [history, models] = await Promise.all([
        this.editor.conversations.history(this.editor.projectId),
        this.editor.conversations.models()
      ]);
      if (this.disposed || this.editor.disposed) return;
      document.querySelector('#ai-history')?.replaceChildren();
      history.messages.forEach(message => this.renderMessage(message));
      if (note) {
        note.textContent = `Your messages are stored in Supabase. Saving Formi’s replies and execution records requires a trusted backend. ${models.length} registered AI model(s).`;
      }
    } catch (error) {
      if (!this.disposed && note) {
        note.textContent = `Conversation history unavailable: ${error.message}. Stage 3 CAD generation remains available.`;
      }
    }
  }

  sendAIInstruction = async () => {
    if (this.disposed) return;

    // Default production path: route directly to the Forma3D Stage 3 CAD backend.
    if (!this.request) {
      if (!this.editor.cadPreview) {
        if (this.aiStatus) {
          this.aiStatus.textContent = 'Stage 3 CAD service URL is not configured.';
        }
        return;
      }
      return this.editor.cadPreview.generate();
    }

    if (this.editor.readOnly) {
      this.aiStatus.textContent = 'This project is read-only.';
      return;
    }

    const instruction = this.aiInput.value.trim();

    if (!instruction || instruction.length > 2000) {
      this.aiStatus.textContent =
        'Enter an instruction of 1–2000 characters.';
      return;
    }

    if (this.aiBusy) return;

    if (this.editor.mesh.editMode) {
      this.aiStatus.textContent =
        'Exit Edit Mode before using AI.';
      return;
    }

    if (this.editor.viewport.transformControls.dragging || this.editor.modifiers?.transaction) {
      this.aiStatus.textContent =
        'Finish dragging first.';
      return;
    }

    this.aiBusy = true;
    this.aiSend.disabled = true;
    this.aiInput.disabled = true;

    this.aiStatus.textContent = 'Running Forma3D Stage 3 AI...';

    const companion = this.editor.companion;
    const token = companion?.beginGeneration();
    let outcome = 'cancelled';
    try {
      const sceneContext = this.editor.commands.getSceneContext();
      const snapshot = JSON.stringify(this.editor.history.takeSnapshot());
      if (this.editor.projectId && this.editor.conversations) {
        try {
          const message = await this.editor.conversations.appendUser(
            this.editor.projectId,
            instruction,
            sceneContext
          );
          this.renderMessage(message);
        } catch (error) {
          const note = document.querySelector('#ai-history-note');
          if (!this.disposed && note) {
            note.textContent = `Your message was not stored: ${error.message}. The command can still run.`;
          }
        }
      }
      if (this.disposed || this.editor.disposed) return;

      const command = await this.request(
        instruction,
        sceneContext,
        { signal: this.editor.events.signal }
      );

      if (this.disposed || this.editor.disposed) return;
      if (
        JSON.stringify(this.editor.history.takeSnapshot()) !== snapshot
      ) {
        throw new Error(
          'Scene changed while AI was processing. Please send again.'
        );
      }

      const result = this.editor.commands.executeCommand(command);
      // Some successfully applied commands, including delete, have no return value.
      outcome = 'applied';
      this.renderMessage({
        role: 'assistant',
        content: `Executed validated ${command.action} command in this browser.`,
        local: true
      });

      this.aiStatus.textContent =
        `Success: ${command.action}` +
        (result ? ` - ${result.name}` : '');
    } catch (error) {
      if (this.disposed || this.editor.disposed) return;
      if (error.name === 'AbortError') {
        this.aiStatus.textContent = 'Command cancelled.';
        return;
      }
      outcome = 'failed';
      this.aiStatus.textContent =
        `Error: ${error.message}`;
    } finally {
      this.aiBusy = false;
      if (!this.disposed && !this.editor.disposed) {
        this.aiSend.disabled = false;
        this.aiInput.disabled = false;
      }
      companion?.finishGeneration(token, outcome);
    }
  };
}
