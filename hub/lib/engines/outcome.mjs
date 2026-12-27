// How a CLI run really ended. Exit 0 alone proves nothing: a run with every action refused and no answer also exits 0.

import { redactSecrets } from '../runner.mjs';
import { isValidModelId } from './probe.mjs';

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Reads the output line by line. `stream`: the CLI was asked for JSON lines, so the end must come in a `result` line.
 * Everything read here was written by the AI or its CLI: checked field by field, never trusted.
 *
 * @param {{ stream?: boolean }} [options]
 */
export function createOutcomeReader({ stream = false } = {}) {
  let model = null;
  let denied = null; // null: the CLI did not say
  let answered = false;
  let result = null;

  return {
    line(raw) {
      if (!stream) {
        if (text(raw)) answered = true;
        return;
      }
      let event;
      try {
        event = JSON.parse(raw);
      } catch {
        return;
      }
      if (!event || typeof event !== 'object') return;
      if (event.type === 'init' && isValidModelId(event.model) && redactSecrets(event.model) === event.model) model = event.model;
      if (event.type === 'result') {
        result = event;
        denied = Array.isArray(event.denied_actions) ? event.denied_actions.length : null;
        answered = Boolean(text(event.response));
      }
    },
    get model() {
      return model;
    },
    get denied() {
      return denied;
    },
    /** @returns {{ failure: null | 'crash' | 'permission' | 'empty', message: string | null }} */
    outcome(exitCode) {
      if (exitCode !== 0) return { failure: 'crash', message: null };
      if (result && result.status !== undefined && result.status !== 'SUCCESS') {
        return { failure: 'crash', message: 'A IA terminou informando erro' };
      }
      if (!answered && denied > 0) {
        return { failure: 'permission', message: `A IA não respondeu: ${denied} ação(ões) recusada(s) por falta de permissão` };
      }
      if (!answered) return { failure: 'empty', message: 'A IA terminou sem resposta' };
      return { failure: null, message: null };
    },
  };
}
