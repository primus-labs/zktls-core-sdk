import type * as Primus from '../src/index';
import type * as Algorithm from '../src/primus_zk';

const success = JSON.stringify({ retcode: '0', retdesc: 'success' });

function setup() {
  const start = jest.fn().mockReturnValue(success);
  const configure = jest.fn();
  const plugin = {
    onRuntimeInitialized: undefined as (() => void) | undefined,
    cwrap: jest.fn(() => (input: string) => {
      const { method, params } = JSON.parse(input);
      if (method === 'init') return start();
      if (method === 'setLogConfig') {
        configure(params);
        return success;
      }
      throw new Error(`Unexpected method: ${method}`);
    })
  };
  jest.doMock('../src/algorithm/client_plugin.js', () => plugin);
  const { init } = jest.requireActual<typeof Algorithm>('../src/primus_zk');
  return { init, plugin, start, configure };
}

describe('WASM initialization', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('reuses a single runtime across clients, repeated init and close', async () => {
    const { plugin, start, configure } = setup();
    const { PrimusCoreTLS } = jest.requireActual<typeof Primus>('../src/index');
    const first = new PrimusCoreTLS();
    const second = new PrimusCoreTLS();
    jest.spyOn(first.algoUrls, 'fetchNodes').mockResolvedValue(true);
    jest.spyOn(second.algoUrls, 'fetchNodes').mockResolvedValue(true);

    const pending = first.init('app-a', undefined, 'wasm');
    await jest.advanceTimersByTimeAsync(0);
    // The generated module signals readiness only once in a process.
    plugin.onRuntimeInitialized!();
    await expect(pending).resolves.toBe(success);
    await expect(first.init('app-a', undefined, 'wasm')).resolves.toBe(success);
    await first.close();
    await expect(first.init('app-a', undefined, 'wasm')).resolves.toBe(success);
    await expect(second.init('app-b', undefined, { backend: 'wasm', logLevel: 'debug' })).resolves.toBe(success);

    expect(plugin.cwrap).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(configure).toHaveBeenCalledTimes(4);
    expect(configure).toHaveBeenLastCalledWith({ logLevel: 'debug', logLength: '2048' });
  });

  it('shares both readiness and the in-flight init across concurrent callers', async () => {
    const { init, plugin, start } = setup();
    let finish!: (value: string) => void;
    start.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      })
    );
    const first = init('wasm');
    const second = init('wasm');
    expect(start).not.toHaveBeenCalled();
    plugin.onRuntimeInitialized!();
    await jest.advanceTimersByTimeAsync(0);
    expect(start).toHaveBeenCalledTimes(1);
    finish(success);
    await expect(Promise.all([first, second])).resolves.toEqual([success, success]);
    expect(start).toHaveBeenCalledTimes(1);
    expect(plugin.cwrap).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shares the WASM result with auto when the native addon is unavailable', async () => {
    jest.doMock(
      '../build/Release/primus-zktls-native.node',
      () => {
        throw new Error('missing native addon');
      },
      { virtual: true }
    );
    const { init, plugin, start } = setup();
    const first = init('wasm');
    plugin.onRuntimeInitialized!();
    await expect(first).resolves.toBe(success);
    await expect(init('auto')).resolves.toBe(success);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('keeps native initialization independent of the WASM cache', async () => {
    const callAlgorithm = jest.fn().mockReturnValue('native result');
    jest.doMock('../build/Release/primus-zktls-native.node', () => ({ callAlgorithm }), { virtual: true });
    const { init, plugin } = setup();
    const first = init('wasm');
    plugin.onRuntimeInitialized!();
    await first;
    await expect(init('native')).resolves.toBe('native result');
    await expect(init('auto')).resolves.toBe('native result');
    expect(callAlgorithm.mock.calls.map(([input]) => JSON.parse(input).method)).toEqual([
      'setLogConfig',
      'init',
      'setLogConfig',
      'init'
    ]);
  });

  it('can use a runtime that becomes ready after the deadline', async () => {
    const { init, plugin, start } = setup();
    const timedOut = expect(init('wasm')).rejects.toThrow('WASM module initialization timeout.');
    await jest.advanceTimersByTimeAsync(5000);
    await timedOut;
    expect(start).not.toHaveBeenCalled();

    plugin.onRuntimeInitialized!();
    await expect(init('wasm')).resolves.toBe(success);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('retries a failed binding without waiting for a second readiness event', async () => {
    const { init, plugin } = setup();
    plugin.cwrap.mockImplementationOnce(() => {
      throw new Error('binding failed');
    });
    const first = init('wasm');
    plugin.onRuntimeInitialized!();
    await expect(first).rejects.toThrow('binding failed');
    await expect(init('wasm')).resolves.toBe(success);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['{"retcode":"1"}', 'bad response'])('does not cache an unsuccessful result: %s', async (result) => {
    const { init, plugin, start } = setup();
    start.mockReturnValueOnce(result);
    const first = init('wasm');
    plugin.onRuntimeInitialized!();
    await expect(first).resolves.toBe(result);
    await expect(init('wasm')).resolves.toBe(success);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('allows a new attempt after a rejected init', async () => {
    const { init, plugin, start } = setup();
    start.mockRejectedValueOnce(new Error('init failed'));
    const first = init('wasm');
    plugin.onRuntimeInitialized!();
    await expect(first).rejects.toThrow('init failed');
    await expect(init('wasm')).resolves.toBe(success);
    expect(start).toHaveBeenCalledTimes(2);
  });
});
