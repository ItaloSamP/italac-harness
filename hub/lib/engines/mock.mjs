// Built-in mock engine adapter (zero subprocesses, always ready).

export const mockEngine = Object.freeze({
  id: 'mock',
  module: 'mock',
  label: 'Simulador (Mock)',
  provider: 'Local',
  binary: null,
  receivesData: 'Local (nenhum dado sai da máquina)',
  capabilities: Object.freeze({
    stream: true,
    resume: false,
    quota: false,
    models: false,
    terminal: false,
    writes: false,
  }),

  async detect() {
    return {
      state: 'ready',
      version: 'builtin',
      reason: 'Simulador local embutido (nenhum arquivo alterado).',
    };
  },

  async listModels() {
    return null;
  },

  async quota() {
    return null;
  },
});
